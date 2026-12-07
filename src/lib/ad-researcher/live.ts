/**
 * Ad Researcher · the research page in motion.
 *
 * The page moves the way the recording studio's stage does: tiles dealt and
 * read, counters turning, a clock and a progress line, each step ticked off.
 * The studio simulates all of that. Here every one of them follows something
 * that really happened to a batch, and this file is the arithmetic of that:
 * what the counters read once so many ads have been played, which steps are
 * done, how long a job has run, and when to play what has arrived.
 *
 * Two things are played. A finished batch is played in once when it's opened,
 * at the studio's pace and over the studio's first clip length; Play again (R)
 * plays that same animation from the start, and never starts a job, asks Meta
 * or spends anything. A batch at work plays what a job has done since the page
 * last asked, held back until
 * there's enough of it to play as a burst at that same pace: a real analysis
 * finishes an ad every several seconds, and the page is not to trickle.
 *
 * Pure functions, so they can be checked without a browser.
 */
import { families, ranDays, type LabAd } from "./core";
import { OLD_DAYS } from "./graph";
import { refreshOf } from "./links";
import { LENS, runTime } from "./motion";
import { DIMENSIONS } from "./schema";
import type { LabRun, RunCounts } from "./store";

/** How long a finished batch takes to play in: the studio's first clip length. */
export const RUSH_SECONDS = 20;

/** How far through a batch the playhead is, t seconds into playing it in: the studio's own run curve, from rest to rest. */
export const rushShare = (t: number, duration = RUSH_SECONDS) => (duration > 0 ? runTime(t, duration) / runTime(duration, duration) : 1);

/**
 * A burst: the ads a job has finished since the last one, played together.
 * It goes once this many are waiting, or after this many seconds with any
 * waiting, or when the job ends; and it plays this many ads a second, which
 * is about the pace the studio's light stage scores them at.
 */
export const BURST = { ads: 8, seconds: 20, rate: 14 } as const;
export const burstDue = (waiting: number, sinceLast: number, ended: boolean) => waiting > 0 && (ended || waiting >= BURST.ads || sinceLast >= BURST.seconds);

/**
 * When each of a batch's cards (the patterns found, then the briefs) starts to
 * be written, t seconds into its being played in: the first once the reading
 * is under way, the next every few seconds after, as the studio's are, and
 * closer together when there are many, so the last is written before the run
 * closes.
 */
export const cardBorn = (k: number, cards: number, duration = RUSH_SECONDS) => 1.2 + k * Math.min(3.2, (duration - 6) / Math.max(1, cards));
/** Two cards never begin together: the next waits this many seconds, as the stage's first ones are written one after another. */
export const CARD_GAP = 0.5;

/**
 * Under the lens, a batch being played in has this many creatives read up
 * close, one after another, each for as long: a whole number of them, so the
 * last is read to the end, as on the studio's stage.
 */
export function lensTurns(duration = RUSH_SECONDS): { turns: number; each: number } {
  const turns = Math.max(1, Math.round(duration / LENS.each));
  return { turns, each: duration / turns };
}

/* ————————————————————————————— played in once a visit */

/**
 * The batches played in during this visit are remembered in a cookie, so the
 * server can draw a batch that is about to be played in ready for it: nothing
 * of the finished page shows first, to be taken away again. It only travels
 * with Ad Researcher's own pages, and a visit is over once this long has gone
 * by without a batch being played in.
 */
export const PLAYED_COOKIE = "ad_researcher_played";
const PLAYED_PATH = "/admin/ad-researcher";
const PLAYED_FOR = 6 * 60 * 60;
const PLAYED_KEPT = 24;
/** A batch is remembered by the first eight letters of its id: enough to tell a visit's batches apart, and short. */
const short = (runId: string) => runId.slice(0, 8).toLowerCase();

/** The batches played in, from the cookie's value. */
export const playedFrom = (value: string | null | undefined): string[] =>
  (value ?? "")
    .split(".")
    .filter((s) => /^[0-9a-f]{8}$/.test(s))
    .slice(-PLAYED_KEPT);

