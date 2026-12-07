import "server-only";

/**
 * Ad Researcher · the background worker. Long jobs never run in one request.
 *
 * A collection, an analysis or the brief writer is done as a chain of short
 * steps, so it can be stopped, and picked up again, at any point:
 *
 *   1. a step claims the run for a short lease (ad_researcher_claim);
 *   2. it works for at most ~40 seconds — one Apify poll or dataset page, a
 *      few ads prepared and classified (four at a time), or a brief;
 *   3. it saves after every ad, releases the lease, and the next step follows
 *      (in the app's own process: see ./kick.ts).
 *
 * A schedule looks every minute for a run whose chain has stopped (the app was
 * closed mid-job, say) and starts it again, and so does the run's own page
 * while it's open. Either way a run resumes from its last saved ad. The rules
 * hold throughout: a paid call whose answer was lost is never repeated
 * automatically, an uncertain Apify launch is checked in Apify Console rather
 * than relaunched, and a provider refusing access stops the run with the
 * reason.
 *
 * Meta's links to a collected ad's creative last a few days (./links.ts). An
 * ad that isn't analysed by then can't be fetched any more: it is set aside
 * with that said, without asking Meta for it, and so is every other waiting ad
 * of the run whose link has gone.
 *
 * Such ads can be given fresh links. When that's asked for, an analysis begins
 * by asking Meta for the batch's ads again (its own request, through Apify)
 * and giving each ad still waiting the link it comes back with, then goes on
 * to analyse them (stepRefresh).
 */
import { randomUUID } from "node:crypto";
import type { Json } from "@/lib/database.types";
import { claudeBrief } from "./claude";
import { apifyAds, hash, type NormalizedAd } from "./data";
import { addKey, labConfig, labKeys } from "./env";
import {
  extractAudio,
  ffmpegPath,
  MAX_VIDEO_SECONDS,
  prepareImage,
  rasterType,
  videoFrames,
  VISUAL_VERSION,
  withTempFile,
  type VideoEvidence,
} from "./evidence";
import {
  APIFY_DONE,
  apifyItems,
  classifyWithJev,
  download,
  makeBrief,
  MediaGone,
  pollApify,
  ProviderError,
  reviewBrief,
  startApify,
  transcribe,
  type Frame,
  type JevCache,
  type JevResult,
} from "./providers";
import { EXPIRED, collectionInput, expiredNote, linkExpiry, linkGone, refreshOf, withRefresh, type Refresh } from "./links";
import { collectionCost, emptyCollection } from "./pages";
import { DIMENSIONS, parseLabels } from "./schema";
import {
  BUCKET,
  framePath,
  insertAds,
  labelsOf,
  readFrames,
  runCounts,
  withLog,
  type AdRow,
  type Db,
  type FrameRef,
  type RunRow,
} from "./store";

/** Work a step does before it stops starting new things. */
export const STEP_BUDGET_MS = 40_000;
/** Don't start preparing an ad after this point in a step… */
const START_BY_MS = 15_000;
/** …or classifying one after this (it's left waiting for the next step). */
const CLASSIFY_BY_MS = 25_000;
/** Claude must have answered a brief by this point, leaving time for its review and save. */
const WRITE_BY_MS = 45_000;
/**
 * An ad's own work (fetching, sampling, speech) is over by this point in a step. The function a step runs in is
 * stopped at 60 seconds whatever it is doing: past that, the ad is left half done and the run stalls.
 */
const AD_BY_MS = 50_000;
/** Jev has answered by this point, leaving time to save the labels. */
const ANSWER_BY_MS = 55_000;
/** The most a speech request may take, a busy provider's "try again in a moment" included. */
const SPEECH_MS = 30_000;
/** With less than this left for an ad, its speech isn't asked for. */
const SPEECH_MIN_MS = 8_000;
/** How long a remote file may take to arrive. */
const MEDIA_FETCH_MS = 30_000;
/** An ad left "processing" this long belongs to a step that died. */
const STUCK_MS = 3 * 60_000;
/** Apify runs are polled for this long before the run says to attach later. */
const APIFY_WAIT_MS = 30 * 60_000;
/** A runaway guard: no job takes more steps than this. */
const MAX_STEPS = 5000;

export const INTERRUPTED =
  "Interrupted while being analysed, and the answer may have been billed already. Analyse it again to retry.";
/** How the log marks what Apify said about a finished run, and a problem it wrote in place of an ad. */
const APIFY_SAID = "Apify said: ";
const APIFY_PROBLEM = "Apify returned a problem in place of an ad: ";
const UNCERTAIN_LAUNCH =
  " Apify may have started it without the reply reaching us. Check Apify Console → Runs: if it's there, load it by its run ID, under “Already have a collection in Apify?”, instead of collecting again.";

export type StepResult = { more: boolean; waitMs?: number; note?: string };

type Env = Record<string, string | undefined>;

export type WorkerDeps = {
  db: Db;
  env?: Env;
  fetchImpl?: typeof fetch;
  now?: () => number;
  ffmpeg?: () => Promise<string | null>;
  budgetMs?: number;
};

type Ctx = {
  db: Db;
  env: Env;
  fetchImpl: typeof fetch;
  now: () => number;
  started: number;
  elapsed: () => number;
  ffmpeg: () => Promise<string | null>;
  log: string[];
  cost: number;
  unknown: number;
  stopped: ProviderError | null;
  /** Ads this step set aside because Meta's link to their creative had run out. */
  expired: number;
};

