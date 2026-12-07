/**
 * Ad Researcher · choosing what to collect: the pages the Ad Library suggests
 * for a typed name, the Ad Library link each choice stands for, and what a
 * collection of that size costs.
 *
 * Nothing here calls anyone; the paid lookup itself is searchPages() in
 * ./providers.ts.
 */

/** A page the Ad Library suggests for a name. */
export type PageMatch = {
  /** Facebook's numeric page id. */
  id: string;
  name: string;
  category: string | null;
  likes: number | null;
  verified: boolean;
  /** The linked Instagram account, without the @. */
  instagram: string | null;
  imageUrl: string | null;
};

type Row = Record<string, unknown>;
const text = (v: unknown, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const count = (v: unknown) => {
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
const imageUrl = (v: unknown) => {
  const s = text(v, 1000);
  try {
    return s && new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
};

/**
 * The lookup's rows as pages, best match first as Meta ranked them. The
 * lookup Actors name their fields differently, so each field is read under
 * every name in use; rows that aren't a live page (keyword or location
 * suggestions, deleted pages, error rows) are dropped, and so are repeats.
 */
export function pageMatches(rows: unknown, limit = 8): PageMatch[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const out: PageMatch[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = raw as Row;
    if (typeof r.result_type === "string" && r.result_type !== "page") continue;
    if (r.page_is_deleted === true || r.pageIsDeleted === true || r.error) continue;
    const id = String(r.pageId ?? r.page_id ?? r.adlibrary_url ?? r.id ?? "").trim();
    const name = text(r.name ?? r.page_name ?? r.brand_name);
    if (!/^\d{5,25}$/.test(id) || !name || seen.has(id)) continue;
    seen.add(id);
    const verification = text(r.verification ?? r.verificationStatus, 40).toUpperCase();
    out.push({
      id,
      name,
      category: text(r.category, 80) || null,
      likes: count(r.likes),
      verified: verification.includes("VERIFIED") && !verification.includes("NOT"),
      instagram: text(r.instagramUsername ?? r.ig_username, 60).replace(/^@/, "") || null,
      imageUrl: imageUrl(r.image_uri ?? r.imageUri ?? r.avatar_url ?? r.avatarUrl ?? r.profilePicture),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Where a page's picture can be had, best first: the one the lookup returned,
 * then Facebook's own public picture for the page id (it needs no key, and
 * answers with the page's current picture).
 */
export function pagePictures(page: Pick<PageMatch, "id" | "imageUrl">): string[] {
  const own = /^\d{5,25}$/.test(page.id) ? `https://graph.facebook.com/${page.id}/picture?type=square&width=160` : null;
  return [page.imageUrl, own].filter((u): u is string => Boolean(u));
}

/* ————————————————————————————— the creator behind a batch */

/** Who a batch of ads belongs to, as far as the batch itself says. */
export type Creator = {
  /** The batch's name, without the date it was made on. */
  name: string;
  /** The Facebook page it was collected from, when it was collected by page. */
  pageId: string | null;
};

const DATED = /\s+·\s+\d{4}-\d{2}-\d{2}$/;

/**
 * A batch is saved as "Name · 2026-11-12", with the Ad Library links it was
 * collected from. Its creator is that name, and the first page among the links.
 */
export function creatorOf(batch: { name: string; apify_input?: unknown }): Creator {
  const name = batch.name.replace(DATED, "").trim() || "Untitled";
  const urls = (batch.apify_input as { urls?: unknown } | null | undefined)?.urls;
  for (const entry of Array.isArray(urls) ? urls : []) {
    const raw = typeof entry === "string" ? entry : (entry as { url?: unknown } | null)?.url;
    if (typeof raw !== "string") continue;
    try {
      const id = new URL(raw).searchParams.get("view_all_page_id");
      if (id && /^\d{5,25}$/.test(id)) return { name, pageId: id };
    } catch {
      // not a link: skip it
    }
  }
  return { name, pageId: null };
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The day a batch was made, as people write it: "12 Nov 2026". Always UTC, so it reads the same everywhere. */
export function batchDay(createdAt: string): string {
  const d = new Date(createdAt);
  return Number.isNaN(d.getTime()) ? "" : DAY.format(d);
}

/* ————————————————————————————— what a collection starts from */

/** One thing to collect: a page's ads, the ads that mention some words, or a pasted link. */
export type Source =
  | { kind: "page"; id: string; name: string }
  | { kind: "keyword"; text: string }
  | { kind: "link"; url: string };

/**
 * Which of a page's ads a collection asks Meta's Ad Library for, in the
 * library's own words for it: the ones running now, the ones that have
 * stopped, or both.
 */
export type Which = "active" | "inactive" | "all";
export const WHICH: readonly Which[] = ["active", "inactive", "all"];
/** As the page says it. */
export const WHICH_LABEL: Record<Which, string> = { active: "Running now", inactive: "Stopped", all: "Running and stopped" };

const library = (which: Which) => `https://www.facebook.com/ads/library/?active_status=${which}&ad_type=all&country=ALL&media_type=all`;

/**
 * The Ad Library link a source stands for: every country, and the ads asked
 * for (running ones, unless said otherwise). A pasted link is used as it is,
 * with whatever it asks for.
 */
export function sourceUrl(source: Source, which: Which = "active"): string {
  if (source.kind === "page") return `${library(which)}&search_type=page&view_all_page_id=${encodeURIComponent(source.id)}`;
  if (source.kind === "keyword") return `${library(which)}&q=${encodeURIComponent(source.text)}&search_type=keyword_unordered`;
  return source.url;
}

export function sourceLabel(source: Source): string {
  if (source.kind === "page") return source.name;
  if (source.kind === "keyword") return `Ads mentioning “${source.text}”`;
  try {
    const u = new URL(source.url);
    const q = u.searchParams.get("q");
    if (q) return `Ads mentioning “${q}”`;
    const page = u.searchParams.get("view_all_page_id");
    if (page) return `Page ${page}`;
    const path = u.pathname.replace(/^\/+|\/+$/g, "");
    return path && !path.startsWith("ads/library") ? `facebook.com/${path}` : "Ad Library link";
  } catch {
    return "Facebook link";
  }
}

/** Two sources that would collect the same thing. */
export const sameSource = (a: Source, b: Source) => sourceUrl(a) === sourceUrl(b);

/** A pasted Facebook page or Ad Library link, if that's what the text is. */
export function linkSource(input: string): Source | null {
  const raw = input.trim();
  if (!/^(https?:\/\/)?(www\.|m\.)?facebook\.com\//i.test(raw)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!["www.facebook.com", "facebook.com", "m.facebook.com"].includes(u.hostname.toLowerCase()) || u.username || u.password) return null;
    u.protocol = "https:";
    u.hostname = "www.facebook.com";
    return u.pathname.length > 1 ? { kind: "link", url: u.href } : null;
  } catch {
    return null;
  }
}

/* ————————————————————————————— when a collection comes back empty */

const numbered = (n: number) => n.toLocaleString("en-US");

/** The links a saved collection was started from. */
function inputLinks(input: unknown): string[] {
  const urls = (input as { urls?: unknown } | null | undefined)?.urls;
  return (Array.isArray(urls) ? urls : [])
    .map((entry) => (typeof entry === "string" ? entry : (entry as { url?: unknown } | null)?.url))
    .filter((url): url is string => typeof url === "string" && url.trim() !== "");
}

/** What one link asks the Ad Library for, in words: whose ads, which of them, and where. */
export function describeLink(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "a link that isn't a web address";
  }
  const path = u.pathname.replace(/^\/+|\/+$/g, "");
  // A page's own address: the Actor takes every ad Meta lists for that page.
  if (!path.startsWith("ads/library")) return "a page's own address: every ad Meta lists for it";

  const p = u.searchParams;
  const page = p.get("view_all_page_id");
  const words = p.get("q");
  const whose = page ? `page ${page}` : words ? `ads mentioning “${words}”` : "an Ad Library search";
  const status = p.get("active_status");
  const country = p.get("country");
  const type = p.get("ad_type");
  const media = p.get("media_type");
  const from = p.get("start_date[min]");
  const to = p.get("start_date[max]");
  const filters = [
    status === "active" ? "active ads only" : status === "inactive" ? "inactive ads only" : status === "all" ? "active and inactive ads" : "no active-status filter",
    !country ? "no country set" : country.toUpperCase() === "ALL" ? "every country" : `${country.toUpperCase()} only`,
    !type || type === "all" ? "all ad types" : `ad type ${type.replace(/_/g, " ")}`,
    media && media !== "all" ? `${media.replace(/_/g, " ")} only` : null,
    from || to ? `started ${[from ? `from ${from}` : null, to ? `to ${to}` : null].filter(Boolean).join(" ")}` : "no date filter",
  ].filter(Boolean);
  return `${whose}: ${filters.join(", ")}`;
}

/**
 * What a collection asked Apify for: how many ads, from which links, with
 * which filters, and the links themselves so they can be opened. Empty for a
 * run that was loaded by its ID, whose input was never ours.
 */
export function describeCollection(input: unknown): string {
  const links = inputLinks(input);
  if (!links.length) return "";
  const shape = (input ?? {}) as { count?: unknown; limitPerSource?: unknown };
  const each = Number(shape.limitPerSource);
  const total = Number(shape.count);
  const size =
    Number.isFinite(each) && each > 0
      ? `up to ${numbered(each)} ads${links.length > 1 ? " from each link" : ""}`
      : Number.isFinite(total) && total > 0
        ? `up to ${numbered(total)} ads`
        : "ads";
  // Each link is followed by a space, never a full stop, so it can be opened or copied whole.
  return `It asked for ${size} from ${links.map((link) => `${link} (${describeLink(link)})`).join("; ")}.`;
}

/**
 * The sentence a batch gets when its collection finished and there is nothing
 * to show. "No ads" on its own sends people to check their links when the
 * links were fine, so it says what was asked for, what Apify said about the
 * run, and how to tell an empty page from a collector that was blocked.
 */
export function emptyCollection(run: {
  /** How Apify's run ended: SUCCEEDED, FAILED, ABORTED, TIMED-OUT. */
  status: string | null;
  runId: string | null;
  input: unknown;
  /** How many rows the run's dataset held. */
  rows: number;
  /** What the Actor wrote into the dataset in place of ads. */
  problems: string[];
  /** The Actor's last word on the run. */
  said: string | null;
}): string {
  const succeeded = run.status === "SUCCEEDED";
  const head = !succeeded
    ? `Apify's run ended ${run.status ?? "without a status"} before it returned any ads.`
    : run.rows > 0
      ? `Apify's run succeeded, but ${run.rows === 1 ? "the one row it returned wasn't an ad" : `none of the ${numbered(run.rows)} rows it returned were ads`}.`
      : "Apify's run succeeded but returned no ads.";
  const told = run.problems.length
    ? ` Apify reported: ${run.problems.slice(0, 3).join("; ")}.`
    : run.said
      ? ` Apify's note on the run: “${run.said}”.`
      : "";
  const asked = describeCollection(run.input);
  const links = inputLinks(run.input).length;
  const check = links
    ? ` Open ${links === 1 ? "that link" : "the links"} in a browser. If Meta shows ads there, the collector was blocked or is having an outage: collect again in an hour. If Meta shows none, pick another page or change the country and filters.`
    : " Check the run's input and log in Apify Console.";
  const where = run.runId ? ` The run is ${run.runId} in Apify Console → Runs.` : "";
  return `${head}${told}${asked ? ` ${asked}` : ""}${check}${where}`;
}

/** The one line a batch used to get when its collection came back with nothing. */
const OLD_EMPTY = /^Apify finished \(([A-Z-]+)\) with no ads\. Check the URLs, country and filters/;

/**
 * Why a batch's collection stopped, as the page shows it. The reason is saved
 * with the batch when it stops, so a batch from before the fuller explanation
 * still holds the old line. It gets the explanation here, from what the batch
 * itself kept: what it asked for, how the run ended, and the run's ID.
 */
export function collectionReason(run: { error: string | null; apify_status: string | null; apify_run_id: string | null; apify_input?: unknown }): string | null {
  if (!run.error) return null;
  const old = OLD_EMPTY.exec(run.error);
  if (!old) return run.error;
  return emptyCollection({ status: run.apify_status ?? old[1], runId: run.apify_run_id, input: run.apify_input, rows: 0, problems: [], said: null });
}

/** What the Actor writes in place of ads when a link has none behind it. */
const NONE_FOUND = /ADS_NOT_FOUND|ads? not found|no ads found/i;
/** What a saved explanation says Apify reported, as emptyCollection() wrote it. */
const REPORTED =
  /^Apify's run succeeded, but (?:the one row it returned wasn't an ad|none of the [\d,]+ rows it returned were ads)\. Apify reported: (.+?)\.(?: It asked for | Open | Check the run| The run is |$)/;

/** How many of the Actor's reports a saved explanation holds: emptyCollection() keeps the first three. */
const REPORTS_KEPT = 3;

/**
 * What an Ad Library link may carry and still ask for every running ad: whose
 * ads, and settings at their widest. A country, an ad type, a kind of media, a
 * platform or dates all narrow it, and then "none" only means none like that.
 */
const UNFILTERED: Record<string, (value: string) => boolean> = {
  active_status: (v) => v === "active",
  country: (v) => v.toUpperCase() === "ALL",
  ad_type: (v) => v === "all",
  media_type: (v) => v === "all",
  is_targeted_country: (v) => v === "false",
  view_all_page_id: (v) => v !== "",
  q: (v) => v !== "",
  // How the words are matched and how the results are ordered: neither leaves an ad out of a page's own list.
  search_type: () => true,
  "sort_data[direction]": () => true,
  "sort_data[mode]": () => true,
  source: () => true,
};

/** One thing a collection looked for, with the two views of it in Meta's Ad Library. */
export type QuietSource = {
  /** "Page 1234567890123", or the words that were searched for. */
  whose: string;
  /** A page's ads, not a search for words. */
  page: boolean;
  /** The link the collection used: what's running now. */
  running: string;
  /** The same search with stopped ads too: everything Meta's library holds. */
  everything: string;
};

/**
 * A collection that came back empty because nothing is running. The run
 * succeeded, every link asked for every running ad in every country, and all
 * the Actor wrote in place of ads was "ADS_NOT_FOUND". That is an answer, not
 * a failure: Meta's library can hold thousands of ads a page has stopped, and
 * only what's running is collected. It's read from what the batch saved, so a
 * batch from before this reads the same. Null for every other way a collection
 * can end with no ads, which stay errors: another problem reported, a link
 * that was narrowed to a country or a kind of ad, one that asked for stopped
 * ads too, or a run that was loaded by its ID.
 */
export function nothingRunning(run: {
  status: string;
  error: string | null;
  apify_status: string | null;
  apify_run_id: string | null;
  apify_input?: unknown;
}): { sources: QuietSource[]; runId: string | null } | null {
  if (run.status !== "collection_error" || run.apify_status !== "SUCCEEDED" || !run.error) return null;
  const reported = REPORTED.exec(run.error)?.[1].split("; ");
  // A full list may have left a report out, and that one could be anything.
  if (!reported || reported.length >= REPORTS_KEPT || !reported.every((problem) => NONE_FOUND.test(problem))) return null;
  const sources: QuietSource[] = [];
  for (const link of inputLinks(run.apify_input)) {
    let u: URL;
    try {
      u = new URL(link);
    } catch {
      return null;
    }
    // A page's own address says nothing of which ads were asked for.
    if (!u.pathname.replace(/^\/+|\/+$/g, "").startsWith("ads/library")) return null;
    const p = u.searchParams;
    for (const [name, value] of p) if (!UNFILTERED[name]?.(value)) return null;
    // Running ads only, in every country: said in the link, not left to a default.
    if (!p.has("active_status") || !p.has("country")) return null;
    const page = p.get("view_all_page_id");
    const words = p.get("q");
    // One or the other: words searched inside one page's ads are narrower than either.
    if (Boolean(page) === Boolean(words)) return null;
    // The same link with that one setting changed, and not a character else: written out again, its spaces and
    // brackets would come back spelt differently.
    const everything = link.replace(/([?&])active_status=active(?=&|#|$)/, "$1active_status=all");
    if (everything === link) return null;
    sources.push({
      whose: page ? `Page ${page}` : `Ads mentioning “${words}”`,
      page: Boolean(page),
      running: link,
      everything,
    });
  }
  return sources.length ? { sources, runId: run.apify_run_id } : null;
}

/**
 * Which ads a saved collection asked for, when every one of its links says the
 * same: running, stopped or both. Null when they differ, when a link doesn't
 * say (a page's own address), or for a run loaded by its ID.
 */
export function whichAds(input: unknown): Which | null {
  const asked = new Set(
    inputLinks(input).map((link) => {
      try {
        return new URL(link).searchParams.get("active_status");
      } catch {
        return null;
      }
    }),
  );
  const [only] = asked;
  return asked.size === 1 && (WHICH as readonly (string | null)[]).includes(only) ? (only as Which) : null;
}

/* ————————————————————————————— collecting a failed batch again */

/**
 * The request a saved collection made, to make it again: its links, and how
 * many ads from each. Nothing for a run that was loaded by its ID, which has
 * no links of ours.
 */
export function againRequest(input: unknown): { urls: string[]; perSource: number } | null {
  const urls = inputLinks(input);
  if (!urls.length || urls.length > 10) return null;
  const shape = (input ?? {}) as { count?: unknown; limitPerSource?: unknown };
  const sizes: readonly number[] = AD_COUNTS;
  const each = Number(shape.limitPerSource);
  if (sizes.includes(each)) return { urls, perSource: each };
  // Saved in an older shape: the nearest size on offer that doesn't ask for more than it did.
  const share = Number(shape.count) / urls.length;
  return { urls, perSource: [...sizes].reverse().find((n) => n <= share) ?? sizes[0] };
}

/** How a collection that left nothing to load reads: it finished and was read to its end, or it has no dataset at all. */
const NOTHING_TO_LOAD = /^(Apify's run (succeeded|ended)\b|Apify finished \([A-Z-]+\) with no ads\.|Apify returned no dataset\.)/;

/**
 * Whether a batch whose collection failed can simply be collected again.
 *
 * Only when the attempt left nothing behind in Apify to load: it never
 * started, or it finished and its results were read to the end with no ads in
 * them. A run that may still be going, or whose results weren't read, is
 * loaded by its run ID instead, so nothing is paid for twice.
 */
export function canCollectAgain(run: { status: string; source: string; error: string | null; apify_run_id: string | null; apify_input?: unknown }): boolean {
  if (run.status !== "collection_error" || run.source !== "apify" || !againRequest(run.apify_input)) return false;
  const error = run.error ?? "";
  // Nothing was launched, unless the launch's answer was lost or it was stopped mid-launch: a run may be out there.
  if (!run.apify_run_id) return !/may have started|may still be collecting/i.test(error);
  return NOTHING_TO_LOAD.test(error);
}

/* ————————————————————————————— when */

const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(kind: "time" | "seconds" | "day" | "date", zone?: string): Intl.DateTimeFormat {
  const key = `${kind}|${zone ?? ""}`;
  let made = clocks.get(key);
  if (!made) {
    const time = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
    made = new Intl.DateTimeFormat("en-GB", {
      ...(kind === "time" ? time : kind === "seconds" ? { ...time, second: "2-digit" } : kind === "day" ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" }),
      timeZone: zone,
    });
    clocks.set(key, made);
  }
  return made;
}

/**
 * When a batch was made, where it's being read: "13 Nov 2026 at 13:26". `zone`
 * is an IANA time zone; left out, it's the reader's own.
 */
export function batchMoment(createdAt: string, zone?: string): string {
  const d = new Date(createdAt);
  return Number.isNaN(d.getTime()) ? "" : `${clock("date", zone).format(d)} at ${clock("time", zone).format(d)}`;
}

/**
 * The time on a line of a batch's activity log, where it's being read:
 * "13:26:34", with the day in front ("12 Nov 13:26:34") when that isn't today.
 * The log itself is kept in UTC.
 */
export function logTime(time: string | null | undefined, zone?: string, now: Date = new Date()): string {
  const d = new Date(time ?? "");
  if (Number.isNaN(d.getTime())) return "";
  const day = clock("day", zone).format(d);
  const at = clock("seconds", zone).format(d);
  return clock("date", zone).format(d) === clock("date", zone).format(now) ? at : `${day} ${at}`;
}

/* ————————————————————————————— what it costs */

/** Apify's price for one collected ad (from $0.75 per 1,000). */
export const AD_PRICE_USD = 0.00075;
/** The sizes on offer, per page. */
export const AD_COUNTS = [50, 100, 250, 500, 1000, 2500, 5000] as const;
/** A batch holds at most this many ads. */
export const MAX_ADS = 10_000;

/**
 * What collecting `perSource` ads from each of `sources` should cost on Apify,
 * and the cap the collection stops at: twice the estimate, never under 25
 * cents nor over $20, so a price change can't run away.
 */
export function collectionCost(perSource: number, sources: number) {
  const ads = Math.min(MAX_ADS, Math.max(1, Math.floor(perSource)) * Math.max(1, Math.floor(sources)));
  const estimate = ads * AD_PRICE_USD;
  const cap = Math.min(20, Math.max(0.25, Math.ceil(estimate * 2 * 100) / 100));
  return { ads, estimate, cap };
}

/** Dollars as people write them: $0.04, $1.50, $12. */
export const dollars = (n: number) => (n >= 10 && Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

/** What a batch has cost so far: nothing, less than a cent, or dollars and cents. */
export const spent = (n: number) => (!(n > 0) ? "$0" : n < 0.005 ? "under 1¢" : dollars(Math.round(n * 100) / 100));
