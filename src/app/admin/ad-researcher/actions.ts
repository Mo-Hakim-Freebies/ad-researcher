"use server";

/**
 * Ad Researcher's actions — import, upload, collect, attach, analyse,
 * briefs — as server actions. Each leaves anything slow to the background
 * worker (src/lib/ad-researcher/worker.ts), which runs in the app's own process.
 */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/local-db";
import type { Json } from "@/lib/database.types";
import { apifyInput, hash, normalizeMany } from "@/lib/ad-researcher/data";
import { addKey, labConfig } from "@/lib/ad-researcher/env";
import { EXPIRED, linkGone, refreshOf, withRefresh } from "@/lib/ad-researcher/links";
import { AD_COUNTS, MAX_ADS, againRequest, canCollectAgain, collectionCost, creatorOf, nothingRunning } from "@/lib/ad-researcher/pages";
import { JEV_VERSION } from "@/lib/ad-researcher/providers";
import {
  BUCKET,
  MAX_ADS_PER_RUN,
  RUN_COLUMNS,
  insertAds,
  readFrames,
  runCounts,
  runFolder,
  toLabAd,
  toLabBrief,
  withLog,
  type AdWithLabels,
  type LabBrief,
  type LabRun,
  type RunCounts,
} from "@/lib/ad-researcher/store";
import type { LabAd } from "@/lib/ad-researcher/core";
import { kickWorker, stalled, stillStepping } from "@/lib/ad-researcher/kick";

export type LabResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

type Db = Awaited<ReturnType<typeof createClient>>;

const uuid = z.uuid();
const message = (e: unknown) =>
  e instanceof z.ZodError ? "Check the form and try again." : e instanceof Error ? e.message : String(e);

async function readRun(db: Db, runId: string) {
  const { data } = await db
    .from("ad_researcher_runs")
    .select(`${RUN_COLUMNS}, workspace_id, lease_until, brief_cursor`)
    .eq("id", uuid.parse(runId))
    .maybeSingle();
  if (!data) throw new Error("That batch isn't there any more.");
  return data;
}

function assertIdle(run: { job: string | null; lease_until: string | null }) {
  if (run.job) throw new Error("This batch is busy. Wait for it to finish, or stop it.");
  if (stillStepping(run)) throw new Error("The last step is still finishing. Try again in a few seconds.");
}

async function kick(runId: string) {
  const out = await kickWorker(runId);
  return out.ok ? null : out.reason;
}

const today = () => new Date().toISOString().slice(0, 10);

/* ————————————————————————————— bringing ads in */

/**
 * Pasted copy or a JSON import. Each import is a run of its own, so earlier
 * batches stay. A long JSON file comes in chunks: the first makes the run,
 * the rest add to it.
 */
export async function importAds(input: { name?: string; rows: unknown; runId?: string | null }): Promise<
  LabResult<{ runId: string; added: number; total: number }>