/** One step of whatever the run is doing. Returns whether there's more. */
export async function advanceRun(runId: string, deps: WorkerDeps): Promise<StepResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const ctx: Ctx = {
    db: deps.db,
    env: deps.env ?? process.env,
    fetchImpl: deps.fetchImpl ?? fetch,
    now,
    started,
    elapsed: () => now() - started,
    ffmpeg: deps.ffmpeg ?? ffmpegPath,
    log: [],
    cost: 0,
    unknown: 0,
    stopped: null,
    expired: 0,
  };
  const owner = randomUUID();
  const budget = deps.budgetMs ?? STEP_BUDGET_MS;
  const { data: claimed, error: claimError } = await ctx.db.rpc("ad_researcher_claim", {
    p_run: runId,
    p_owner: owner,
    p_seconds: Math.ceil(budget / 1000) + 25,
  });
  if (claimError) throw new Error(`Couldn't claim the run: ${claimError.message}`);
  if (!claimed) return { more: false, note: "busy or idle" };
  try {
    const { data: run, error } = await ctx.db.from("ad_researcher_runs").select("*").eq("id", runId).maybeSingle();
    if (error || !run) return { more: false, note: "gone" };
    if (run.steps > MAX_STEPS) {
      await finish(ctx, run, "partial", `Stopped after ${MAX_STEPS.toLocaleString()} steps. Press Analyse to continue.`);
      return { more: false };
    }
    switch (run.job) {
      case "collect":
        return await stepCollect(ctx, run);
      case "analyse":
        return await stepAnalyse(ctx, run);
      case "briefs":
        return await stepBriefs(ctx, run);
      default:
        return { more: false };
    }
  } finally {
    await ctx.db.rpc("ad_researcher_release", { p_run: runId, p_owner: owner });
  }
}

/** Save what a step learned about the run (costs, its log, the rest of the patch). */
async function saveRun(ctx: Ctx, run: RunRow, patch: Partial<RunRow> = {}) {
  const update: Partial<RunRow> = { ...patch };
  if (ctx.log.length) update.log = withLog(run.log, ...ctx.log);
  if (ctx.cost) update.jev_cost_usd = Number(run.jev_cost_usd) + ctx.cost;
  if (ctx.unknown) update.unknown_cost_requests = run.unknown_cost_requests + ctx.unknown;
  if (!Object.keys(update).length) return;
  const { error } = await ctx.db.from("ad_researcher_runs").update(update).eq("id", run.id);
  if (error) throw new Error(`Couldn't save the run: ${error.message}`);
  // What's saved is now the run's own; a second save mustn't count it twice.
  Object.assign(run, update);
  ctx.log = [];
  ctx.cost = 0;
  ctx.unknown = 0;
}

async function finish(ctx: Ctx, run: RunRow, status: RunRow["status"], error: string | null = null, extra: Partial<RunRow> = {}) {
  await saveRun(ctx, run, { job: null, status, error, ...extra });
}

/* ————————————————————————————— collecting through Apify */

async function stepCollect(ctx: Ctx, run: RunRow): Promise<StepResult> {
  const token = labKeys(ctx.env).apify;
  if (!token) {
    ctx.log.push("Apify key missing.");
    await finish(ctx, run, "collection_error", addKey("APIFY_TOKEN"));
    return { more: false };
  }
  const input = (run.apify_input ?? {}) as { count?: number };
  const count = Math.max(1, Math.min(10000, Number(input.count) || 1000));

  if (!run.apify_run_id) {
    if (run.apify_launch_pending) {
      // A step started a paid launch and never heard back.
      ctx.log.push("Launch response lost.");
      await finish(ctx, run, "collection_error", "The collection may have started." + UNCERTAIN_LAUNCH, { apify_launch_pending: false });
      return { more: false };
    }
    ctx.log.push("Starting bounded Apify collection.");
    await saveRun(ctx, run, { apify_launch_pending: true });
    try {
      const started = await startApify(collectionInput(run.apify_input), Number(run.apify_budget_usd), token, ctx.fetchImpl);
      await saveRun(ctx, run, {
        apify_run_id: started.id,
        apify_status: started.status?.slice(0, 40) ?? null,
        apify_launch_pending: false,
        apify_waiting_since: new Date(ctx.now()).toISOString(),
      });
      return { more: true, waitMs: 3000 };
    } catch (e) {
      const uncertain = e instanceof ProviderError && /connection failed/i.test(e.message);
      ctx.log.push(message(e));
      await finish(ctx, run, "collection_error", message(e) + (uncertain ? UNCERTAIN_LAUNCH : ""), {
        apify_launch_pending: false,
      });
      return { more: false };
    }
  }

  if (!run.apify_dataset_id) {
    let polled;
    try {
      polled = await pollApify(run.apify_run_id, token, ctx.fetchImpl);
    } catch (e) {
      await finish(ctx, run, "collection_error", message(e) + carryOn(run));
      return { more: false };
    }
    const status = String(polled.status).slice(0, 40);
    if (!APIFY_DONE.includes(polled.status)) {
      const since = run.apify_waiting_since ? Date.parse(run.apify_waiting_since) : ctx.now();
      if (ctx.now() - since > APIFY_WAIT_MS) {
        await finish(ctx, run, "collection_error", "Collection still running. Resume with the existing run ID.", { apify_status: status });
        return { more: false };
      }
      if (status !== run.apify_status) ctx.log.push(`Apify: ${status}.`);
      await saveRun(ctx, run, { apify_status: status, apify_waiting_since: run.apify_waiting_since ?? new Date(ctx.now()).toISOString() });
      return { more: true, waitMs: 5000 };
    }
    if (!polled.defaultDatasetId) {
      await finish(ctx, run, "collection_error", "Apify returned no dataset.", { apify_status: status });
      return { more: false };
    }
    // How Apify itself describes the run: kept in the log, for the day it comes back empty.
    const said = typeof polled.statusMessage === "string" ? polled.statusMessage.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    ctx.log.push(`Apify run ${run.apify_run_id} finished: ${status}.${said ? ` ${APIFY_SAID}${said}` : ""}`);
    await saveRun(ctx, run, {
      apify_status: status,
      apify_dataset_id: polled.defaultDatasetId,
      apify_cost_usd: typeof polled.usageTotalUsd === "number" ? polled.usageTotalUsd : null,
    });
  }

  // Import the dataset a page (250) at a time. A page re-read after a lost
  // step adds nothing twice: an ad is kept once per run.
  let done = run.apify_imported >= count;
  while (!done && ctx.elapsed() < STEP_BUDGET_MS - 10_000) {
    const offset = run.apify_imported;
    const limit = Math.min(250, count - offset);
    let rows: unknown[];
    try {
      rows = await apifyItems(run.apify_dataset_id!, offset, limit, token, ctx.fetchImpl);
    } catch (e) {
      await finish(ctx, run, "collection_error", message(e) + carryOn(run));
      return { more: false };
    }
    if (rows.length) {
      // The Actor writes its problems into the dataset beside the ads; only ads are saved.
      const { ads, problems } = apifyAds(rows, new Date(ctx.now()).toISOString());
      if (ads.length) await insertAds(ctx.db, run, ads);
      for (const problem of problems) ctx.log.push(APIFY_PROBLEM + problem);
    }
    await saveRun(ctx, run, { apify_imported: offset + rows.length });
    done = rows.length < limit || run.apify_imported >= count;
  }
  if (!done) return { more: true };
  const counts = await runCounts(ctx.db, run.id);
  if (!counts.total) {
    // Nothing to show. Say what was asked for and what Apify said, so an empty
    // page can be told from a collector that was blocked.
    const lines = logLines(run.log);
    await finish(
      ctx,
      run,
      "collection_error",
      emptyCollection({
        status: run.apify_status,
        runId: run.apify_run_id,
        input: run.apify_input,
        rows: run.apify_imported,
        problems: [...new Set(lines.filter((l) => l.startsWith(APIFY_PROBLEM)).map((l) => l.slice(APIFY_PROBLEM.length)))],
        said: lines.findLast((l) => l.includes(APIFY_SAID))?.split(APIFY_SAID).pop() || null,
      }),
    );
    return { more: false };
  }
  ctx.log.push(`Collected ${counts.total.toLocaleString()} records; provider status ${run.apify_status}. Press Analyze to use AI providers.`);
  await finish(ctx, run, "ready");
  return { more: false };
}