/** The batches played in, from a cookie header such as document.cookie. */
export function playedInCookies(header: string): string[] {
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === PLAYED_COOKIE) return playedFrom(part.slice(at + 1).trim());
  }
  return [];
}

/** What to give document.cookie to remember that a batch has been played in. */
export function playedCookie(played: string[], runId: string, secure: boolean): string {
  const next = [...played.filter((s) => s !== short(runId)), short(runId)].slice(-PLAYED_KEPT);
  return `${PLAYED_COOKIE}=${next.join(".")}; path=${PLAYED_PATH}; max-age=${PLAYED_FOR}; samesite=lax${secure ? "; secure" : ""}`;
}

/**
 * Whether a batch is played in as it's opened. One at rest with analysed ads
 * is, the first time it's opened in a visit. Opened in the clean view, which
 * is there to be recorded, it is every time. (Never where "reduce motion" is
 * asked for: only the browser knows that, and the stylesheet and the page's
 * conductor each see to it.)
 */
export const playsIn = (run: Pick<LabRun, "id" | "job">, analysed: number, o: { clean: boolean; played: string[] }) =>
  !run.job && analysed > 0 && (o.clean || !o.played.includes(short(run.id)));

/**
 * Whether the analysis can be played again: a batch at rest with analysed ads.
 * The button and the R key both use this. A job that's running is followed, not replayed.
 */
export const canReplay = (run: Pick<LabRun, "job"> | null | undefined, analysed: number) => Boolean(run && !run.job && analysed > 0);

/** What the counters read after the first k analysed ads of a batch, for every k from none to all. */
export type Tally = {
  ads: number;
  labels: Int32Array;
  creatives: Int32Array;
  long: Int32Array;
  /** The creatives with a place on the graph: the ones whose dates say how long they ran. */
  dated: Int32Array;
};

/**
 * Counted from the batch's analysed ads in their own order. A creative counts
 * as long-running from the moment its first ad is played, if it is one in the
 * batch as it stands: so every counter ends on the figure the page shows.
 */
export function tally(analysed: Pick<LabAd, "id" | "family" | "status" | "labels" | "active" | "startDate" | "endDate" | "collectedAt">[]): Tally {
  const n = analysed.length;
  const out: Tally = { ads: n, labels: new Int32Array(n + 1), creatives: new Int32Array(n + 1), long: new Int32Array(n + 1), dated: new Int32Array(n + 1) };
  const groups = families(analysed);
  const keyOf = (g: (typeof groups)[number]) => g.ad.family || g.ad.id;
  const old = new Set(groups.filter((g) => g.age !== null && g.age >= OLD_DAYS).map(keyOf));
  const dated = new Set(groups.filter((g) => g.age !== null).map(keyOf));
  const seen = new Set<string>();
  analysed.forEach((ad, i) => {
    const key = ad.family || ad.id;
    const fresh = !seen.has(key);
    seen.add(key);
    out.labels[i + 1] = out.labels[i] + DIMENSIONS.filter((d) => (ad.labels as Record<string, { value?: string } | undefined> | null)?.[d]?.value).length;
    out.creatives[i + 1] = out.creatives[i] + (fresh ? 1 : 0);
    out.long[i + 1] = out.long[i] + (fresh && old.has(key) ? 1 : 0);
    out.dated[i + 1] = out.dated[i] + (fresh && dated.has(key) ? 1 : 0);
  });
  return out;
}

export type Figures = { ads: number; labels: number; creatives: number; long: number; young: number; cost: number };

/**
 * The counters with `played` of the batch's analysed ads played. What it has
 * cost is spread evenly over them, and is the batch's own figure, to the last
 * digit, once they all are.
 */
export function figuresAt(t: Tally, played: number, cost: number): Figures {
  const k = Math.max(0, Math.min(t.ads, Math.floor(played + 1e-9)));
  return { ads: k, labels: t.labels[k], creatives: t.creatives[k], long: t.long[k], young: t.dated[k] - t.long[k], cost: k < t.ads ? (cost * k) / t.ads : cost };
}

/* ————————————————————————————— the map and the patterns, as the batch is played */

