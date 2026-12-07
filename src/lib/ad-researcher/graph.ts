/**
 * Ad Researcher · the arithmetic behind the "what stays live" graph.
 *
 * One point per creative (the ads that share a fingerprint): how many days it
 * has been running, against how many ads use it. Position carries both
 * measures; nothing here knows about colour. Pure functions, so the graph can
 * be checked without a browser.
 */

/** An ad counts as long-running from this many days. */
export const OLD_DAYS = 60;

export type GraphGroup = { ad: { id: string; family?: string }; n: number; age: number | null };

export type Axis = { max: number; step: number; ticks: number[] };

const DAY_STEPS = [15, 30, 60, 90, 120, 180, 360, 720];

/** A step of 1, 2 or 5 times a power of ten that covers `max` in at most `most` steps. */
function roundStep(max: number, most: number) {
  const raw = Math.max(1, max) / most;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
}

/** The days axis: round steps of whole weeks or months, and always wide enough to show the 60-day line. */
export function daysAxis(maxDays: number, most = 6): Axis {
  const top = Math.max(2 * OLD_DAYS, maxDays);
  const step = DAY_STEPS.find((s) => Math.ceil(top / s) <= most) ?? roundStep(top, most);
  const max = Math.ceil(top / step) * step;
  return { max, step, ticks: Array.from({ length: max / step + 1 }, (_, i) => i * step) };
}

/** The ads axis: whole numbers only, at least four high so a lone ad isn't pinned to the ceiling. */
export function adsAxis(maxAds: number, most = 5): Axis {
  const top = Math.max(4, maxAds);
  const step = Math.max(1, Math.round(roundStep(top, most)));
  const max = Math.ceil(top / step) * step;
  return { max, step, ticks: Array.from({ length: max / step + 1 }, (_, i) => i * step) };
}

export type Plot = { left: number; top: number; width: number; height: number };

export type GraphPoint<G extends GraphGroup> = {
  /** The creative's family (or the ad's id when it has none). */
  key: string;
  group: G;
  days: number;
  ads: number;
  /** Running OLD_DAYS or longer. */
  old: boolean;
  x: number;
  y: number;
};

const keyOf = (g: GraphGroup) => g.ad.family || g.ad.id;

/**
 * Where every dated creative sits. The axes come from `bounds`, so a point
 * keeps its place whichever of the others are drawn with it. Creatives that
 * land on the same spot are nudged a few pixels apart, the same way every
 * time, so each stays reachable.
 */
export function graphLayout<G extends GraphGroup>(groups: G[], bounds: G[], size: { width: number; height: number }) {
  const plot: Plot = {
    left: 40,
    top: 26,
    width: Math.max(80, size.width - 40 - 14),
    height: Math.max(60, size.height - 26 - 44),
  };
  let maxDays = 0,
    maxAds = 0;
  for (const g of bounds) {
    if (g.age === null || !Number.isFinite(g.age)) continue;
    maxDays = Math.max(maxDays, g.age);
    maxAds = Math.max(maxAds, g.n);
  }
  const xAxis = daysAxis(maxDays, plot.width < 360 ? 4 : 6);
  const yAxis = adsAxis(maxAds);
  const x = (days: number) => plot.left + (Math.min(days, xAxis.max) / xAxis.max) * plot.width;
  const y = (ads: number) => plot.top + plot.height - (Math.min(ads, yAxis.max) / yAxis.max) * plot.height;

  const seen = new Map<string, number>();
  const points: GraphPoint<G>[] = [];
  let undated = 0;
  for (const group of groups) {
    if (group.age === null || !Number.isFinite(group.age)) {
      undated++;
      continue;
    }
    const spot = `${group.age}:${group.n}`;
    const i = seen.get(spot) ?? 0;
    seen.set(spot, i + 1);
    // The golden angle spreads repeats evenly round the true position.
    const radius = Math.min(6, 2.2 * Math.sqrt(i)),
      angle = i * 2.39996;
    points.push({
      key: keyOf(group),
      group,
      days: group.age,
      ads: group.n,
      old: group.age >= OLD_DAYS,
      x: x(group.age) + radius * Math.cos(angle),
      y: y(group.n) + radius * Math.sin(angle),
    });
  }
  return { plot, xAxis, yAxis, x, y, points, undated, old: points.filter((p) => p.old).length };
}