/* ————————————————————————————— preparing and classifying */

function dbCache(db: Db, workspaceId: string): JevCache {
  return {
    async get(fingerprint) {
      const { data } = await db
        .from("ad_researcher_cache")
        .select("result")
        .eq("workspace_id", workspaceId)
        .eq("fingerprint", fingerprint)
        .maybeSingle();
      const result = data?.result as unknown as JevResult | undefined;
      if (!result?.labels) return null;
      try {
        // A saved answer still has to pass the schema.
        parseLabels({
          answers: Object.fromEntries(
            DIMENSIONS.map((d) => [d, { type: "choice", choice: result.labels[d]?.value, confidence: result.labels[d]?.confidence }]),
          ),
        });
        return result;
      } catch {
        return null;
      }
    },
    async set(fingerprint, result) {
      await db
        .from("ad_researcher_cache")
        .upsert({ workspace_id: workspaceId, fingerprint, result: result as unknown as Json }, { onConflict: "workspace_id,fingerprint" });
    },
  };
}

export type Prepared = {
  frames: Frame[];
  warning: string;
  transcript?: string;
  mediaHash: string;
  family: string;
};
/** What preparing an ad needs of a step. `timeLeft` is how long the ad's own work still has, in milliseconds. */
type EvidenceCtx = Pick<Ctx, "db" | "env" | "fetchImpl" | "ffmpeg"> & { timeLeft?: () => number };
/** How much of a remote file is fetched, and for how long a video may take. Tests set smaller ones. */
export type FetchLimits = { bytes?: number; videoMs?: number };

const IMAGE_NOTE = "One static creative image analysed. Motion and full video content are not inferred.";
const VIDEO_NOTE = "Visual decisions cover four sampled frames, not the entire video.";
const PREVIEW_NOTE =
  "Video frames couldn't be sampled on this server, so the video's preview image was analysed instead. Add a transcript or visual notes if the spoken message matters.";
const TOO_BIG_NOTE =
  "This video is too big to read here: only the start of it could be fetched, and it can't be read from its start alone. Its preview image was analysed instead. Add a transcript or visual notes if the spoken message matters.";
const TOO_BIG =
  "This video is too big to read here, and it has no preview image to analyse instead. Add its transcript or visual notes.";

/** The most of a remote file that's fetched: all of an image, the start of a video. */
const MEDIA_LIMIT = 80 * 1024 * 1024;
/** A video still arriving after this is sampled from what has arrived, so one slow file can't use up the step. */
const VIDEO_FETCH_MS = 20_000;
/** A file that was cut short is told apart by its first megabyte: how much of it arrived is chance. */
const CUT_HASH_BYTES = 1024 * 1024;

/** A length a person would say: "42 min", "10 min 20 s", "1 h 5 min". */
export function videoLength(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  if (m >= 15 || !s) return `${m} min`;
  return m ? `${m} min ${s} s` : `${s} s`;
}

/** What was looked at, for the ad's note. A video of ten minutes or less keeps the usual words. */
export function videoNote(v: Pick<VideoEvidence, "duration"> & { frames: unknown[] }, cut: boolean, limit = MEDIA_LIMIT): string {
  const n = v.frames.length;
  const frames = `${["no", "one", "two", "three", "four"][n] ?? n} sampled frame${n === 1 ? "" : "s"}`;
  if (cut)
    return `Only the start of this video could be fetched (the file is larger than ${Math.round(limit / 1024 / 1024)} MB, or was slow to arrive), so its opening was analysed. Visual decisions cover ${frames} from that part, not the entire video.`;
  if (v.duration === null)
    return `This video's length couldn't be read, so its opening was analysed. Visual decisions cover ${frames} from its first seconds, not the entire video.`;
  if (v.duration > MAX_VIDEO_SECONDS)
    return `This video is ${videoLength(v.duration)} long, so only its first ${MAX_VIDEO_SECONDS / 60} minutes were analysed. Visual decisions cover ${frames} from that part, not the entire video.`;
  return VIDEO_NOTE;
}