/**
 * When each creative comes onto the map: the place, among the batch's analysed
 * ads, of the first ad that uses it (it lands as that ad is played), and every
 * analysed ad that uses it (while a job is followed, it has landed once any of
 * them has been played).
 */
export type Arrivals = Map<string, { first: number; ads: string[] }>;
export function arrivals(analysed: Pick<LabAd, "id" | "family">[]): Arrivals {
  const out: Arrivals = new Map();
  analysed.forEach((ad, i) => {
    const key = ad.family || ad.id;
    const seen = out.get(key);
    if (seen) seen.ads.push(ad.id);
    else out.set(key, { first: i, ads: [ad.id] });
  });
  return out;
}

/** A pattern's row after the first k analysed ads, for every k: its ads, its creatives, and of its dated ads how many ran long. */
export type Share = { n: Int32Array; creatives: Int32Array; dated: Int32Array; old: Int32Array };
export type Shares = Map<string, Share>;

/**
 * The rows of the patterns list as the batch is played: each value of one
 * label, counted the way the list counts it (core.ts, summarize), ad by ad in
 * the batch's order. So a row's figures move as the reading goes, and end on
 * the figures the list shows.
 */
export function shares(analysed: Pick<LabAd, "family" | "labels" | "active" | "startDate" | "endDate" | "collectedAt">[], dimension: string): Shares {
  const n = analysed.length;
  const out: Shares = new Map();
  const seen = new Map<string, Set<string>>();
  analysed.forEach((ad, i) => {
    const key = (ad.labels as Record<string, { value?: string } | undefined> | null)?.[dimension]?.value || "unknown";
    let row = out.get(key);
    if (!row) out.set(key, (row = { n: new Int32Array(n + 1), creatives: new Int32Array(n + 1), dated: new Int32Array(n + 1), old: new Int32Array(n + 1) }));
    const ran = ranDays(ad);
    const families = seen.get(key) ?? seen.set(key, new Set()).get(key)!;
    const fresh = !families.has(ad.family);
    families.add(ad.family);
    // What this ad adds, held at its own place; summed along the batch below.
    row.n[i + 1] = 1;
    row.creatives[i + 1] = fresh ? 1 : 0;
    row.dated[i + 1] = ran === null ? 0 : 1;
    row.old[i + 1] = ran !== null && ran >= OLD_DAYS ? 1 : 0;
  });
  for (const row of out.values()) for (const counts of [row.n, row.creatives, row.dated, row.old]) for (let i = 1; i <= n; i++) counts[i] += counts[i - 1];
  return out;
}

/** One row with `played` of the batch's analysed ads played; null for a value none of them carries. */
export function shareAt(s: Shares, key: string, played: number): { n: number; creatives: number; dated: number; old: number; share: number | null } | null {
  const row = s.get(key);
  if (!row) return null;
  const k = Math.max(0, Math.min(row.n.length - 1, Math.floor(played + 1e-9)));
  return { n: row.n[k], creatives: row.creatives[k], dated: row.dated[k], old: row.old[k], share: row.dated[k] ? row.old[k] / row.dated[k] : null };
}

/* ————————————————————————————— the steps */

export type StepKey = "collect" | "analyse" | "patterns" | "briefs";
export type Step = { key: StepKey; name: string; done: boolean; active: boolean };

/**
 * The four things that happen to a batch, in order, and which are done. Each
 * is done when the batch itself says so: ads saved and no collection running;
 * no ad left to analyse; every ad read and a pattern ranked from them; briefs
 * saved and none being written. The patterns build as the ads are read, so
 * the two are under way together.
 */
export function pipeline(
  run: Pick<LabRun, "job" | "source" | "status">,
  counts: RunCounts,
  have: { patterns: number; briefs: number },
): Step[] {
  const collected = counts.total > 0 && run.job !== "collect";
  const analysed = collected && counts.complete > 0 && counts.pending + counts.processing === 0 && run.job !== "analyse";
  return [
    { key: "collect", name: run.source === "apify" ? "Collect" : "Upload", done: collected, active: run.job === "collect" },
    { key: "analyse", name: "Read and label", done: analysed, active: run.job === "analyse" },
    { key: "patterns", name: "Find patterns", done: analysed && have.patterns > 0, active: run.job === "analyse" && counts.complete > 0 },
    { key: "briefs", name: "Write briefs", done: have.briefs > 0 && run.job !== "briefs", active: run.job === "briefs" },
  ];
}