/** A creative's mark on the graph: its own picture, or a dot when it has none to show. */
export type GraphMark<P> = { point: P; picture: boolean };

/**
 * Which creatives are drawn on the graph, bottom first, and as what.
 *
 * A creative's mark is its picture, a small square, or a dot when it has no picture. Where creatives pile up most of
 * a pile would be hidden whatever was done, so a mark is drawn only when at least `clear` of it stays clear of the
 * marks above it. The rest are `under`: still on the graph, reached by the pointer and the arrow keys, and drawn on
 * top once reached.
 *
 * Long-running creatives go on top, then the ones more ads use. `most` caps how many pictures one graph loads; past
 * it, a creative is marked with a dot like one that has no picture.
 */
export function marksShown<P extends { key: string; x: number; y: number; old: boolean; days: number; ads: number }>(
  points: P[],
  {
    picture,
    dot = 9,
    hasPicture,
    clear = 0.5,
    most = 300,
  }: {
    /** The side of a picture, in pixels. */
    picture: number;
    /** The width of a dot. */
    dot?: number;
    hasPicture: (point: P) => boolean;
    clear?: number;
    most?: number;
  },
): { shown: GraphMark<P>[]; under: P[] } {
  // The graph is marked off in two-pixel squares: enough to tell how much of a mark is covered.
  const CELL = 2;
  const taken = new Set<number>();
  const cells = (p: P, size: number) => {
    const across = Math.max(1, Math.ceil(size / CELL));
    const left = Math.round((p.x - size / 2) / CELL),
      top = Math.round((p.y - size / 2) / CELL);
    const out: number[] = [];
    for (let dx = 0; dx < across; dx++) for (let dy = 0; dy < across; dy++) out.push((left + dx) * 100_000 + (top + dy));
    return out;
  };
  const topFirst = [...points].sort((a, b) => Number(b.old) - Number(a.old) || b.ads - a.ads || b.days - a.days || a.key.localeCompare(b.key));
  const shown: GraphMark<P>[] = [],
    under: P[] = [];
  let pictures = 0;
  for (const point of topFirst) {
    const asPicture = pictures < most && hasPicture(point);
    const mine = cells(point, asPicture ? picture : dot);
    if (mine.filter((c) => !taken.has(c)).length / mine.length < clear) {
      under.push(point);
      continue;
    }
    for (const c of mine) taken.add(c);
    if (asPicture) pictures++;
    shown.push({ point, picture: asPicture });
  }
  return { shown: shown.reverse(), under };
}

/** The point closest to the pointer, if one is within reach: the pointer only has to be nearest, not on it. */
export function nearestPoint<P extends { x: number; y: number }>(points: P[], px: number, py: number, reach = 28): P | null {
  let best: P | null = null,
    bestDistance = reach * reach;
  for (const p of points) {
    const d = (p.x - px) ** 2 + (p.y - py) ** 2;
    if (d <= bestDistance) {
      best = p;
      bestDistance = d;
    }
  }
  return best;
}

/** Left to right, then bottom to top: the order the arrow keys walk the points in. */
export function readingOrder<P extends { days: number; ads: number; key: string }>(points: P[]): P[] {
  return [...points].sort((a, b) => a.days - b.days || a.ads - b.ads || a.key.localeCompare(b.key));
}

/** The longest-running creatives first, most-used first among equals: the graph as a list. */
export function longestRunning<P extends { days: number; ads: number; key: string }>(points: P[], limit = 8): P[] {
  return [...points].sort((a, b) => b.days - a.days || b.ads - a.ads || a.key.localeCompare(b.key)).slice(0, limit);
}