async function mediaBytes(ctx: EvidenceCtx, ad: AdRow, limits: FetchLimits): Promise<{ bytes: Uint8Array; cut: boolean }> {
  if (ad.storage_path) {
    const { data, error } = await ctx.db.storage.from(BUCKET).download(ad.storage_path);
    if (error || !data) throw new Error("The uploaded file is missing. Upload it again.");
    return { bytes: new Uint8Array(await data.arrayBuffer()), cut: false };
  }
  // Only a video's opening is sampled, so the start of one that's too big, or slow, is still worth having.
  const { bytes, cut } = await download(
    ad.media_url!,
    limits.bytes ?? MEDIA_LIMIT,
    ctx.fetchImpl,
    ad.kind === "video"
      ? { keepStart: true, withinMs: limits.videoMs ?? VIDEO_FETCH_MS, timeoutMs: MEDIA_FETCH_MS }
      : { timeoutMs: MEDIA_FETCH_MS },
  );
  return { bytes, cut };
}

/** The ad's preview image, prepared, when it has one that can be fetched. */
async function previewFrame(ctx: EvidenceCtx, ad: AdRow): Promise<Frame | null> {
  if (!ad.image_url) return null;
  try {
    const preview = await download(ad.image_url, 12 * 1024 * 1024, ctx.fetchImpl);
    return rasterType(preview.bytes) ? { bytes: await prepareImage(preview.bytes), time: null } : null;
  } catch {
    return null;
  }
}

/**
 * What Jev is shown for an ad: its picture, or a video's sampled frames and speech, with a note saying what
 * that covers. A video is never refused for being long or big: its opening is what gets looked at.
 */
export async function prepareEvidence(ctx: EvidenceCtx, ad: AdRow, limits: FetchLimits = {}): Promise<Prepared> {
  const { bytes, cut } = await mediaBytes(ctx, ad, limits);
  const mediaHash = hash(cut ? bytes.subarray(0, CUT_HASH_BYTES) : bytes);
  const family =
    ad.source === "upload"
      ? mediaHash.slice(0, 16)
      : hash(JSON.stringify([ad.copy.trim().toLowerCase(), mediaHash])).slice(0, 16);
  const raster = rasterType(bytes);
  if (ad.kind === "image" || raster) {
    if (!raster) throw new Error("Upload a valid PNG, JPEG or WebP image.");
    return { frames: [{ bytes: await prepareImage(bytes), time: null }], warning: IMAGE_NOTE, mediaHash, family };
  }

  const ffmpeg = await ctx.ffmpeg();
  if (!ffmpeg) {
    if (ad.image_url) {
      const preview = await download(ad.image_url, 12 * 1024 * 1024, ctx.fetchImpl);
      if (rasterType(preview.bytes))
        return { frames: [{ bytes: await prepareImage(preview.bytes), time: null }], warning: PREVIEW_NOTE, mediaHash, family };
    }
    throw new Error(
      "This server can't sample video frames. Upload a still of the creative, or add its transcript or visual notes.",
    );
  }

  return withTempFile(bytes, ".mp4", async (file) => {
    let v: VideoEvidence;
    try {
      v = await videoFrames(file, ffmpeg);
    } catch (e) {
      // A whole file that can't be sampled fails as it always has. Only the start of this one is here, though, and
      // a video that keeps its index at its end can't be read from its start: its preview image stands in.
      if (!cut) throw e;
      const still = await previewFrame(ctx, ad);
      if (!still) throw new Error(TOO_BIG);
      return { frames: [still], warning: TOO_BIG_NOTE, mediaHash, family };
    }
    // The speech stops where the pictures do: at ten minutes, or where the fetched part ends.
    const part = cut || (v.duration !== null && v.duration > MAX_VIDEO_SECONDS);
    let transcript = ad.transcript || "";
    let warning = videoNote(v, cut, limits.bytes);
    if (!transcript && v.hasAudio) {
      const cfg = labConfig(ctx.env);
      const speech = labKeys(ctx.env).speech;
      if (cfg.speech.provider === "none")
        warning += " Speech skipped for this batch: these ads were analysed from their pictures and words.";
      else if (!speech) warning += " Speech skipped: no speech key configured.";
      else {
        // The speech has to fit in what's left of the step. A provider that is busy is asked again only while
        // there's time: waiting it out is what used to run steps past their limit.
        const left = ctx.timeLeft?.() ?? Infinity;
        if (left < SPEECH_MIN_MS)
          warning += " Speech skipped: fetching and sampling this video left no time to read its speech.";
        else {
          try {
            const audio = await extractAudio(file, ffmpeg);
            const by = Number.isFinite(left) ? Date.now() + Math.min(left, SPEECH_MS) : undefined;
            transcript = await transcribe(audio, speech, ctx.fetchImpl, by);
            if (part) warning += " The speech is from that part too.";
          } catch (e) {
            warning += " Speech unavailable: " + (message(e).startsWith("Command failed:") ? "Audio conversion failed; check the file." : message(e));
          }
        }
      }
    }
    return { frames: v.frames, warning: warning.slice(0, 1000), transcript, mediaHash, family };
  });
}