/** What a batch is doing, in a word, for the strip: its job while one runs, else where it stands. */
export function stateWord(run: Pick<LabRun, "job" | "status"> & Partial<Pick<LabRun, "apify_input">>, counts: RunCounts): string {
  if (run.job === "collect") return "COLLECTING";
  // An analysis that begins by getting fresh links (links.ts) says so until it has them.
  if (run.job === "analyse") return refreshOf(run.apify_input) ? "GETTING FRESH LINKS" : "ANALYSING";
  if (run.job === "briefs") return "WRITING BRIEFS";
  if (!counts.total) return "NO ADS YET";
  if (counts.pending + counts.processing > 0) return "WAITING";
  return counts.complete ? "ANALYSED" : "NOT ANALYSED";
}

/**
 * How far a batch has got, from none to all of it; null when that can't be
 * said. A collection can't say: how many ads a page has isn't known until
 * Apify has them all. While briefs are written it's how many of them are; at
 * any other time, analysing or at rest, it's how many of the batch's ads have
 * been read (or given up on). So a batch that's collected and still waiting
 * draws no line, and one read to the end a whole one.
 */
export function progressOf(run: Pick<LabRun, "job" | "brief_cursor">, counts: RunCounts, creatives: number): number | null {
  if (run.job === "collect") return null;
  // A brief is written for each of the batch's first six creatives.
  if (run.job === "briefs") return Math.min(1, run.brief_cursor / Math.max(1, Math.min(6, creatives)));
  return counts.total ? (counts.complete + counts.failed) / counts.total : 0;
}

/**
 * Where a job is in the batch: the ad it will finish next, by its place among
 * the batch's ads. An analysis is at the first ad not yet read (it reads them
 * in order); a collection is at the newest ad it has brought. Null when no job
 * is working through the ads, or it has none left.
 */
export function jobAt(job: string | null, ads: Pick<LabAd, "status">[]): number | null {
  if (job === "collect") return ads.length ? ads.length - 1 : null;
  if (job !== "analyse") return null;
  const next = ads.findIndex((ad) => ad.status === "pending" || ad.status === "processing");
  return next < 0 ? null : next;
}

/* ————————————————————————————— the clock */

type Line = { time: number; message: string };
const linesOf = (log: unknown): Line[] =>
  (Array.isArray(log) ? log : []).flatMap((entry) => {
    const e = entry as { time?: unknown; message?: unknown } | null;
    const time = typeof e?.time === "string" ? Date.parse(e.time) : NaN;
    return Number.isFinite(time) && typeof e?.message === "string" ? [{ time, message: e.message }] : [];
  });

/** The line a job writes in the batch's activity log as it starts. */
const STARTS: Record<string, RegExp> = { analyse: /^(Processing imported evidence|Getting fresh links from Meta)\./, briefs: /^Writing briefs\./ };

/**
 * A break in the work. A job reads an ad every few seconds; this long with
 * none finished, and it had stopped (or stalled, and was started again).
 */
export const BREAK_MS = 5 * 60 * 1000;

type Finished = Pick<LabAd, "status" | "updatedAt">;
/** When each of the batch's ads was finished (analysed, or given up on), oldest first: the time its row last changed. */
const finishedAt = (ads: Finished[]): number[] =>
  ads
    .flatMap((ad) => {
      const at = (ad.status === "complete" || ad.status === "failed") && ad.updatedAt ? Date.parse(ad.updatedAt) : NaN;
      return Number.isFinite(at) ? [at] : [];
    })
    .sort((a, b) => a - b);

/**
 * How long the batch's ads took to read, in seconds: the time from one ad
 * being finished to the next, added up, with the breaks left out. It's read
 * from the ads themselves, because the activity log keeps only its last
 * eighty lines and a long analysis outlives them. Null when the ads don't say.
 */
