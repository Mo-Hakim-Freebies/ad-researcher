/**
 * Ad Researcher · Variations: the motion studies and the replay, for one batch.
 *
 * Five ways to play a batch, picked on /admin/ad-researcher/variations:
 * four motion studies drawn on one canvas (Reference / Light, Control room,
 * Creative stream, Under the lens: variations-paint.ts) and the replay of the
 * run, where the wall, the counters and the map share one clock
 * (replay-run.tsx, on replay.ts).
 *
 * This file puts a batch's saved research in the studies' terms: which ad
 * each picture is and what was saved about it, where each creative sits on the
 * map, the patterns and their shares, and what is written out at the end.
 * Everything here is the batch's: saved with it, or counted from what was, by
 * the same functions its page uses (families, summarize, researchFindings).
 * Nothing is invented to fill a gap: an ad with no dates has no place on a
 * map, and a batch with no briefs has its patterns worth testing written out,
 * as what they are. Only the pace is the player's. Nothing here calls a paid
 * provider.
 */
import { ageDays, families, ranDays, summarize, tenseOf, title, type LabAd } from "./core";
import { patternExamples, researchFindings } from "./findings";
import { OLD_DAYS } from "./graph";
import { DIMENSIONS } from "./schema";
import type { LabBrief } from "./store";

/** The four motion studies, drawn on the canvas. */
export type Variant = "reference" | "control" | "flow" | "scanner";
/** What can be picked: a study, or the replay of the run. */
export type Setup = Variant | "replay";

/** The picker's cards, in the studies' own order, with the replay after them. */
export const SETUPS: { key: Setup; num: string; name: string; blurb: string }[] = [
  { key: "reference", num: "NEW", name: "Reference / Light", blurb: "The three-column layout, on white with the lime accent." },
  { key: "control", num: "01", name: "Control room", blurb: "The original, with a continuous image feed and a calmer graph." },
  { key: "flow", num: "02", name: "Creative stream", blurb: "Watch the images leave the wall and settle onto the map." },
  { key: "scanner", num: "03", name: "Under the lens", blurb: "Big creatives, visible classifications, a map building underneath." },
  { key: "replay", num: "04", name: "Replay the run", blurb: "The saved run played back: the wall, the counters and the map on one clock." },
];

export const isSetup = (s: unknown): s is Setup => SETUPS.some((v) => v.key === s);

/** The studies' lengths and speeds, as the player offers them. */
export const VARIATION_LENGTHS = [20, 40, 80] as const;
export const VARIATION_SPEEDS = [1, 1.5, 2, 3] as const;
/** The replay's timelapse lengths: the whole run in this many seconds. */
export const REPLAY_SECONDS = [20, 40, 80] as const;

/** Each study's stage: the light one is wide only; the dark ones landscape or portrait. */
export function variationSize(variant: Variant, portrait: boolean): { W: number; H: number } {
  if (variant === "reference") return { W: 2048, H: 1128 };
  return portrait ? { W: 1080, H: 1350 } : { W: 1440, H: 1000 };
}

/** As many pictures as a stage holds. */
export const VARIATION_PICTURES = 600;
/** As many creatives as the dark studies' map holds: the studies' own number. */
export const VARIATION_POINTS = 220;
/** Where sixty days sits across the light study's map: its own line, 180 of 563. */
export const LONG_FROM = 180 / 563;

export type VariationPicture = {
  /** Its format, for the wall's chip; empty when it wasn't told. */
  label: string;
  /** How long it ran, or has been running: ageDays. */
  days: number | null;
  /** Sixty days or more. */
  long: boolean;
  /** How many ads of the batch use the creative. */
  uses: number;
  video: boolean;
  /** The seven decisions saved for it, as the lens reads them out. */
  fields: { name: string; value: string; confidence: number | null }[];
};

/** A creative on the dark studies' map: x is days, y the ads using it, both from 0 to 1 of the axes. */
export type VariationPoint = { x: number; y: number; long: boolean; group: number; picture: number };
/** An analysed ad on the light study's map. */
export type VariationDot = { x: number; y: number; long: boolean; size: number };
export type VariationPattern = { name: string; share: number | null; lift: number | null; days: number | null; pictures: number[] };
/** What's written out: a brief, or (while the batch has none) a pattern worth testing. */
export type VariationCard = {
  kind: "brief" | "test";
  title: string;
  text: string;
  /** Pictures on the stage it's built on. */
  pictures: number[];
  notes: [string, string];
  /** The light study's big number: a test's share; a brief's has its scores. */
  figure: number | null;
  unit: string;
  scores: { name: string; value: number }[];
};