async function storeFrames(ctx: Ctx, run: RunRow, ad: AdRow, frames: Frame[]): Promise<FrameRef[]> {
  const refs: FrameRef[] = [];
  for (let i = 0; i < frames.length; i++) {
    const path = framePath(run.workspace_id, run.id, ad.id, i);
    const { error } = await ctx.db.storage
      .from(BUCKET)
      .upload(path, frames[i].bytes, { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`Couldn't save a prepared frame: ${error.message}`);
    refs.push({ path, time: frames[i].time });
  }
  return refs;
}

async function loadFrames(ctx: Ctx, refs: FrameRef[]): Promise<Frame[]> {
  return Promise.all(
    refs.map(async (ref) => {
      const { data, error } = await ctx.db.storage.from(BUCKET).download(ref.path);
      if (error || !data) throw new Error("A prepared frame is missing. Retry media extraction before analysing.");
      return { bytes: new Uint8Array(await data.arrayBuffer()), time: ref.time };
    }),
  );
}

async function updateAd(ctx: Ctx, id: string, patch: Partial<AdRow>) {
  const { error } = await ctx.db.from("ad_researcher_ads").update(patch).eq("id", id);
  if (error) throw new Error(`Couldn't save the ad: ${error.message}`);
}

/**
 * Whether analysing this ad means fetching its creative from Meta: it's a collected ad, and nothing of it is
 * prepared yet (or it was prepared the old way).
 */
export const fetchesCreative = (ad: Pick<AdRow, "media_url" | "storage_path" | "extracted" | "visual_version" | "frames">) =>
  Boolean(ad.media_url) && !ad.storage_path && (!ad.extracted || ad.visual_version !== VISUAL_VERSION || !readFrames(ad.frames).length);

/** How many ads one request sets aside: their ids travel in its address. */
const SET_ASIDE_AT_ONCE = 100;

/**
 * Every waiting ad of the run whose creative can no longer be fetched is set aside, with the reason, in one go.
 * Asked for one at a time, each would be refused by Meta in turn: thousands of requests, and as many lines in the
 * log, to learn what the links themselves already say. Returns how many were.
 */
async function setAsideExpired(ctx: Ctx, run: RunRow): Promise<number> {
  const now = ctx.now();
  // Their notes differ only by the day the link ran out: a batch's links run out within a few hours of each other.
  const byNote = new Map<string, string[]>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await ctx.db
      .from("ad_researcher_ads")
      .select("id, media_url, storage_path, extracted, visual_version, frames")
      .eq("run_id", run.id)
      .eq("status", "pending")
      .order("position", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`Couldn't read the waiting ads: ${error.message}`);
    for (const ad of data ?? []) {
      if (!fetchesCreative(ad) || !linkGone(ad.media_url, now)) continue;
      const note = expiredNote({ at: linkExpiry(ad.media_url) });
      const ids = byNote.get(note);
      if (ids) ids.push(ad.id);
      else byNote.set(note, [ad.id]);
    }
    if (!data || data.length < 1000) break;
  }
  let aside = 0;
  for (const [note, ids] of byNote) {
    for (let i = 0; i < ids.length; i += SET_ASIDE_AT_ONCE) {
      const { data, error } = await ctx.db
        .from("ad_researcher_ads")
        .update({ status: "failed", error: note, processing_since: null })
        .in("id", ids.slice(i, i + SET_ASIDE_AT_ONCE))
        // Only one still waiting: a step that took it up meanwhile has its own say.
        .eq("status", "pending")
        .select("id");
      if (error) throw new Error(`Couldn't save the ads: ${error.message}`);
      aside += data?.length ?? 0;
    }
  }
  return aside;
}