export function workSeconds(ads: Finished[]): number | null {
  const at = finishedAt(ads);
  let total = 0;
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] < BREAK_MS) total += at[i] - at[i - 1];
  return total > 0 ? total / 1000 : null;
}

/**
 * The stretch of work a job is in: when it began, and when the newest thing
 * in it happened (both times in milliseconds). It begins where the job's start
 * is written in the log, or, once that line has gone, at the first ad finished
 * since the last break. A collection is a batch's first job, so it began when
 * the batch did. Null when neither the log nor the ads say.
 *
 * The clock runs from `from` for as long as `newest` is less than a break ago:
 * a job that has stalled shows no clock until it is working again.
 */
export function stretch(run: Pick<LabRun, "job" | "log" | "created_at">, ads: Finished[]): { from: number; newest: number } | null {
  if (!run.job) return null;
  if (run.job === "collect") {
    const made = Date.parse(run.created_at);
    return Number.isFinite(made) ? { from: made, newest: made } : null;
  }
  const starts = STARTS[run.job];
  const started = starts ? linesOf(run.log).findLast((l) => starts.test(l.message))?.time : undefined;
  // Only an analysis finishes ads. What it finished before this start was another run of it.
  const times = run.job === "analyse" ? finishedAt(ads).filter((at) => started === undefined || at >= started) : [];
  const events = started === undefined ? times : [started, ...times];
  if (!events.length) return null;
  let from = events.length - 1;
  while (from > 0 && events[from] - events[from - 1] < BREAK_MS) from--;
  return { from: events[from], newest: events[events.length - 1] };
}

/** A length of time as the strip's clock writes it: "07.4s" under a minute, then "12:07", then "1:02:07". */
export function clockText(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 60) return `${s.toFixed(1).padStart(4, "0")}s`;
  const whole = Math.floor(s),
    two = (n: number) => String(n).padStart(2, "0");
  return whole < 3600 ? `${two(Math.floor(whole / 60))}:${two(whole % 60)}` : `${Math.floor(whole / 3600)}:${two(Math.floor((whole % 3600) / 60))}:${two(whole % 60)}`;
}

/* ————————————————————————————— what a job has done since the page last asked */

/**
 * The batch's ads with the changed ones put in: each takes its own place, and
 * an ad the page didn't have yet (one being collected) goes to the end, where
 * the next ads of a collection belong.
 */
export function mergeAds(ads: LabAd[], changed: LabAd[]): LabAd[] {
  if (!changed.length) return ads;
  const next = new Map(changed.map((ad) => [ad.id, ad]));
  const out = ads.map((ad) => next.get(ad.id) ?? ad);
  const had = new Set(ads.map((ad) => ad.id));
  for (const ad of changed) if (!had.has(ad.id)) out.push(ad);
  return out;
}

/** The newest change among those ads, as the database wrote it; `fallback` when none says. */
export function newestChange(ads: Pick<LabAd, "updatedAt">[], fallback: string): string {
  let best = fallback,
    at = Date.parse(fallback);
  for (const ad of ads) {
    const t = ad.updatedAt ? Date.parse(ad.updatedAt) : NaN;
    if (Number.isFinite(t) && !(t <= at)) {
      best = ad.updatedAt!;
      at = t;
    }
  }
  return best;
}

/* ————————————————————————————— how fast the analysis is played */

/** The speeds the page can be played at. 1 is the pace it has always had. */
export const SPEEDS = [0.5, 1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];
/** Where this browser remembers the one it was last set to. */
export const SPEED_KEY = "ad_researcher_speed";

/** A remembered speed, if it is one of the speeds on offer; 1 for anything else. */
export function speedFrom(raw: string | null | undefined): Speed {
  const n = Number(raw);
  return SPEEDS.find((speed) => speed === n) ?? 1;
}

/** How a speed is written on its button: 0.5×, 1×, 2×, 4×. */
export const speedLabel = (speed: Speed) => `${speed}×`;