export type VariationFacts = {
  /** Whose ads they are: the creator's name. */
  name: string;
  /** "ran" once the batch holds stopped ads (tenseOf). */
  tense: "running" | "ran";
  /** Analysed ads. */
  ads: number;
  /** Decisions saved across them, and about how many each. */
  labels: number;
  perAd: number;
  /** Creatives (ads that share a picture and words count as one), and how many of them ran 60+ days. */
  creatives: number;
  long: number;
  /** What the analysis cost, as far as its provider said; null when it wasn't told. */
  cost: number | null;
  /** One for each picture on the stage, in the same order. */
  pictures: VariationPicture[];
  map: { points: VariationPoint[]; xStep: number; yStep: number; line: number };
  /** One for each analysed ad, in the batch's order: null for an ad with no dates. */
  dots: (VariationDot | null)[];
  /** The six patterns the page lists first (formats), ranked as it ranks them. */
  patterns: VariationPattern[];
  cards: VariationCard[];
  /** How many briefs the batch has. */
  briefs: number;
};

/** What the patterns are patterns of: the page's own first choice. */
const DIMENSION = "format";
/** The order the lens reads the decisions out in. */
const LENS_ORDER = ["hook", "format", "angle", "offer", "proof", "objection", "cta"] as const;

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const percent = (share: number) => `${Math.round(share * 100)}%`;
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
/** The studies' own scatter: the same small offset for the same number, every time. */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};
const valueOf = (ad: Pick<LabAd, "labels">, dimension: string) =>
  (ad.labels as Record<string, { value?: string; confidence?: number } | undefined> | null)?.[dimension];

/** The first step, of those on offer, that covers `most` in four. */
const stepFor = (most: number, steps: number[]) =>
  steps.find((step) => step * 4 >= most) ?? Math.ceil(most / 4 / steps[steps.length - 1]) * steps[steps.length - 1];
const DAY_STEPS = [60, 75, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720];
const USE_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 75, 100];

/** That many of a list, evenly through it, in its own order. */
function sample<T>(list: T[], many: number): T[] {
  if (list.length <= many) return list;
  return Array.from({ length: many }, (_, i) => list[Math.floor((i * list.length) / many)]);
}

/** The pictures a batch can show: one for each analysed ad with a prepared frame, in the batch's order. */
export function variationPictures(ads: LabAd[]): LabAd[] {
  return ads.filter((ad) => ad.status === "complete" && Boolean(ad.imageUrl?.startsWith("/api/ad-researcher/frame/"))).slice(0, VARIATION_PICTURES);
}