async function processAd(ctx: Ctx, run: RunRow, ad: AdRow) {
  // A creative whose link has run out can't be fetched. Said at once, without asking Meta for it.
  if (fetchesCreative(ad) && linkGone(ad.media_url, ctx.now())) {
    await updateAd(ctx, ad.id, { status: "failed", error: expiredNote({ at: linkExpiry(ad.media_url) }), processing_since: null });
    ctx.expired++;
    return;
  }
  await updateAd(ctx, ad.id, { status: "processing", processing_since: new Date(ctx.now()).toISOString(), error: null });
  try {
    let refs = readFrames(ad.frames);
    let frames: Frame[] | null = null;
    let transcript = ad.transcript;
    const needsVisual = ad.visual_version !== VISUAL_VERSION || !refs.length;
    if ((!ad.extracted || needsVisual) && (ad.storage_path || ad.media_url)) {
      const prepared = await prepareEvidence(
        { db: ctx.db, env: ctx.env, fetchImpl: ctx.fetchImpl, ffmpeg: ctx.ffmpeg, timeLeft: () => AD_BY_MS - ctx.elapsed() },
        ad,
      );
      refs = await storeFrames(ctx, run, ad, prepared.frames);
      frames = prepared.frames;
      transcript = prepared.transcript ?? transcript;
      await updateAd(ctx, ad.id, {
        frames: refs as unknown as Json,
        visual_version: VISUAL_VERSION,
        extracted: true,
        warning: prepared.warning,
        transcript,
        media_hash: prepared.mediaHash,
        family: prepared.family,
      });
      if (ctx.elapsed() > CLASSIFY_BY_MS) {
        // Prepared and saved; Jev gets it next step.
        await updateAd(ctx, ad.id, { status: "pending", processing_since: null });
        return;
      }
    }
    if (!refs.length && ![ad.copy, ad.ocr, transcript].some((v) => v?.trim()))
      throw new Error("No creative evidence. Add an image, video, ad copy or transcript.");
    if (!frames && refs.length) frames = await loadFrames(ctx, refs);
    const keys = labKeys(ctx.env);
    const cfg = labConfig(ctx.env);
    const result = await classifyWithJev({
      evidence: { text: ad.copy, transcript, ocr: ad.ocr, visualNotes: ad.visual_notes, headline: ad.headline },
      frames: frames ?? [],
      key: keys.jev,
      model: cfg.jevModel,
      cache: dbCache(ctx.db, run.workspace_id),
      fetchImpl: ctx.fetchImpl,
      // An answer that hasn't come by then is given up on, and the run says so, rather than the step being cut off.
      timeoutMs: Math.max(5_000, Math.min(45_000, ANSWER_BY_MS - ctx.elapsed())),
    });
    const { error: labelError } = await ctx.db.from("ad_researcher_labels").upsert(
      DIMENSIONS.map((d) => ({
        ad_id: ad.id,
        workspace_id: run.workspace_id,
        dimension: d,
        value: result.labels[d].value,
        confidence: result.labels[d].confidence,
      })),
      { onConflict: "ad_id,dimension" },
    );
    if (labelError) throw new Error(`Couldn't save the labels: ${labelError.message}`);
    await updateAd(ctx, ad.id, {
      status: "complete",
      processing_since: null,
      error: null,
      analysis_provider: "jev",
      analysis_version: result.version,
      model: result.model,
      input_tokens: result.inputTokens,
      analysis_cost_usd: result.cost,
      cost_basis: result.costBasis,
      cached: result.cached,
      elapsed_ms: result.elapsedMs,
      visual_samples: result.visualSamples,
      sampled_times: result.sampledTimes as unknown as Json,
    });
    if (result.cost !== null) ctx.cost += result.cost;
    else if (!result.cached) ctx.unknown++;
    ctx.log.push(`Classified ${ad.ad_key}${result.cached ? " (cached)" : ""}`);
  } catch (e) {
    // Meta's CDN refusing a link that says it's still good is something else (and says so, as it did). Refusing one
    // that has run out, or doesn't say, is the link having gone.
    const lasts = linkExpiry(ad.media_url);
    const gone = e instanceof MediaGone && (lasts === null || lasts <= ctx.now());
    const text = gone
      ? expiredNote({ at: lasts, status: e.status })
      : message(e).startsWith("Command failed:")
        ? "Media conversion failed. Check the file and try another format."
        : message(e);
    await updateAd(ctx, ad.id, { status: "failed", error: text.slice(0, 2000), processing_since: null });
    if (gone) ctx.expired++;
    else ctx.log.push("Needs attention: " + ad.ad_key);
    if (e instanceof ProviderError && e.stop && !ctx.stopped) {
      ctx.stopped = e;
      if (e.maybeBilled) ctx.unknown++;
    }
  }
}

/* ————————————————————————————— fresh links */

/** What a lost launch of the request for fresh links says: it may be running, and paid for, with nobody reading it. */
const UNCERTAIN_REFRESH =
  " Apify may have started it without the reply reaching us, and may charge for it. Check Apify Console → Runs. Then press Get fresh links to ask again.";
/** How many of a page's ads are given their link at a time. */
const FRESHEN_AT_ONCE = 8;
/** How many ad ids one request asks after: they travel in its address. */
const KEYS_AT_ONCE = 100;

/**
 * Give the batch's waiting ads the links Meta has just handed out for them. Only an ad that is still to be fetched
 * and whose link has gone takes one: an analysed or prepared ad is left as it is, and so is one whose link is still
 * good. Nothing else about an ad changes, and an ad the batch doesn't hold is not added. Returns how many got one.
 */
async function freshen(ctx: Ctx, run: RunRow, ads: NormalizedAd[]): Promise<number> {
  const now = ctx.now();
  const fresh = new Map(ads.filter((a) => a.mediaUrl && a.mediaUrl.length <= 4096 && !linkGone(a.mediaUrl, now)).map((a) => [a.id, a]));
  const keys = [...fresh.keys()];
  const due: { id: string; ad_key: string }[] = [];
  for (let i = 0; i < keys.length; i += KEYS_AT_ONCE) {
    const { data, error } = await ctx.db
      .from("ad_researcher_ads")
      .select("id, ad_key, media_url, storage_path, extracted, visual_version, frames, error")
      .eq("run_id", run.id)
      .in("status", ["pending", "failed"])
      .in("ad_key", keys.slice(i, i + KEYS_AT_ONCE));
    if (error) throw new Error(`Couldn't read the waiting ads: ${error.message}`);
    for (const ad of data ?? []) {
      // Gone by its own date, or refused by Meta's CDN when it was asked for (a link that doesn't say when).
      if (fetchesCreative(ad) && (linkGone(ad.media_url, now) || ad.error?.startsWith(EXPIRED))) due.push(ad);
    }
  }
  let next = 0;
  const lane = async () => {
    while (next < due.length) {
      const ad = due[next++];
      const from = fresh.get(ad.ad_key)!;
      await updateAd(ctx, ad.id, {
        media_url: from.mediaUrl,
        ...(from.imageUrl && from.imageUrl.length <= 4096 ? { image_url: from.imageUrl } : {}),
        status: "pending",
        error: null,
        processing_since: null,
      });
    }
  };
  await Promise.all(Array.from({ length: FRESHEN_AT_ONCE }, lane));
  return due.length;
}

/**
 * The start of an analysis that was asked to get fresh links first (links.ts): Meta is asked for the batch's ads
 * again, and each ad still waiting takes the link it comes back with. It is a collection in everything but what it
 * does with the answer, and keeps a collection's rules: the launch is paid for and never made twice unseen, and
 * anything that stops it stops the job with the reason, the batch left as it was. Its own state is kept beside the
 * batch's request (apify_input.refresh), so the first collection's record stays what it was.
 */
