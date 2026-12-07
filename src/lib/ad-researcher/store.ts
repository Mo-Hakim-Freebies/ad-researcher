import "server-only";

/**
 * Ad Researcher · reading and writing runs, ads and labels (migration 0078):
 * one run per batch, its ads, their labels and briefs.
 */
import type { LocalDb } from "@/lib/local-db";
import type { Database, Json } from "@/lib/database.types";
import type { LabAd, LabAdStatus } from "./core";
import type { NormalizedAd } from "./data";
import { linkExpiry } from "./links";
import { DIMENSIONS, type Dimension, type Label, type Labels } from "./schema";

export type Db = LocalDb;
type Tables = Database["public"]["Tables"];
export type RunRow = Tables["ad_researcher_runs"]["Row"];
export type AdRow = Tables["ad_researcher_ads"]["Row"];
export type BriefRow = Tables["ad_researcher_briefs"]["Row"];
export type LabelRow = Tables["ad_researcher_labels"]["Row"];

export const BUCKET = "ad-researcher";
export const MAX_ADS_PER_RUN = 10000;
/**
 * How many ads one request reads. Kept from the hosted version, where a request that read too many rows at once was
 * stopped: an ad comes with its seven labels, so a hundred ads are some eight hundred rows.
 */
export const ADS_PER_REQUEST = 100;
/** How many of those requests run side by side. */
export const REQUESTS_AT_ONCE = 4;
/** A run's positions run on from nought. One whose positions are far sparser than that gets wider slices, not more of them. */
const MAX_SLICES = 2000;

export const runFolder = (workspaceId: string, runId: string) => `${workspaceId}/${runId}`;
export const framePath = (workspaceId: string, runId: string, adId: string, index: number) =>
  `${runFolder(workspaceId, runId)}/frames/${adId}/${index}.jpg`;

/** The page's link to a prepared frame: the frame route reads it from the local file store. */
export const frameUrl = (adId: string, index: number) => `/api/ad-researcher/frame/${adId}/${index}`;

export type FrameRef = { path: string; time: number | null };

export function readFrames(value: Json | null | undefined): FrameRef[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((f) => (f && typeof f === "object" && !Array.isArray(f) ? (f as Record<string, unknown>) : null))
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f.path === "string"))
    .map((f) => ({ path: f.path as string, time: typeof f.time === "number" ? f.time : null }))
    .slice(0, 4);
}

/**
 * The frame that stands for a prepared ad, wherever one picture of it is
 * shown: one after the opening when there is one (a video's first can be
 * black), else its only one. Null for an ad with no prepared frames.
 */
export function pictureFrame(frames: FrameRef[]): number | null {
  if (!frames.length) return null;
  const later = frames.findIndex((f) => (f.time ?? 0) > 0);
  return later >= 0 ? later : 0;
}

/** Append to a run's activity, keeping the last 80 lines. */
export function withLog(existing: Json | null | undefined, ...messages: string[]): Json {
  const prior = Array.isArray(existing) ? existing : [];
  const time = new Date().toISOString();
  return [...prior, ...messages.map((message) => ({ time, message: message.slice(0, 500) }))].slice(-80) as Json;
}

/** New ad rows for a run, in the order given. */
export function adRows(
  ads: NormalizedAd[],
  run: { id: string; workspace_id: string },
  startPosition = 0,
): Tables["ad_researcher_ads"]["Insert"][] {
  return ads.map((a, i) => ({
    workspace_id: run.workspace_id,
    run_id: run.id,
    ad_key: a.id,
    position: startPosition + i,
    brand: a.brand,
    copy: a.text,
    headline: a.headline,
    transcript: a.transcript,
    ocr: a.ocr,
    visual_notes: a.visualNotes,
    start_date: a.startDate,
    end_date: a.endDate,
    collected_at: a.collectedAt,
    active: a.active,
    url: a.url && a.url.length <= 2048 ? a.url : null,
    image_url: a.imageUrl && a.imageUrl.length <= 4096 ? a.imageUrl : null,
    media_url: a.mediaUrl && a.mediaUrl.length <= 4096 ? a.mediaUrl : null,
    kind: a.kind,
    collation_id: a.collationId,
    family: a.family,
    source: a.source,
  }));
}

