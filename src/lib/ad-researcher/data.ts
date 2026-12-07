/**
 * Ad Researcher · turning imported or collected rows into ads.
 *
 * It reads Apify's Facebook Ads Library Scraper output and the import format
 * alike, and it never invents a metric the source didn't give.
 */
import { createHash, randomUUID } from "node:crypto";

export type AdKind = "video" | "image" | "text";
export type AdSource = "import" | "apify" | "upload";

export type NormalizedAd = {
  id: string;
  brand: string;
  text: string;
  headline: string;
  transcript: string;
  ocr: string;
  visualNotes: string;
  startDate: string | null;
  /** The last day it ran, for an ad that has stopped. Null while it runs, or when the source gave none. */
  endDate: string | null;
  collectedAt: string;
  active: boolean | null;
  url: string | null;
  imageUrl: string | null;
  mediaUrl: string | null;
  kind: AdKind;
  collationId: string | null;
  family: string;
  source: AdSource;
};

type Row = Record<string, unknown>;

const str = (v: unknown, n = 20000) => (typeof v === "string" ? v.slice(0, n) : "");

const date = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const x =
    typeof v === "number"
      ? new Date(v < 1e12 ? v * 1000 : v)
      : typeof v === "string" || v instanceof Date
        ? new Date(v)
        : new Date(NaN);
  return Number.isFinite(+x) ? x.toISOString() : null;
};

export function webURL(v: unknown): string | null {
  try {
    const u = new URL(String(v));
    return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

export const hash = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");

const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const first = (v: unknown): Row => (Array.isArray(v) ? obj(v[0]) : {});

export function normalize(
  input: unknown,
  { source = "import", now = new Date().toISOString() }: { source?: AdSource; now?: string } = {},
): NormalizedAd {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Each ad must be an object");
  const row = input as Row;
  const snap = obj(row.snapshot);
  const card = first(snap.cards);
  const video = first(snap.videos);
  const image0 = first(snap.images);
  const media =
    row.mediaUrl ||
    row.imageUrl ||
    video.video_sd_url ||
    video.video_hd_url ||
    card.video_sd_url ||
    card.video_hd_url ||
    image0.original_image_url ||
    card.original_image_url;
  const body = snap.body;
  let text = str(
    row.text || row.adText || (typeof body === "object" && body ? obj(body).text : body) || row.body || "",
  );
  // Meta dynamic creatives can put a template in the shared body and actual copy in the card.
  if ((!text.trim() || /\{\{[^}]+\}\}/.test(text)) && typeof card.body === "string") text = str(card.body);
  const id = str(String(row.id || row.ad_archive_id || row.adArchiveID || randomUUID()), 120);
  const image =
    row.imageUrl ||
    video.video_preview_image_url ||
    image0.original_image_url ||
    card.original_image_url ||
    card.video_preview_image_url;
  const active = row.active ?? row.is_active ?? row.isActive;
  const snapVideos = Array.isArray(snap.videos) ? snap.videos : [];
  const kind =
    row.kind ||
    (snapVideos.length || card.video_hd_url || card.video_sd_url ? "video" : media ? "image" : "text");
  const headlineRaw = str(row.headline) || str(snap.title);
  return {
    id,
    brand: str(row.brand || row.page_name || row.pageName || "Imported creative", 150),
    text,
    headline: str(/\{\{[^}]+\}\}/.test(headlineRaw) ? card.title : row.headline || snap.title || card.title, 500),
    transcript: str(row.transcript),
    ocr: str(row.ocr),
    visualNotes: str(row.visualNotes),
    startDate: date(row.startDate ?? row.start_date ?? row.startDateFormatted),
    // Meta gives a running ad an end date too: the last day it was seen. Only a stopped ad's is the day it stopped.
    endDate: active === false ? date(row.endDate ?? row.end_date ?? row.endDateFormatted ?? row.end_date_formatted) : null,
    collectedAt: date(row.collectedAt) || now,
    active: typeof active === "boolean" ? active : null,
    url:
      source === "apify" && /^\d+$/.test(id)
        ? `https://www.facebook.com/ads/library/?id=${id}`
        : webURL(row.adUrl || row.url),
    imageUrl: webURL(image),
    mediaUrl: webURL(media),
    kind: kind === "video" || kind === "image" || kind === "text" ? kind : "text",
    collationId: str(row.collationId || row.collation_id, 120) || null,
    family: hash(
      JSON.stringify([text.trim().toLowerCase(), media || image || row.transcript || row.ocr || (text ? "" : id)]),
    ).slice(0, 16),
    source,
  };
}

export function normalizeMany(rows: unknown, opts?: { source?: AdSource; now?: string }): NormalizedAd[] {
  if (!Array.isArray(rows) || !rows.length || rows.length > 10000)
    throw new Error("Import between 1 and 10,000 ad objects");
  const seen = new Set<string>();
  return rows
    .map((r) => normalize(r, opts))
    .filter((a) => {
      if (seen.has(a.id)) return false;
      seen.add(a.id);
      return true;
    });
}

/**
 * A dataset row that is the Actor reporting a problem, not an ad. It writes
 * those into the same dataset as the ads ("ADS_NOT_FOUND" for a link with
 * nothing behind it), and saved as they come they would sit on the wall as a
 * creative with no picture and no name.
 */
function apifyProblem(row: unknown): string | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return "a row that isn't an ad";
  const r = row as Row;
  if (r.ad_archive_id || r.adArchiveID || r.snapshot) return null;
  const said = [r.error, r.errorCode, r.errorMessage, r.errorDescription, r.message]
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .map((v) => v.replace(/\s+/g, " ").trim());
  return said.length ? [...new Set(said)].join(": ").slice(0, 200) : null;
}

/** One page of a collection's dataset: the ads in it, and what the Actor wrote in place of ads. */
export function apifyAds(rows: unknown[], now: string): { ads: NormalizedAd[]; problems: string[] } {
  const ads: unknown[] = [];
  const problems = new Set<string>();
  for (const row of rows) {
    const problem = apifyProblem(row);
    if (problem) problems.add(problem);
    else ads.push(row);
  }
  return { ads: ads.length ? normalizeMany(ads, { source: "apify", now }) : [], problems: [...problems] };
}

export type ApifyInput = { urls: { url: string }[]; count: number; limitPerSource?: number; scrapeAdDetails: false };

/**
 * The Actor's input: 1–10 public facebook.com library or page links, 1–10,000
 * ads in all. With `perSource`, no single link may take more than that many,
 * so several brands share a collection evenly.
 */
export function apifyInput(urls: unknown, count: number, perSource?: number): ApifyInput {
  if (!Array.isArray(urls) || !urls.length || urls.length > 10)
    throw new Error("Use 1 to 10 Facebook library or page URLs");
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(String(raw));
    } catch {
      throw new Error("Use public https://www.facebook.com/ library or page URLs");
    }
    if (
      u.protocol !== "https:" ||
      !["www.facebook.com", "facebook.com"].includes(u.hostname) ||
      u.username ||
      u.password
    )
      throw new Error("Use public https://www.facebook.com/ library or page URLs");
  }
  if (!Number.isInteger(count) || count < 1 || count > 10000)
    throw new Error("Ad limit must be 1 to 10,000");
  if (perSource !== undefined && (!Number.isInteger(perSource) || perSource < 1 || perSource > count))
    throw new Error("Ads per page must be between 1 and the ad limit");
  return {
    urls: urls.map((url) => ({ url: String(url) })),
    count,
    ...(perSource !== undefined ? { limitPerSource: perSource } : {}),
    scrapeAdDetails: false,
  };
}