async function stepRefresh(ctx: Ctx, run: RunRow, state: Refresh): Promise<StepResult> {
  let refresh = state;
  const stamp = () => new Date(ctx.now()).toISOString();
  const keep = (next: Refresh) => {
    refresh = next;
    return saveRun(ctx, run, { apify_input: withRefresh(run.apify_input, { refresh: next }) as unknown as Json });
  };
  const giveUp = async (why: string): Promise<StepResult> => {
    ctx.log.push("Fresh links weren't fetched.");
    await finish(ctx, run, "partial", why, { apify_input: withRefresh(run.apify_input, { refresh: null }) as unknown as Json });
    return { more: false };
  };

  const token = labKeys(ctx.env).apify;
  if (!token) return giveUp(addKey("APIFY_TOKEN"));
  const request = collectionInput(run.apify_input);
  const count = Math.max(1, Math.min(10000, Number(request.count) || 1000));

  if (!refresh.runId) {
    // A step started the paid launch and never heard back.
    if (refresh.launching) return giveUp("The request for fresh links may have started." + UNCERTAIN_REFRESH);
    ctx.log.push("Asking Meta for the same ads again, for fresh links.");
    await keep({ ...refresh, launching: true });
    try {
      const started = await startApify(request, Number(run.apify_budget_usd) || collectionCost(count, 1).cap, token, ctx.fetchImpl);
      await keep({ ...refresh, launching: false, runId: started.id, since: stamp() });
      return { more: true, waitMs: 3000 };
    } catch (e) {
      const uncertain = e instanceof ProviderError && /connection failed/i.test(e.message);
      return giveUp(message(e) + (uncertain ? UNCERTAIN_REFRESH : ""));
    }
  }

  if (!refresh.datasetId) {
    let polled;
    try {
      polled = await pollApify(refresh.runId, token, ctx.fetchImpl);
    } catch (e) {
      return giveUp(`${message(e)} The request for fresh links is run ${refresh.runId} in Apify Console → Runs.`);
    }
    const status = String(polled.status).slice(0, 40);
    if (!APIFY_DONE.includes(polled.status)) {
      const since = refresh.since ? Date.parse(refresh.since) : ctx.now();
      if (ctx.now() - since > APIFY_WAIT_MS) return giveUp(`Apify was still fetching the fresh links after half an hour (run ${refresh.runId}). Press Get fresh links again later.`);
      return { more: true, waitMs: 5000 };
    }
    if (!polled.defaultDatasetId) return giveUp(`Apify's run for the fresh links ended ${status} with nothing to read (run ${refresh.runId}).`);
    ctx.log.push(`Apify run ${refresh.runId} finished: ${status}.`);
    // What it cost is added to what the batch's collection cost: both are the batch's.
    const spent = typeof polled.usageTotalUsd === "number" && polled.usageTotalUsd > 0 ? polled.usageTotalUsd : 0;
    refresh = { ...refresh, datasetId: polled.defaultDatasetId };
    await saveRun(ctx, run, {
      ...(spent ? { apify_cost_usd: Math.round((Number(run.apify_cost_usd ?? 0) + spent) * 10000) / 10000 } : {}),
      apify_input: withRefresh(run.apify_input, { refresh }) as unknown as Json,
    });
  }

  // Read what came back a page (250) at a time. A page read twice after a lost step changes nothing twice.
  let read = refresh.read ?? 0;
  let found = refresh.found ?? 0;
  let done = read >= count;
  while (!done && ctx.elapsed() < STEP_BUDGET_MS - 10_000) {
    const limit = Math.min(250, count - read);
    let rows: unknown[];
    try {
      rows = await apifyItems(refresh.datasetId!, read, limit, token, ctx.fetchImpl);
    } catch (e) {
      return giveUp(`${message(e)} The request for fresh links is run ${refresh.runId} in Apify Console → Runs.`);
    }
    if (rows.length) found += await freshen(ctx, run, apifyAds(rows, stamp()).ads);
    read += rows.length;
    await keep({ ...refresh, read, found });
    done = rows.length < limit || read >= count;
  }
  if (!done) return { more: true };

  ctx.log.push(
    found
      ? `Fresh links for ${found.toLocaleString("en-US")} ad${found === 1 ? "" : "s"}. Analysing ${found === 1 ? "it" : "them"}.`
      : "Meta's library returned none of the ads that were waiting.",
  );
  await saveRun(ctx, run, { apify_input: withRefresh(run.apify_input, { refresh: null, refreshed: { at: stamp(), found } }) as unknown as Json });
  // The analysis itself is the next step's: the ads that got a link are waiting, the rest are set aside there.
  return { more: true };
}

