/**
 * Ad Researcher · the ad as the dashboard reads it, and the arithmetic behind
 * the pattern table.
 *
 * An ad's days are how long it ran: from its first day to when it was
 * collected if it was running then, to its last day if it had stopped. The
 * 60+ day share counts the ads that can be said of: running or stopped, with
 * the dates to tell.
 */
import type { Labels } from "./schema";

export { title } from "./schema";

export type LabAdStatus = "pending" | "processing" | "complete" | "failed";

/** One ad on the dashboard, as it was saved. */
export type LabAd = {
  /** Unique on the page: the row's id. */
  id: string;
  /** The ad's own id: Meta's ad archive id, or the one an import gave it. */
  adKey?: string;
  brand: string;
  text: string;
  headline?: string;
  transcript?: string;
  ocr?: string;
  visualNotes?: string;
  startDate: string | null;
  /** The last day it ran, when it has stopped and its source said when. */
  endDate?: string | null;
  collectedAt: string | null;
  /** When the row last changed, as the database wrote it: how the page asks a running job for what's new. */
  updatedAt?: string | null;
  active: boolean | null;
  url: string | null;
  /** What to show as its thumbnail: a prepared frame, or the source's image. */
  imageUrl?: string | null;
  kind: "video" | "image" | "text";
  family: string;
  source: string;
  status: LabAdStatus;
  error?: string | null;
  /**
   * When Meta's link to the creative stops working, for an ad whose creative hasn't been fetched yet (links.ts).
   * Null once it's prepared or analysed, for an upload, and for a link that doesn't say.
   */
  linkExpires?: string | null;
  labels: Labels | null;
  /** The JPEG frames Jev saw, newest links. */
  frames?: { url: string; time: number | null }[];
  warning?: string | null;
  model?: string | null;
  analysisVersion?: string | null;
  analysisCost?: number | null;
  costBasis?: string | null;
  inputTokens?: number | null;
  cached?: boolean | null;
  visualSamples?: number | null;
};

export const median = (v: (number | null | undefined)[]) => {
  const a = v.filter((x): x is number => Number.isFinite(x)).sort((a, b) => a - b);
  return a.length ? (a[Math.floor((a.length - 1) / 2)] + a[Math.ceil((a.length - 1) / 2)]) / 2 : null;
};

type Dated = Pick<LabAd, "startDate" | "collectedAt"> & Partial<Pick<LabAd, "active" | "endDate">>;

/**
 * How many days an ad ran. One that was running when it was collected: from
 * its first day until then. One that had stopped: from its first day to its
 * last, and unknown when its source gave no last day, since it didn't run
 * until it was collected.
 */
export function ageDays(ad: Dated): number | null {
  const until = ad.active === false ? ad.endDate : ad.collectedAt;
  if (!ad.startDate || !until) return null;
  const n = (Date.parse(until) - Date.parse(ad.startDate)) / 864e5;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * The days an ad ran, when it counts in the figures: it's known to be running
 * or to have stopped, and its dates say for how long. An ad of unknown status
 * (an import that doesn't say) is shown its days and left out of the shares.
 */
export const ranDays = (ad: Dated): number | null => (ad.active === true || ad.active === false ? ageDays(ad) : null);

/**
 * How a set of ads is spoken of. "running" while every ad that counts was live
 * when collected, as a collection of running ads is. "ran" once any that
 * counts has stopped: then "still running" would be untrue of some of them.
 */
export type Tense = "running" | "ran";
export const tenseOf = (ads: Dated[]): Tense => (ads.some((a) => a.active === false && ageDays(a) !== null) ? "ran" : "running");

export type PatternRow = {
  key: string;
  n: number;
  families: number;
  brands: number;
  medianAge: number | null;
  /** The ads whose days count: running or stopped, with the dates to tell. */
  dated: number;
  /** How many of those were still running when collected. */
  live: number;
  old: number;
  share: number | null;
};

type Summable = Pick<LabAd, "status" | "labels" | "active" | "startDate" | "endDate" | "collectedAt" | "family" | "brand">;

/** Each value of one dimension, ranked by the share of its dated ads that ran 60+ days. */
export function summarize(ads: Summable[], dimension: string = "format"): PatternRow[] {
  const map = new Map<string, Summable[]>();
  for (const a of ads) {
    if (a.status !== "complete") continue;
    const k = (a.labels as Record<string, { value?: string } | undefined> | null)?.[dimension]?.value || "unknown";
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(a);
  }
  return [...map]
    .map(([key, rows]) => {
      const dated = rows.filter((a) => ranDays(a) !== null);
      const old = dated.filter((a) => ranDays(a)! >= 60).length;
      return {
        key,
        n: rows.length,
        families: new Set(rows.map((a) => a.family)).size,
        brands: new Set(rows.map((a) => a.brand)).size,
        medianAge: median(dated.map(ranDays)),
        dated: dated.length,
        live: dated.filter((a) => a.active === true).length,
        old,
        share: dated.length ? old / dated.length : null,
      };
    })
    .sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || b.n - a.n);
}

export type FamilyGroup<T> = {
  /** The ad that stands for the creative: its middle dated ad, or its first ad when none is dated. */
  ad: T;
  /** How many ads use the creative. */
  n: number;
  /** How long that middle ad ran, in days; null when none of its ads has the dates to tell. */
  age: number | null;
};

/**
 * Ads that are the same creative (exact copy/media fingerprint). A creative's
 * age is its middle dated ad's: half of its dated ads, running or stopped, ran
 * longer. Taking a real ad's days, not an average of two, means the number
 * shown for the creative is the number shown on the ad it opens.
 */
export function families<T extends Pick<LabAd, "status" | "family" | "id" | "active" | "startDate" | "endDate" | "collectedAt">>(
  ads: T[],
): FamilyGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const a of ads) {
    if (a.status !== "complete") continue;
    const key = a.family || a.id;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(a);
  }
  return [...map.values()].map((rows) => {
    const dated = rows
      .map((ad) => ({ ad, age: ranDays(ad) }))
      .filter((r): r is { ad: T; age: number } => r.age !== null)
      .sort((a, b) => a.age - b.age);
    const middle = dated[Math.floor((dated.length - 1) / 2)];
    return { ad: middle?.ad ?? rows[0], n: rows.length, age: middle?.age ?? null };
  });
}