/** Add ads to a run. The same ad twice in a run is kept once. Returns how many were new. */
export async function insertAds(db: Db, run: { id: string; workspace_id: string }, ads: NormalizedAd[]) {
  const { data: last } = await db
    .from("ad_researcher_ads")
    .select("position")
    .eq("run_id", run.id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const start = last ? last.position + 1 : 0;
  let added = 0;
  const rows = adRows(ads, run, start);
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await db
      .from("ad_researcher_ads")
      .upsert(rows.slice(i, i + 500), { onConflict: "run_id,ad_key", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(`Couldn't save the ads: ${error.message}`);
    added += data?.length ?? 0;
  }
  return added;
}

export type RunCounts = { total: number; pending: number; processing: number; complete: number; failed: number };

const STATUSES: LabAdStatus[] = ["pending", "processing", "complete", "failed"];

export async function runCounts(db: Db, runId: string): Promise<RunCounts> {
  const counts = await Promise.all(
    STATUSES.map(async (status) => {
      const { count, error } = await db
        .from("ad_researcher_ads")
        .select("id", { count: "exact", head: true })
        .eq("run_id", runId)
        .eq("status", status);
      // A count that couldn't be made isn't a count of none: a batch must never look empty because the database was busy.
      if (error) throw new Error(`Couldn't count the run's ads: ${error.message}`);
      return count ?? 0;
    }),
  );
  const [pending, processing, complete, failed] = counts;
  return { total: pending + processing + complete + failed, pending, processing, complete, failed };
}

/** The same counts, from ads already in hand: a page that has loaded the run needn't ask the database again. */
export function countAds(ads: Pick<AdRow, "status">[]): RunCounts {
  const of = (status: LabAdStatus) => ads.reduce((n, ad) => n + (ad.status === status ? 1 : 0), 0);
  const [pending, processing, complete, failed] = STATUSES.map(of);
  return { total: pending + processing + complete + failed, pending, processing, complete, failed };
}

export type AdWithLabels = AdRow & { ad_researcher_labels: Pick<LabelRow, "dimension" | "value" | "confidence">[] | null };

/**
 * Every ad of a run with its labels, in order.
 *
 * Read a slice of positions at a time, a few slices side by side. One request for the whole run is what a large batch
 * can't afford: at a thousand ads it ran past the database's eight seconds, and the batch's page failed to open.
 */
export async function loadRunAds(db: Db, runId: string): Promise<AdWithLabels[]> {
  // Where the run's positions end. One row.
  const { data: last, error } = await twice(() =>
    db.from("ad_researcher_ads").select("position").eq("run_id", runId).order("position", { ascending: false }).limit(1).maybeSingle(),
  );
  if (error) throw new Error(`Couldn't load the run's ads: ${error.message}`);
  if (!last) return [];
  const width = Math.max(ADS_PER_REQUEST, Math.ceil((last.position + 1) / MAX_SLICES));
  const starts: number[] = [];
  for (let from = 0; from <= last.position; from += width) starts.push(from);
  const slices = await sideBySide(starts, REQUESTS_AT_ONCE, (from) => adsBetween(db, runId, from, from + width));
  return slices.flat().slice(0, MAX_ADS_PER_RUN);
}

/** A run's ads from one position up to (not including) another, with their labels. */
async function adsBetween(db: Db, runId: string, from: number, to: number): Promise<AdWithLabels[]> {
  const out: AdWithLabels[] = [];
  // One request, as positions are a run's own count. PostgREST hands back 1,000 rows at most, so a slice that
  // somehow holds more is read on.
  for (let skip = 0; ; skip += 1000) {
    const { data, error } = await twice(() =>
      db
        .from("ad_researcher_ads")
        .select("*, ad_researcher_labels(dimension, value, confidence)")
        .eq("run_id", runId)
        .gte("position", from)
        .lt("position", to)
        .order("position", { ascending: true })
        .order("id", { ascending: true })
        .range(skip, skip + 999),
    );
    if (error) throw new Error(`Couldn't load the run's ads: ${error.message}`);
    out.push(...((data ?? []) as AdWithLabels[]));
    if (!data || data.length < 1000) return out;
  }
}

/** Reading is safe to repeat, and one busy moment shouldn't cost the whole page: a refused request is made once more. */
async function twice<T extends { error: unknown }>(request: () => PromiseLike<T>): Promise<T> {
  const first = await request();
  return first.error ? await request() : first;
}

/** Do the work for each item, a few at a time, and give the results back in the items' order. */
async function sideBySide<T, R>(items: T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const lane = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await work(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, lane));
  return results;
}

export function labelsOf(rows: Pick<LabelRow, "dimension" | "value" | "confidence">[] | null | undefined): Labels | null {
  if (!rows?.length) return null;
  const labels: Labels = {};
  for (const r of rows)
    if ((DIMENSIONS as readonly string[]).includes(r.dimension))
      labels[r.dimension as Dimension] = { value: r.value, confidence: Number(r.confidence) } satisfies Label;
  return labels;
}

/** A saved ad as the dashboard reads it. Copy is trimmed for the page; the export has it in full. */
export function toLabAd(row: AdWithLabels): LabAd {
  const frames = readFrames(row.frames);
  const preview = pictureFrame(frames);
  // Only an ad whose creative is still to be fetched depends on Meta's link to it.
  const expires = row.status === "complete" || frames.length || row.storage_path ? null : linkExpiry(row.media_url);
  return {
    id: row.id,
    adKey: row.ad_key,
    brand: row.brand,
    text: row.copy.slice(0, 6000),
    headline: row.headline,
    transcript: row.transcript.slice(0, 6000),
    ocr: row.ocr.slice(0, 2000),
    visualNotes: row.visual_notes.slice(0, 2000),
    startDate: row.start_date,
    endDate: row.end_date ?? null,
    collectedAt: row.collected_at,
    updatedAt: row.updated_at,
    active: row.active,
    url: row.url,
    imageUrl: preview !== null ? frameUrl(row.id, preview) : row.image_url,
    kind: row.kind as LabAd["kind"],
    family: row.family,
    source: row.source,
    status: row.status as LabAdStatus,
    error: row.error,
    linkExpires: expires === null ? null : new Date(expires).toISOString(),
    labels: row.status === "complete" ? labelsOf(row.ad_researcher_labels) : null,
    frames: frames.map((f, i) => ({ url: frameUrl(row.id, i), time: f.time })),
    warning: row.warning,
    model: row.model,
    analysisVersion: row.analysis_version,
    analysisCost: row.analysis_cost_usd === null ? null : Number(row.analysis_cost_usd),
    costBasis: row.cost_basis,
    inputTokens: row.input_tokens,
    cached: row.cached,
    visualSamples: row.visual_samples,
  };
}

export type LabBrief = {
  id: string;
  title: string;
  hook: string;
  beats: string[];
  sourceIds: string[];
  source: string;
  review: { scores?: { clarity?: number; fit?: number; support?: number } } | null;
};

export function toLabBrief(row: BriefRow): LabBrief {
  const review = row.review && typeof row.review === "object" && !Array.isArray(row.review) ? (row.review as LabBrief["review"]) : null;
  return {
    id: row.id,
    title: row.title,
    hook: row.hook,
    beats: row.beats,
    sourceIds: row.source_ad_id ? [row.source_ad_id] : [],
    source: row.kind === "draft" ? "Model draft" : "Editable outline",
    review,
  };
}

/** A run as the page lists it. */
export type LabRun = Pick<
  RunRow,
  | "id"
  | "name"
  | "source"
  | "status"
  | "job"
  | "created_at"
  | "updated_at"
  | "error"
  | "apify_status"
  | "apify_run_id"
  | "apify_imported"
  | "apify_input"
  | "apify_cost_usd"
  | "apify_budget_usd"
  | "jev_cost_usd"
  | "unknown_cost_requests"
  | "brand"
  | "log"
  | "brief_cursor"
>;

export const RUN_COLUMNS =
  "id, name, source, status, job, created_at, updated_at, error, apify_status, apify_run_id, apify_imported, apify_input, apify_cost_usd, apify_budget_usd, jev_cost_usd, unknown_cost_requests, brand, log, brief_cursor";