async function stepAnalyse(ctx: Ctx, run: RunRow): Promise<StepResult> {
  const cfg = labConfig(ctx.env);
  const refresh = refreshOf(run.apify_input);
  if (!labKeys(ctx.env).jev) {
    // Nothing is fetched for an analysis that can't be made: a request for fresh links is dropped with it.
    await finish(ctx, run, "partial", addKey("TYPESAFE_API_KEY") + " Imported evidence is saved.", refresh ? { apify_input: withRefresh(run.apify_input, { refresh: null }) as unknown as Json } : {});
    return { more: false };
  }
  // Asked to get fresh links first: that comes before any ad is looked at.
  if (refresh) return stepRefresh(ctx, run, refresh);
  // Ads a dead step left half done: say so, rather than paying for them again unseen.
  const stale = new Date(ctx.now() - STUCK_MS).toISOString();
  const { data: stuck } = await ctx.db
    .from("ad_researcher_ads")
    .update({ status: "failed", error: INTERRUPTED, processing_since: null })
    .eq("run_id", run.id)
    .eq("status", "processing")
    .lt("processing_since", stale)
    .select("ad_key");
  if (stuck?.length) {
    ctx.unknown += stuck.length;
    ctx.log.push(`${stuck.length} interrupted ad${stuck.length === 1 ? "" : "s"} need attention.`);
  }

  // As a job starts: the waiting ads whose creative can no longer be fetched are set aside before any is asked for.
  let aside = run.steps <= 1 ? await setAsideExpired(ctx, run) : 0;
  const setAside = () => {
    const n = aside + ctx.expired;
    if (n) ctx.log.push(`${n.toLocaleString("en-US")} ad${n === 1 ? "" : "s"} set aside: Meta's link${n === 1 ? "" : "s"} to ${n === 1 ? "its creative has" : "their creatives have"} expired.`);
    aside = 0;
    ctx.expired = 0;
  };

  const { data: queue, error } = await ctx.db
    .from("ad_researcher_ads")
    .select("*")
    .eq("run_id", run.id)
    .eq("status", "pending")
    .order("position", { ascending: true })
    .limit(cfg.concurrency * 4);
  if (error) throw new Error(`Couldn't read the queue: ${error.message}`);

  if (!queue?.length) {
    const counts = await runCounts(ctx.db, run.id);
    if (counts.processing > 0) {
      setAside();
      await saveRun(ctx, run);
      return { more: true, waitMs: 5000 };
    }
    setAside();
    ctx.log.push(counts.failed ? `Analysis finished; ${counts.failed.toLocaleString("en-US")} need attention.` : "Analysis finished.");
    await finish(ctx, run, counts.failed || counts.pending ? "partial" : "complete");
    return { more: false };
  }

  let index = 0;
  const worker = async () => {
    while (!ctx.stopped && index < queue.length && ctx.elapsed() < START_BY_MS) {
      await processAd(ctx, run, queue[index++]);
    }
  };
  await Promise.all(Array.from({ length: cfg.concurrency }, worker));

  // A job that was already under way when its links ran out meets them here: the rest are set aside with these.
  if (ctx.expired && !ctx.stopped) aside += await setAsideExpired(ctx, run);
  setAside();

  if (ctx.stopped) {
    ctx.log.push("Stopped: " + ctx.stopped.message);
    await finish(ctx, run, "partial", ctx.stopped.message + " Unfinished ads are saved; resume after the provider issue is resolved.");
    return { more: false };
  }
  await saveRun(ctx, run);
  return { more: true };
}

/* ————————————————————————————— briefs */

async function stepBriefs(ctx: Ctx, run: RunRow): Promise<StepResult> {
  // The selection: the first complete ad of each creative family, up to six.
  const { data: complete, error } = await ctx.db
    .from("ad_researcher_ads")
    .select("id, ad_key, family, copy, ad_researcher_labels(dimension, value, confidence)")
    .eq("run_id", run.id)
    .eq("status", "complete")
    .order("position", { ascending: true })
    .limit(2000);
  if (error) throw new Error(`Couldn't read the ads: ${error.message}`);
  const seen = new Set<string>();
  const selected = (complete ?? []).filter((a) => !seen.has(a.family) && seen.add(a.family)).slice(0, 6);
  if (!selected.length) {
    await finish(ctx, run, "ready", "Classify at least one ad first.");
    return { more: false };
  }
  const brand = (run.brand ?? {}) as Record<string, string>;
  const keys = labKeys(ctx.env);
  const cfg = labConfig(ctx.env);
  while (run.brief_cursor < selected.length && ctx.elapsed() < START_BY_MS) {
    const ad = selected[run.brief_cursor];
    try {
      const source = { id: ad.ad_key, text: ad.copy, labels: labelsOf(ad.ad_researcher_labels) };
      // Claude when ANTHROPIC_API_KEY is set; otherwise the LLM_* writer, or an outline.
      const brief = keys.claude
        ? await claudeBrief(source, brand, keys.claude, {
            timeoutMs: Math.max(10_000, WRITE_BY_MS - ctx.elapsed()),
            fetchImpl: ctx.fetchImpl,
          })
        : await makeBrief(source, brand, keys.writer, ctx.fetchImpl);
      const review = await reviewBrief(brief, brand, { key: keys.jev, model: cfg.jevModel, fetchImpl: ctx.fetchImpl });
      if (review?.cost != null) ctx.cost += review.cost;
      const { error: saveError } = await ctx.db.from("ad_researcher_briefs").insert({
        workspace_id: run.workspace_id,
        run_id: run.id,
        position: run.brief_cursor,
        title: brief.title.slice(0, 200) || "Brief",
        hook: brief.hook.slice(0, 1000),
        beats: brief.beats.slice(0, 5),
        source_ad_id: ad.id,
        source_ad_key: ad.ad_key,
        kind: brief.source === "Model draft" ? "draft" : "outline",
        review: review ? ({ scores: review.scores } as unknown as Json) : null,
        cost_usd: review?.cost ?? null,
      });
      if (saveError) throw new Error(saveError.message);
    } catch (e) {
      ctx.log.push("Brief failed: " + message(e));
    }
    await saveRun(ctx, run, { brief_cursor: run.brief_cursor + 1 });
  }
  if (run.brief_cursor < selected.length) return { more: true };
  const { count } = await ctx.db.from("ad_researcher_briefs").select("id", { count: "exact", head: true }).eq("run_id", run.id);
  ctx.log.push(`Wrote ${count ?? 0} brief${count === 1 ? "" : "s"}.`);
  await finish(ctx, run, (count ?? 0) === selected.length ? "complete" : "partial");
  return { more: false };
}

/* ————————————————————————————— */

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** After a failed read: the run is still in Apify, and can be picked up there instead of paid for twice. */
const carryOn = (run: Pick<RunRow, "apify_run_id">) =>
  ` The run itself is safe in Apify: once that's sorted, load run ${run.apify_run_id} under “Already have a collection in Apify?” instead of collecting again.`;

/** The messages of a run's saved log, oldest first. */
function logLines(log: unknown): string[] {
  return (Array.isArray(log) ? log : [])
    .map((entry) => (entry as { message?: unknown } | null)?.message)
    .filter((m): m is string => typeof m === "string");
}