export function variationFacts(batch: {
  name: string;
  /** Every ad of the batch, in its order. */
  ads: LabAd[];
  briefs: LabBrief[];
  /** What its analysis cost, as far as its provider said, and whether some of it couldn't be told. */
  cost: number | null;
  costUnknown: boolean;
}): { images: string[]; facts: VariationFacts } {
  const complete = batch.ads.filter((ad) => ad.status === "complete");
  const tense = tenseOf(batch.ads);

  /* the pictures */
  const shown = variationPictures(batch.ads);
  const images = shown.map((ad) => ad.imageUrl!);
  const placeOf = new Map(shown.map((ad, i) => [ad.id, i]));
  const placed = (ids: string[]) => ids.flatMap((id) => placeOf.get(id) ?? []);

  /* the creatives: ads that share a picture and words count as one */
  const groups = families(complete);
  const keyOf = (ad: Pick<LabAd, "family" | "id">) => ad.family || ad.id;
  const usesOf = new Map(groups.map((g) => [keyOf(g.ad), g.n]));
  const membersOf = new Map<string, LabAd[]>();
  for (const ad of complete) membersOf.set(keyOf(ad), [...(membersOf.get(keyOf(ad)) ?? []), ad]);

  /* the patterns: the six the page lists, ranked as it ranks them */
  const rows = summarize(complete, DIMENSION).slice(0, 6);
  const rowOf = new Map(rows.map((row, i) => [row.key, i]));
  const groupOf = (ad: Pick<LabAd, "labels">) => rowOf.get(valueOf(ad, DIMENSION)?.value || "unknown") ?? -1;
  const dated = complete.filter((ad) => ranDays(ad) !== null);
  const baseline = dated.length ? dated.filter((ad) => ranDays(ad)! >= OLD_DAYS).length / dated.length : null;
  const patterns: VariationPattern[] = rows.map((row) => ({
    name: title(row.key),
    share: row.share,
    lift: row.share !== null && baseline ? row.share / baseline : null,
    days: row.medianAge === null ? null : Math.round(row.medianAge),
    pictures: placed(patternExamples(complete, DIMENSION, row.key).map((ad) => ad.id)).slice(0, 24),
  }));

  const pictures: VariationPicture[] = shown.map((ad) => {
    const pattern = valueOf(ad, DIMENSION)?.value;
    const days = ageDays(ad);
    return {
      label: pattern && pattern !== "unknown" ? title(pattern) : "",
      days,
      long: (ranDays(ad) ?? -1) >= OLD_DAYS,
      uses: usesOf.get(keyOf(ad)) ?? 1,
      video: ad.kind === "video",
      fields: LENS_ORDER.flatMap((dimension) => {
        const saved = valueOf(ad, dimension);
        if (!saved?.value) return [];
        const sure = Number(saved.confidence);
        return [{ name: dimension.toUpperCase(), value: title(saved.value), confidence: Number.isFinite(sure) ? clamp(sure) : null }];
      }),
    };
  });

  /* the dark studies' map: one point for each dated creative, days against the ads using it, as on the page's graph */
  const datable = groups.filter((g): g is typeof g & { age: number } => g.age !== null && Number.isFinite(g.age));
  // A batch with more creatives than the map holds shows an even share of them, in the batch's order. If that share
  // happens to hold none of its long-running ones, one of them takes its nearest neighbour's place: the map never
  // says there are none when there are.
  let onMap = sample(datable, VARIATION_POINTS);
  const firstLong = datable.find((g) => g.age >= OLD_DAYS);
  if (firstLong && !onMap.some((g) => g.age >= OLD_DAYS)) {
    const swap = nearest(
      onMap.map((g) => datable.indexOf(g)),
      datable.indexOf(firstLong),
    );
    onMap = onMap.map((g, i) => (i === swap ? firstLong : g));
  }
  const xStep = stepFor(Math.max(0, ...datable.map((g) => g.age)), DAY_STEPS),
    yStep = stepFor(Math.max(1, ...datable.map((g) => g.n)), USE_STEPS),
    line = OLD_DAYS / (xStep * 4);
  const points: VariationPoint[] = onMap.map((g, i) => {
    const long = g.age >= OLD_DAYS;
    // Creatives of the same age and the same number of ads would land on one spot. Each is set within its own day,
    // and within its own number of ads, the same way every time: no further than what its figures leave unsaid.
    let x = (g.age + rnd(i + 1) * 0.9) / (xStep * 4);
    // Never across the line: which side a creative is on is the one thing the map must not blur.
    x = long ? Math.max(x, line + 0.004) : Math.min(x, line - 0.004);
    // Its picture: the ad that stands for it, or another of its ads when that one has none on the stage.
    const own = placeOf.get(g.ad.id) ?? placed((membersOf.get(keyOf(g.ad)) ?? []).map((ad) => ad.id))[0] ?? -1;
    return {
      x: clamp(x, 0.004, 0.996),
      y: clamp((g.n + (rnd(i + 490) - 0.5) * 0.8) / (yStep * 4), 0.02, 0.985),
      long,
      group: groupOf(g.ad),
      picture: own,
    };
  });

  /* the light study's map: one dot for each analysed ad, days against the ads using its creative */
  const longest = Math.max(0, ...dated.map((ad) => ranDays(ad)!));
  // Sixty days stand where the study's own line stands. A batch whose ads ran no longer than the map is wide at that
  // scale is drawn to it evenly; a longer-running one is drawn on a scale that bends to fit, and keeps sixty days there.
  const even = OLD_DAYS / LONG_FROM,
    bend = longest > even ? Math.log(LONG_FROM) / Math.log(OLD_DAYS / longest) : 1,
    across = Math.max(even, longest),
    top = Math.max(4, ...groups.map((g) => g.n));
  const dots: (VariationDot | null)[] = complete.map((ad, i) => {
    const days = ranDays(ad);
    if (days === null) return null;
    const uses = usesOf.get(keyOf(ad)) ?? 1,
      long = days >= OLD_DAYS;
    let x = Math.pow(clamp((days + rnd(i + 510) * 0.9) / across), bend);
    x = long ? Math.max(x, LONG_FROM + 0.005) : Math.min(x, LONG_FROM - 0.005);
    return {
      x: clamp(x, 0.006, 0.994),
      y: clamp((uses - 1 + 0.12 + rnd(i + 2100) * 0.76) / top, 0.012, 0.985),
      size: Math.min(2.5, (uses - 1) * 0.5),
      long,
    };
  });

  /* what's written out: the batch's briefs, or, while it has none, its patterns worth testing */
  const byId = new Map(batch.ads.map((ad) => [ad.id, ad]));
  const cards: VariationCard[] = batch.briefs.length
    ? batch.briefs.map((brief) => {
        const source = byId.get(brief.sourceIds[0] ?? "");
        const scores = Object.entries(brief.review?.scores ?? {})
          .filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
          .slice(0, 3)
          .map(([name, value]) => ({ name: title(name), value: clamp(value, 0, 100) }));
        return {
          kind: "brief" as const,
          title: brief.title,
          text: brief.hook,
          pictures: placed(brief.sourceIds).slice(0, 2),
          notes: [source ? `Built on this ${source.brand} ad` : brief.source, scores.length ? scores.map((score) => score.name).join(" · ") : "Not reviewed yet"] as [
            string,
            string,
          ],
          figure: scores.length ? Math.round(scores.reduce((sum, s) => sum + s.value, 0) / scores.length) : null,
          unit: "",
          scores,
        };
      })
    : researchFindings(complete, tense).map((finding) => ({
        kind: "test" as const,
        title: `${title(finding.dimension)} · ${title(finding.key)}`,
        text: finding.heading,
        pictures: placed(finding.exampleIds).slice(0, 2),
        notes: [
          `${fmt(finding.old)} of ${fmt(finding.dated)} ${tense === "ran" ? "ran" : "running"} 60+ days`,
          [
            finding.comparison?.share != null ? `${title(finding.comparison.key)} ${percent(finding.comparison.share)}` : "",
            finding.baseline !== null ? `all ads ${percent(finding.baseline)}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ] as [string, string],
        figure: Math.round((finding.share ?? 0) * 100),
        unit: "%",
        // The pattern itself, the largest other group, and the whole batch: what the page's card compares.
        scores: [
          { name: title(finding.key), value: (finding.share ?? 0) * 100 },
          ...(finding.comparison?.share != null ? [{ name: title(finding.comparison.key), value: finding.comparison.share * 100 }] : []),
          ...(finding.baseline !== null ? [{ name: "All ads", value: finding.baseline * 100 }] : []),
        ],
      }));

  const labels = complete.reduce((sum, ad) => sum + DIMENSIONS.filter((dimension) => valueOf(ad, dimension)?.value).length, 0);
  return {
    images,
    facts: {
      name: batch.name,
      tense,
      ads: complete.length,
      labels,
      perAd: complete.length ? Math.round(labels / complete.length) : 0,
      creatives: groups.length,
      long: groups.filter((g) => g.age !== null && g.age >= OLD_DAYS).length,
      cost: batch.cost !== null && Number.isFinite(batch.cost) && batch.cost > 0 && !batch.costUnknown ? batch.cost : null,
      pictures,
      map: { points, xStep, yStep, line },
      dots,
      patterns,
      cards,
      briefs: batch.briefs.length,
    },
  };
}

/** Which of those numbers is nearest to `to`: its place in the list. */
function nearest(numbers: number[], to: number): number {
  let best = 0;
  numbers.forEach((n, i) => {
    if (Math.abs(n - to) < Math.abs(numbers[best] - to)) best = i;
  });
  return best;
}
