/**
 * Ad Researcher · how long Meta's links to a creative last.
 *
 * The Ad Library hands out its pictures and videos through signed links that
 * stop working: about four and a half days after the ads are collected (a
 * rare one sooner). After that Meta's CDN answers 403 and the creative can't
 * be fetched, so an ad that hasn't been analysed by then can't be.
 *
 * A link says when it runs out in its own address (`oe`, a time written in
 * hex), so an ad whose link has gone is known without asking Meta for it.
 *
 * Pure functions: the worker, the actions and the page all read from here.
 */

/** How long Meta's links have lasted, in words, for the page and an ad's note. */
export const LINK_LIFE = "about four days";

const EARLIEST = Date.UTC(2015, 0, 1);
const LATEST = Date.UTC(2100, 0, 1);

/** When a Meta CDN link stops working, in milliseconds; null for a link that doesn't say (or isn't one). */
export function linkExpiry(url: string | null | undefined): number | null {
  if (!url) return null;
  let stamp: string | null;
  try {
    stamp = new URL(url).searchParams.get("oe");
  } catch {
    return null;
  }
  if (!stamp || !/^[0-9a-f]{8}$/i.test(stamp)) return null;
  const at = Number.parseInt(stamp, 16) * 1000;
  return at > EARLIEST && at < LATEST ? at : null;
}

/** Whether a link has run out by `now`. A link that doesn't say when is taken to be good: only asking for it tells. */
export function linkGone(url: string | null | undefined, now: number): boolean {
  const at = linkExpiry(url);
  return at !== null && at <= now;
}

/** How an ad's note begins when its creative could no longer be fetched. The page tells such ads by it. */
export const EXPIRED = "Meta's link to this creative has expired";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The note an ad gets when it couldn't be analysed because its creative's link had run out: when it did, if the
 * link says, or what Meta's CDN answered. What to do about it is the batch's to say, not each ad's.
 */
export function expiredNote(o: { at?: number | null; status?: number | null } = {}): string {
  const why = o.at ? `it ran out on ${DAY.format(o.at)}` : o.status ? `Meta's CDN answered ${o.status}` : "Meta's CDN no longer serves it";
  return `${EXPIRED}: ${why}, before this ad was analysed. Meta's links last ${LINK_LIFE} from when a batch is collected.`;
}

/** What Meta's CDN answers for a link that has run out, or a file it has taken down. */
export const GONE_STATUSES: readonly number[] = [403, 404, 410];

type Waiting = { status: string; linkExpires?: string | null; error?: string | null };

/**
 * A batch's ads that can't be analysed as they stand, because Meta's links to their creatives have run out: the
 * ones not analysed whose link has expired by `now`, and the ones that failed with that said of them.
 */
export function expiredAds<T extends Waiting>(ads: T[], now: number): T[] {
  return ads.filter((ad) => {
    if (ad.status !== "pending" && ad.status !== "failed") return false;
    const at = ad.linkExpires ? Date.parse(ad.linkExpires) : NaN;
    if (Number.isFinite(at)) return at <= now;
    return ad.status === "failed" && Boolean(ad.error?.startsWith(EXPIRED));
  });
}

/** The first and last moments those links ran out (or will), in milliseconds; null when none of the ads says. */
export function expirySpan(ads: Pick<Waiting, "linkExpires">[]): { first: number; last: number } | null {
  let first = Infinity,
    last = -Infinity;
  for (const ad of ads) {
    const at = ad.linkExpires ? Date.parse(ad.linkExpires) : NaN;
    if (!Number.isFinite(at)) continue;
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  return Number.isFinite(first) ? { first, last } : null;
}

/* ————————————————————————————— fresh links */

/**
 * A batch's ads can be given fresh links: Meta is asked for the same ads again (the batch's own request, through
 * Apify, at the price of a collection), and each ad still waiting takes the link it comes back with. The batch
 * stays the batch: no ad is added or taken away, and nothing but the two links of a waiting ad is changed.
 *
 * While that is under way it is kept beside the request itself, in the batch's `apify_input.refresh`, and how the
 * last one ended in `apify_input.refreshed`. Neither is sent to Apify (collectionInput).
 */
export type Refresh = {
  /** When it was asked for. */
  at: string;
  /** Set before the paid launch and cleared once Apify answers: an uncertain start is never made again unseen. */
  launching?: boolean;
  /** Apify's run. */
  runId?: string;
  /** Since when that run has been waited for. */
  since?: string;
  datasetId?: string;
  /** How many of the run's rows have been read. */
  read?: number;
  /** How many of the batch's ads have been given a fresh link. */
  found?: number;
};
export type Refreshed = { at: string; found: number };

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, pattern: RegExp) => (typeof v === "string" && pattern.test(v) ? v : undefined);
const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const APIFY_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** The request for fresh links a batch has under way, from what it keeps; null when it has none. */
export function refreshOf(input: unknown): Refresh | null {
  const kept = record(record(input)?.refresh);
  const at = text(kept?.at, STAMP);
  if (!kept || !at) return null;
  return {
    at,
    ...(kept.launching === true ? { launching: true } : {}),
    ...(text(kept.runId, APIFY_ID) ? { runId: kept.runId as string } : {}),
    ...(text(kept.since, STAMP) ? { since: kept.since as string } : {}),
    ...(text(kept.datasetId, APIFY_ID) ? { datasetId: kept.datasetId as string } : {}),
    ...(whole(kept.read) !== undefined ? { read: kept.read as number } : {}),
    ...(whole(kept.found) !== undefined ? { found: kept.found as number } : {}),
  };
}

/** How a batch's last request for fresh links ended; null when it never made one. */
export function refreshedOf(input: unknown): Refreshed | null {
  const kept = record(record(input)?.refreshed);
  const at = text(kept?.at, STAMP);
  const found = whole(kept?.found);
  return kept && at && found !== undefined ? { at, found } : null;
}

/** What Apify is asked: the batch's own request, without what's kept beside it. */
export function collectionInput(input: unknown): Record<string, unknown> {
  const { refresh: _refresh, refreshed: _refreshed, ...request } = record(input) ?? {};
  void _refresh;
  void _refreshed;
  return request;
}

/** A batch's kept request with its fresh-links note changed: under way (`refresh`), over (`refreshed`), or neither. */
export function withRefresh(input: unknown, change: { refresh?: Refresh | null; refreshed?: Refreshed }): Record<string, unknown> {
  const kept = record(input) ?? {};
  const out: Record<string, unknown> = { ...collectionInput(kept) };
  const refresh = change.refresh === undefined ? kept.refresh : change.refresh;
  const refreshed = change.refreshed ?? kept.refreshed;
  if (refresh) out.refresh = refresh;
  if (refreshed) out.refreshed = refreshed;
  return out;
}