> {
  const db = await createClient();
  try {
    const ads = normalizeMany(input.rows, { source: "import" });
    let run: { id: string; workspace_id: string; name: string };
    if (input.runId) {
      const existing = await readRun(db, input.runId);
      if (existing.source !== "import") throw new Error("A batch collected from Meta can't take uploads.");
      assertIdle(existing);
      run = existing;
    } else {
      const name = (input.name?.trim() || ads[0]?.brand || "Import").slice(0, 120) + ` · ${today()}`;
      const { data, error } = await db
        .from("ad_researcher_runs")
        .insert({ name, source: "import", status: "ready", log: withLog([], `Imported ${ads.length} ad records.`) })
        .select("id, workspace_id, name")
        .single();
      if (error) throw new Error(`Couldn't start the batch: ${error.message}`);
      run = data;
    }
    const before = await runCounts(db, run.id);
    if (before.total + ads.length > MAX_ADS_PER_RUN) throw new Error("A batch holds at most 10,000 ads.");
    const added = await insertAds(db, run, ads);
    revalidatePath("/admin/ad-researcher");
    return { ok: true, runId: run.id, added, total: before.total + added };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

const UPLOAD_TYPES: Record<string, { ext: string; kind: "image" | "video" }> = {
  "image/png": { ext: "png", kind: "image" },
  "image/jpeg": { ext: "jpg", kind: "image" },
  "image/webp": { ext: "webp", kind: "image" },
  "video/mp4": { ext: "mp4", kind: "video" },
  "video/quicktime": { ext: "mov", kind: "video" },
};
const MAX_UPLOAD = 60 * 1024 * 1024;
const MAX_UPLOADS = 50;

/**
 * Where the browser should put each file. Each file goes from the browser
 * to the app's upload route (src/app/api/ad-researcher/upload), which keeps it
 * in ./data (up to 60 MB). Uploads join an import run, or start one.
 */
export async function startUploads(input: {
  runId?: string | null;
  files: { name: string; type: string; size: number }[];
}): Promise<LabResult<{ runId: string; uploads: { path: string; name: string; kind: "image" | "video"; type: string }[] }>> {
  const db = await createClient();
  try {
    if (!input.files.length || input.files.length > MAX_UPLOADS) throw new Error(`Upload 1 to ${MAX_UPLOADS} files at a time.`);
    for (const f of input.files) {
      if (!UPLOAD_TYPES[f.type]) throw new Error(`${f.name}: upload a PNG, JPEG or WebP image, or an MP4 or MOV video.`);
      if (!(f.size > 0) || f.size > MAX_UPLOAD) throw new Error(`${f.name}: files must be between 1 byte and 60 MB.`);
    }
    let run: { id: string; workspace_id: string };
    const existing = input.runId ? await readRun(db, input.runId) : null;
    if (existing && existing.source === "import") {
      assertIdle(existing);
      run = existing;
    } else {
      const { data, error } = await db
        .from("ad_researcher_runs")
        .insert({ name: `Uploads · ${today()}`, source: "import", status: "ready" })
        .select("id, workspace_id")
        .single();
      if (error) throw new Error(`Couldn't start the batch: ${error.message}`);
      run = data;
    }
    const uploads = input.files.map((f) => {
      const t = UPLOAD_TYPES[f.type];
      return {
        path: `${runFolder(run.workspace_id, run.id)}/uploads/${randomUUID()}.${t.ext}`,
        name: f.name.slice(0, 150),
        kind: t.kind,
        type: f.type,
      };
    });
    return { ok: true, runId: run.id, uploads };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** The files that made it into the bucket become ads. */
export async function finishUploads(input: {
  runId: string;
  uploads: { path: string; name: string; kind: "image" | "video" }[];
}): Promise<LabResult<{ added: number }>> {
  const db = await createClient();
  try {
    const run = await readRun(db, input.runId);
    const folder = `${runFolder(run.workspace_id, run.id)}/uploads`;
    const pattern = new RegExp(`^${folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[0-9a-f-]{36}\\.(png|jpg|webp|mp4|mov)$`);
    const asked = input.uploads
      .filter((u) => pattern.test(u.path) && (u.kind === "image" || u.kind === "video"))
      .slice(0, MAX_UPLOADS);
    // Ask for each file by name: a folder listing stops at 1,000 entries.
    const { data: found } = asked.length
      ? await db.storage.from(BUCKET).createSignedUrls(asked.map((u) => u.path), 60)
      : { data: [] };
    const present = new Set((found ?? []).filter((f) => f.signedUrl && !f.error).map((f) => f.path));
    const good = asked.filter((u) => present.has(u.path));
    if (!good.length) throw new Error("None of the files arrived. Try the upload again.");
    const before = await runCounts(db, run.id);
    if (before.total + good.length > MAX_ADS_PER_RUN) throw new Error("A batch holds at most 10,000 ads.");
    const { data: last } = await db
      .from("ad_researcher_ads")
      .select("position")
      .eq("run_id", run.id)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    const start = last ? last.position + 1 : 0;
    const { error } = await db.from("ad_researcher_ads").insert(
      good.map((u, i) => ({
        workspace_id: run.workspace_id,
        run_id: run.id,
        ad_key: u.path.split("/").pop()!.replace(/\.[a-z0-9]+$/, ""),
        position: start + i,
        brand: u.name.replace(/\.[A-Za-z0-9]+$/, "").slice(0, 150) || "Uploaded creative",
        kind: u.kind,
        source: "upload",
        storage_path: u.path,
        // Replaced by the file's own fingerprint once it's prepared.
        family: hash(u.path).slice(0, 16),
      })),
    );
    if (error) throw new Error(`Couldn't save the uploads: ${error.message}`);
    await db
      .from("ad_researcher_runs")
      .update({ status: "ready", log: withLog(run.log, ...good.map((u) => `Uploaded ${u.name}`)) })
      .eq("id", run.id);
    revalidatePath("/admin/ad-researcher");
    return { ok: true, added: good.length };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/* ————————————————————————————— collecting from Meta
 *
 * Finding a brand's page by name isn't here: it's a lookup, not a change, and
 * it's slow, so it has its own route (src/app/api/ad-researcher/pages).
 */

/**
 * Start a collection: up to `perSource` ads from each link. The Apify cap is
 * worked out here from that size (see collectionCost), not taken from the page.
 */
/** Make the batch for a collection, ready for the worker: the request Apify will get, and the cap it stops at. */
async function beginCollection(
  db: Db,
  input: { name?: string; urls: string[]; perSource: number; log?: string[] },
) {
  const perSource = Number(input.perSource);
  if (!(AD_COUNTS as readonly number[]).includes(perSource)) throw new Error("Choose how many ads to collect.");
  if (!Array.isArray(input.urls) || !input.urls.length) throw new Error("Pick a page to collect first.");
  const { ads, cap: budget } = collectionCost(perSource, input.urls.length);
  const apify = apifyInput(input.urls, Math.min(MAX_ADS, ads), Math.min(perSource, ads));
  const host = (() => {
    try {
      return new URL(apify.urls[0].url).searchParams.get("q") || "Meta collection";
    } catch {
      return "Meta collection";
    }
  })();
  const { data: run, error } = await db
    .from("ad_researcher_runs")
    .insert({
      name: `${(input.name?.trim() || host).slice(0, 120)} · ${today()}`,
      source: "apify",
      status: "collecting",
      job: "collect",
      apify_input: apify as unknown as Json,
      apify_budget_usd: Math.round(budget * 100) / 100,
      ...(input.log?.length ? { log: withLog([], ...input.log) } : {}),
    })
    .select("id, name")
    .single();
  if (error) throw new Error(`Couldn't start the batch: ${error.message}`);
  return run;
}

export async function startCollection(input: {
  name?: string;
  urls: string[];
  perSource: number;
}): Promise<LabResult<{ runId: string; warning: string | null }>> {
  const db = await createClient();
  try {
    if (!labConfig().apify) throw new Error("Apify key missing. " + addKey("APIFY_TOKEN"));
    const run = await beginCollection(db, { name: input.name, urls: input.urls, perSource: input.perSource });
    revalidatePath("/admin/ad-researcher");
    return { ok: true, runId: run.id, warning: await kick(run.id) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/**
 * Collect a failed batch again: the same pages and the same size, as a fresh
 * batch in its place. Only for an attempt that left nothing in Apify to load
 * (canCollectAgain), so nothing is paid for twice. The empty attempt gives way
 * to the new batch, whose log says what it replaces.
 *
 * With `stopped`, the new attempt asks for the pages' stopped ads as well as
 * any running. That's only for an attempt that found nothing because nothing
 * was running (nothingRunning): its links are known to ask for every running
 * ad and nothing narrower, so widening them asks for everything the pages have
 * run.
 */
export async function collectAgain(runId: string, stopped = false): Promise<LabResult<{ runId: string; warning: string | null }>> {
  const db = await createClient();
  try {
    if (!labConfig().apify) throw new Error("Apify key missing. " + addKey("APIFY_TOKEN"));
    const old = await readRun(db, runId);
    assertIdle(old);
    const request = againRequest(old.apify_input);
    if (!request || !canCollectAgain(old))
      throw new Error(
        "This batch can't be collected again from here. If its run is still in Apify, load it by its run ID under “Already have a collection in Apify?”. Otherwise use Collect from Meta.",
      );
    if ((await runCounts(db, old.id)).total) throw new Error("This batch already holds ads. Use Collect from Meta to start another.");
    const quiet = stopped ? nothingRunning(old) : null;
    if (stopped && !quiet)
      throw new Error("Stopped ads can be added from here only when the collection found nothing running. Use Collect from Meta and choose which ads to collect.");
    const before = old.apify_run_id
      ? `Apify run ${old.apify_run_id} ${old.apify_status === "SUCCEEDED" ? "finished with no ads" : `ended ${old.apify_status ?? "without a status"}`}`
      : "it never started";
    const run = await beginCollection(db, {
      name: creatorOf(old).name,
      ...request,
      ...(quiet ? { urls: quiet.sources.map((s) => s.everything) } : {}),
      log: [
        `Collecting again${quiet ? ", stopped ads as well as running ones" : ""}. The attempt before, on ${old.created_at.slice(0, 10)} at ${old.created_at.slice(11, 16)} UTC: ${before}.`,
      ],
    });
    // The empty attempt gives way to the new batch: it holds no ads, and what it was is in the new batch's log.
    const { error: gone } = await db.from("ad_researcher_runs").delete().eq("id", old.id);
    revalidatePath("/admin/ad-researcher");
    const warnings = [await kick(run.id), gone ? "The earlier empty batch couldn't be removed: delete it from its card." : null].filter(Boolean);
    return { ok: true, runId: run.id, warning: warnings.join(" ") || null };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** A run already in Apify (its launch reply was lost, or it ran elsewhere): read it instead of paying again. */
export async function attachApifyRun(input: { apifyRunId: string; limit: number; name?: string }): Promise<
  LabResult<{ runId: string; warning: string | null }>
> {
  const db = await createClient();
  try {
    if (!labConfig().apify) throw new Error("Apify key missing. " + addKey("APIFY_TOKEN"));
    const id = input.apifyRunId.trim();
    if (!/^[\w-]{5,100}$/.test(id)) throw new Error("That doesn't look like an Apify run ID. Copy it from Apify Console → Runs.");
    const limit = Math.max(1, Math.min(10000, Math.floor(Number(input.limit) || 1000)));
    const { data: run, error } = await db
      .from("ad_researcher_runs")
      .insert({
        name: `${(input.name?.trim() || `Apify run ${id}`).slice(0, 120)} · ${today()}`,
        source: "apify",
        status: "collecting",
        job: "collect",
        apify_input: { count: limit } as Json,
        apify_run_id: id,
        apify_waiting_since: new Date().toISOString(),
          log: withLog([], `Attached the existing Apify run ${id}.`),
      })
      .select("id, name")
      .single();
    if (error) throw new Error(`Couldn't load that collection: ${error.message}`);
    revalidatePath("/admin/ad-researcher");
    return { ok: true, runId: run.id, warning: await kick(run.id) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/* ————————————————————————————— analysing, briefs */

/** Analyse (or Try again): everything not yet analysed by this version of the Jev request, failed ads included. */
export async function startAnalysis(runId: string): Promise<LabResult<{ queued: number; warning: string | null }>> {
  const db = await createClient();
  try {
    const cfg = labConfig();
    if (cfg.provider !== "jev")
      throw new Error("Ad Researcher here classifies with Jev. Set ANALYSIS_PROVIDER to jev in your .env file, or remove it.");
    if (!cfg.jev) throw new Error(addKey("TYPESAFE_API_KEY"));
    const run = await readRun(db, runId);
    assertIdle(run);
    const { error: retryError } = await db
      .from("ad_researcher_ads")
      .update({ status: "pending", error: null })
      .eq("run_id", run.id)
      .eq("status", "failed");
    if (retryError) throw new Error(`Couldn't queue the unfinished ads: ${retryError.message}`);
    // Results from another version of the request are analysed again; their costs stay on the ledger.
    const { error: staleError } = await db
      .from("ad_researcher_ads")
      .update({ status: "pending" })
      .eq("run_id", run.id)
      .eq("status", "complete")
      .or(`analysis_version.is.null,analysis_version.neq.${JEV_VERSION}`);
    if (staleError) throw new Error(`Couldn't queue the older results: ${staleError.message}`);
    const counts = await runCounts(db, run.id);
    if (!counts.total) throw new Error("Collect or upload ads first.");
    if (!counts.pending) throw new Error("Every ad is already analysed.");
    const { error } = await db
      .from("ad_researcher_runs")
      .update({
        job: "analyse",
        status: "analysing",
        error: null,
        steps: 0,
        log: withLog(run.log, "Processing imported evidence."),
        // Analyse never fetches fresh links: only Get fresh links does. A request for them that was left behind
        // (a job stopped part-way) is not picked up by this one.
        ...(refreshOf(run.apify_input) ? { apify_input: withRefresh(run.apify_input, { refresh: null }) as Json } : {}),
      })
      .eq("id", run.id);
    if (error) throw new Error(`Couldn't start: ${error.message}`);
    revalidatePath("/admin/ad-researcher");
    return { ok: true, queued: counts.pending, warning: await kick(run.id) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/**
 * Whether any of a batch's waiting ads has lost its link: said of it already, or told by the link's own date. Read a
 * thousand at a time and stopped at the first, so a paid request for fresh links is never made for a batch that
 * needs none.
 */
async function anyLinkGone(db: Db, runId: string): Promise<boolean> {
  const { count } = await db
    .from("ad_researcher_ads")
    .select("id", { count: "exact", head: true })
    .eq("run_id", runId)
    .eq("status", "failed")
    .like("error", `${EXPIRED}%`);
  if (count) return true;
  const now = Date.now();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("ad_researcher_ads")
      .select("media_url, storage_path")
      .eq("run_id", runId)
      .in("status", ["pending", "failed"])
      .order("position", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`Couldn't read the waiting ads: ${error.message}`);
    if ((data ?? []).some((ad) => !ad.storage_path && linkGone(ad.media_url, now))) return true;
    if (!data || data.length < 1000) return false;
  }
}

/**
 * Get fresh links, then analyse: for a batch whose ads weren't analysed before Meta's links to their creatives ran
 * out (links.ts). Meta is asked for the batch's ads again, with the batch's own request and at a collection's price,
 * and each ad still waiting takes the link it comes back with. The batch stays the batch: nothing is added to it.
 * The analysis then goes on by itself.
 *
 * It's a paid request, so it's only ever started from here, by a person: an analysis started with Analyse or
 * Try again never fetches links.
 */
export async function refreshLinks(runId: string): Promise<LabResult<{ warning: string | null }>> {
  const db = await createClient();
  try {
    const cfg = labConfig();
    if (cfg.provider !== "jev")
      throw new Error("Ad Researcher here classifies with Jev. Set ANALYSIS_PROVIDER to jev in your .env file, or remove it.");
    if (!cfg.jev) throw new Error(addKey("TYPESAFE_API_KEY"));
    if (!cfg.apify) throw new Error("Apify key missing. " + addKey("APIFY_TOKEN"));
    const run = await readRun(db, runId);
    assertIdle(run);
    if (run.source !== "apify" || !againRequest(run.apify_input))
      throw new Error("This batch has no page of its own to ask again. Collect the page from Collect from Meta instead.");
    const counts = await runCounts(db, run.id);
    if (!counts.pending && !counts.failed) throw new Error("Every ad is already analysed.");
    if (!(await anyLinkGone(db, run.id))) throw new Error("None of this batch's links has expired. Press Analyse.");
    const { error } = await db
      .from("ad_researcher_runs")
      .update({
        job: "analyse",
        status: "analysing",
        error: null,
        steps: 0,
        apify_input: withRefresh(run.apify_input, { refresh: { at: new Date().toISOString() } }) as Json,
        log: withLog(run.log, "Getting fresh links from Meta."),
      })
      .eq("id", run.id);
    if (error) throw new Error(`Couldn't start: ${error.message}`);
    revalidatePath("/admin/ad-researcher");
    return { ok: true, warning: await kick(run.id) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

const brandSchema = z.object({
  name: z.string().max(5000).default(""),
  audience: z.string().max(5000).default(""),
  facts: z.string().max(5000).default(""),
  offer: z.string().max(5000).default(""),
});

/** Up to six briefs from the run's distinct creative families, for your own product. */
export async function writeBriefs(runId: string, brandInput: z.input<typeof brandSchema>): Promise<
  LabResult<{ warning: string | null }>
> {
  const db = await createClient();
  try {
    const brand = brandSchema.parse(brandInput);
    const run = await readRun(db, runId);
    assertIdle(run);
    const counts = await runCounts(db, run.id);
    if (!counts.complete) throw new Error("Analyse some ads first.");
    const { error: clearError } = await db.from("ad_researcher_briefs").delete().eq("run_id", run.id);
    if (clearError) throw new Error(`Couldn't clear the earlier briefs: ${clearError.message}`);
    const { error } = await db
      .from("ad_researcher_runs")
      .update({
        brand: brand as Json,
        brief_cursor: 0,
        job: "briefs",
        status: "writing",
        error: null,
        steps: 0,
        log: withLog(run.log, "Writing briefs."),
      })
      .eq("id", run.id);
    if (error) throw new Error(`Couldn't start: ${error.message}`);
    revalidatePath("/admin/ad-researcher");
    return { ok: true, warning: await kick(run.id) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/* ————————————————————————————— progress, stop, delete */

/** How many changed ads one answer carries: far more than a couple of seconds of a job ever changes. */
const FEED_ADS = 300;
/** A time as the database writes it. Nothing else is taken for one. */
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;

export type RunFeed = {
  run: LabRun & { lease_until: string | null };
  counts: RunCounts;
  worker: string | null;
  /** The ads that changed since the page last asked, oldest change first, as the page holds an ad. */
  ads: LabAd[];
  /** Every brief the batch has, oldest first. */
  briefs: LabBrief[];
  /** Where to ask from next time: the newest change now handed over. */
  cursor: string;
};

/**
 * The page asks this every couple of seconds while a job runs: where the batch has got to, and which of its ads
 * changed since it last asked. That is what the page moves to: an ad taken up, an ad labelled, a brief written.
 * It reads; the one thing it does is start a stalled chain again.
 */
export async function runFeed(runId: string, since: string): Promise<LabResult<RunFeed>> {
  const db = await createClient();
  try {
    const run = await readRun(db, runId);
    const counts = await runCounts(db, run.id);
    let worker: string | null = null;
    if (run.job && stalled(run)) worker = await kick(run.id);
    const from = STAMP.test(since) ? since : new Date(0).toISOString();
    const { data: changed, error } = await db
      .from("ad_researcher_ads")
      .select("*, ad_researcher_labels(dimension, value, confidence)")
      .eq("run_id", run.id)
      .gt("updated_at", from)
      .order("updated_at", { ascending: true })
      .limit(FEED_ADS);
    if (error) throw new Error(`Couldn't read what changed: ${error.message}`);
    const { data: briefs, error: briefError } = await db.from("ad_researcher_briefs").select("*").eq("run_id", run.id).order("position", { ascending: true }).order("created_at", { ascending: true });
    if (briefError) throw new Error(`Couldn't read the briefs: ${briefError.message}`);
    const shown: RunFeed["run"] = {
      id: run.id, name: run.name, source: run.source, status: run.status, job: run.job,
      created_at: run.created_at, updated_at: run.updated_at, error: run.error,
      apify_status: run.apify_status, apify_run_id: run.apify_run_id, apify_imported: run.apify_imported,
      apify_input: run.apify_input, apify_cost_usd: run.apify_cost_usd, apify_budget_usd: run.apify_budget_usd, jev_cost_usd: run.jev_cost_usd,
      unknown_cost_requests: run.unknown_cost_requests, brand: run.brand, log: run.log, brief_cursor: run.brief_cursor, lease_until: run.lease_until,
    };
    const rows = (changed ?? []) as AdWithLabels[];
    return { ok: true, run: shown, counts, worker, ads: rows.map(toLabAd), briefs: (briefs ?? []).map(toLabBrief), cursor: rows.at(-1)?.updated_at ?? from };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

export async function stopRun(runId: string): Promise<LabResult> {
  const db = await createClient();
  try {
    const run = await readRun(db, runId);
    if (!run.job) return { ok: true };
    const status = run.job === "collect" ? "collection_error" : "partial";
    // Stopped while it was getting fresh links: the request for them is dropped, so no later job picks it up.
    const refreshing = run.job === "analyse" ? refreshOf(run.apify_input) : null;
    const { error } = await db
      .from("ad_researcher_runs")
      .update({
        job: null,
        status,
        error:
          run.job === "collect"
            ? "Stopped. Apify may still be collecting: load it later by its run ID, under “Already have a collection in Apify?”, to read the results without paying again."
            : refreshing
              ? `Stopped while getting fresh links.${refreshing.runId ? ` Apify may still be running the request (run ${refreshing.runId}), and charges for what it collects.` : ""} Press Get fresh links to ask again.`
              : "Stopped. The ads not yet analysed are saved: press Analyse to carry on.",
        log: withLog(run.log, "Stopped by you."),
        ...(refreshing ? { apify_input: withRefresh(run.apify_input, { refresh: null }) as Json } : {}),
      })
      .eq("id", run.id);
    if (error) throw new Error(error.message);
    revalidatePath("/admin/ad-researcher");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** A run and everything in it: ads, labels, briefs, uploads and prepared frames. */
export async function deleteRun(runId: string): Promise<LabResult> {
  const db = await createClient();
  try {
    const run = await readRun(db, runId);
    assertIdle(run);
    const paths: string[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: readError } = await db
        .from("ad_researcher_ads")
        .select("storage_path, frames")
        .eq("run_id", run.id)
        .order("position", { ascending: true })
        .range(from, from + 999);
      if (readError) throw new Error(`Couldn't list the batch's files: ${readError.message}`);
      for (const a of data ?? []) {
        if (a.storage_path) paths.push(a.storage_path);
        for (const f of readFrames(a.frames)) paths.push(f.path);
      }
      if (!data || data.length < 1000) break;
    }
    // Files first: if this fails, the run is still here to delete again, rather than its files left behind.
    for (let i = 0; i < paths.length; i += 100) {
      const { error: removeError } = await db.storage.from(BUCKET).remove(paths.slice(i, i + 100));
      if (removeError) throw new Error(`Couldn't remove the batch's files: ${removeError.message}`);
    }
    const counts = await runCounts(db, run.id);
    const { error } = await db.from("ad_researcher_runs").delete().eq("id", run.id);
    if (error) throw new Error(`Couldn't delete it: ${error.message}`);
    revalidatePath("/admin/ad-researcher");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}
