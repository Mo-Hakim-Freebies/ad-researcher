// Ad Researcher · the "what stays live" graph: its axes, where each creative
// sits, which ones are drawn where they pile up, and how the pointer and the
// keyboard find one.
import { describe, expect, it } from "vitest";
import { OLD_DAYS, adsAxis, daysAxis, graphLayout, longestRunning, marksShown, nearestPoint, readingOrder } from "@/lib/ad-researcher/graph";

const group = (id: string, age: number | null, n = 1) => ({ ad: { id, family: `fam-${id}` }, age, n });
const size = { width: 560, height: 320 };

// 1,147 creatives across 1 to 112 days, most of them a single ad.
const archive = Array.from({ length: 1147 }, (_, i) => group(`ad-${i}`, 1 + (i % 112), i < 1081 ? 1 : i < 1146 ? 2 : 3));

describe("the graph's axes", () => {
  it("days run in round steps and always reach past the 60-day line", () => {
    expect(daysAxis(0)).toEqual({ max: 120, step: 30, ticks: [0, 30, 60, 90, 120] });
    expect(daysAxis(112).ticks).toEqual([0, 30, 60, 90, 120]);
    expect(daysAxis(218)).toEqual({ max: 240, step: 60, ticks: [0, 60, 120, 180, 240] });
    expect(daysAxis(400).ticks).toEqual([0, 90, 180, 270, 360, 450]);
    expect(daysAxis(1500).ticks.at(-1)).toBeGreaterThanOrEqual(1500);
    for (const max of [1, 59, 61, 119, 121, 365, 800, 5000]) {
      const axis = daysAxis(max);
      expect(axis.max).toBeGreaterThanOrEqual(Math.max(max, 2 * OLD_DAYS));
      expect(axis.ticks.length).toBeLessThanOrEqual(7);
      expect(axis.ticks.every((t, i) => t === i * axis.step)).toBe(true);
    }
    // A narrow graph gets fewer, wider steps.
    expect(daysAxis(218, 4).ticks).toEqual([0, 60, 120, 180, 240]);
    expect(daysAxis(112, 4).ticks).toEqual([0, 30, 60, 90, 120]);
  });

  it("ads count in whole numbers, with room above a lone ad", () => {
    expect(adsAxis(1)).toEqual({ max: 4, step: 1, ticks: [0, 1, 2, 3, 4] });
    expect(adsAxis(3).ticks).toEqual([0, 1, 2, 3, 4]);
    expect(adsAxis(24).ticks).toEqual([0, 5, 10, 15, 20, 25]);
    expect(adsAxis(7).ticks).toEqual([0, 2, 4, 6, 8]);
    for (const max of [1, 2, 9, 37, 180, 2400]) {
      const axis = adsAxis(max);
      expect(axis.max).toBeGreaterThanOrEqual(max);
      expect(axis.ticks.every(Number.isInteger)).toBe(true);
      expect(axis.ticks.length).toBeLessThanOrEqual(7);
    }
  });
});

describe("where the creatives sit", () => {
  it("plots every dated creative inside the plot, at its own days and ads", () => {
    for (const width of [280, 360, 560, 900]) {
      const layout = graphLayout(archive, archive, { width, height: 320 });
      const { plot, points } = layout;
      expect(points).toHaveLength(1147);
      expect(new Set(points.map((p) => p.key)).size).toBe(1147);
      // A nudge is at most 6 px, so every point stays within that of its true spot.
      for (const p of points) {
        expect(Math.abs(p.x - layout.x(p.days))).toBeLessThanOrEqual(6.001);
        expect(Math.abs(p.y - layout.y(p.ads))).toBeLessThanOrEqual(6.001);
        expect(p.old).toBe(p.days >= 60);
      }
      expect(layout.x(0)).toBe(plot.left);
      expect(layout.x(layout.xAxis.max)).toBe(plot.left + plot.width);
      expect(layout.y(0)).toBe(plot.top + plot.height);
      expect(layout.y(layout.yAxis.max)).toBe(plot.top);
      expect(plot.left + plot.width).toBeLessThanOrEqual(width);
    }
  });

  it("leaves the input alone and counts what it couldn't plot", () => {
    const original = JSON.stringify(archive);
    const mixed = [...archive.slice(0, 10), group("undated", null), group("nan", Number.NaN)];
    const layout = graphLayout(mixed, mixed, size);
    expect(layout.points).toHaveLength(10);
    expect(layout.undated).toBe(2);
    expect(JSON.stringify(archive)).toBe(original);
    expect(graphLayout([], [], size)).toMatchObject({ points: [], undated: 0, old: 0, xAxis: { max: 120 }, yAxis: { max: 4 } });
  });

  it("nudges creatives that share a spot apart, the same way every time", () => {
    const same = [group("a", 90, 3), group("b", 90, 3), group("c", 90, 3), group("d", 30, 1)];
    const first = graphLayout(same, same, size),
      again = graphLayout(same, same, size);
    expect(first.points.map((p) => [p.x, p.y])).toEqual(again.points.map((p) => [p.x, p.y]));
    const [a, b, c] = first.points;
    expect([a.x, a.y]).toEqual([first.x(90), first.y(3)]); // the first sits on the true spot
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(2);
    expect(Math.hypot(b.x - c.x, b.y - c.y)).toBeGreaterThan(2);
    expect(first.old).toBe(3);
  });

  it("holds its axes and positions still when it is handed fewer points than its bounds", () => {
    const full = graphLayout(archive, archive, size);
    for (const count of [1, 180, 500, 1147]) {
      const partial = graphLayout(archive.slice(0, count), archive, size);
      expect(partial.xAxis).toEqual(full.xAxis);
      expect(partial.yAxis).toEqual(full.yAxis);
      for (const p of partial.points) {
        const final = full.points.find((q) => q.key === p.key)!;
        expect([p.x, p.y]).toEqual([final.x, final.y]);
      }
    }
  });

  it("grows the axes for a long-running, much-used creative", () => {
    const big = [group("large", 218, 24)];
    const layout = graphLayout(big, big, size);
    expect(layout.xAxis.max).toBe(240);
    expect(layout.yAxis.max).toBe(25);
    expect(layout.points[0]).toMatchObject({ days: 218, ads: 24, old: true });
  });
});

describe("finding a creative on the graph", () => {
  const points = [
    { key: "a", days: 10, ads: 1, x: 50, y: 250 },
    { key: "b", days: 90, ads: 4, x: 300, y: 100 },
    { key: "c", days: 90, ads: 2, x: 300, y: 180 },
    { key: "d", days: 200, ads: 4, x: 500, y: 100 },
  ];

  it("the pointer only has to be nearest, and within reach", () => {
    expect(nearestPoint(points, 52, 248)?.key).toBe("a");
    expect(nearestPoint(points, 320, 110)?.key).toBe("b");
    expect(nearestPoint(points, 305, 160)?.key).toBe("c");
    expect(nearestPoint(points, 305, 145)).toBeNull(); // 35 px from the nearest: out of reach
    expect(nearestPoint(points, 400, 300)).toBeNull();
    expect(nearestPoint(points, 400, 300, 400)?.key).toBe("c");
    expect(nearestPoint([], 1, 1)).toBeNull();
  });

  it("arrow keys read left to right, then up; the list puts the longest-running first", () => {
    expect(readingOrder(points).map((p) => p.key)).toEqual(["a", "c", "b", "d"]);
    expect(longestRunning(points).map((p) => p.key)).toEqual(["d", "b", "c", "a"]);
    expect(longestRunning(points, 2).map((p) => p.key)).toEqual(["d", "b"]);
    expect(points.map((p) => p.key)).toEqual(["a", "b", "c", "d"]); // the input keeps its order
  });
});

describe("which creatives are drawn", () => {
  type Mark = { key: string; x: number; y: number; old: boolean; days: number; ads: number };
  const mark = (key: string, x: number, y: number, more: Partial<Mark> = {}): Mark => ({ key, x, y, old: false, days: 10, ads: 1, ...more });
  const withPictures = { picture: 20, hasPicture: () => true };
  /** How much of a mark's square shows past the squares drawn after it, measured to the pixel. */
  function clearShare(shown: { point: Mark; picture: boolean }[], i: number, sizes = { picture: 20, dot: 9 }) {
    const side = (m: { picture: boolean }) => (m.picture ? sizes.picture : sizes.dot);
    const me = shown[i],
      s = side(me);
    let clear = 0;
    for (let px = 0; px < s; px++)
      for (let py = 0; py < s; py++) {
        const x = me.point.x - s / 2 + px + 0.5,
          y = me.point.y - s / 2 + py + 0.5;
        const covered = shown.slice(i + 1).some((o) => Math.abs(x - o.point.x) < side(o) / 2 && Math.abs(y - o.point.y) < side(o) / 2);
        if (!covered) clear++;
      }
    return clear / (s * s);
  }

  it("creatives with room round them are all drawn, each as its picture", () => {
    const points = [mark("a", 50, 50), mark("b", 120, 50), mark("c", 50, 120), mark("d", 300, 200)];
    const { shown, under } = marksShown(points, withPictures);
    expect(shown.map((m) => m.point.key).sort()).toEqual(["a", "b", "c", "d"]);
    expect(shown.every((m) => m.picture)).toBe(true);
    expect(under).toEqual([]);
    expect(marksShown([], withPictures)).toEqual({ shown: [], under: [] });
  });

  it("on one spot, the long-running creative is the one on top; then the one more ads use, then the older", () => {
    const top = (points: Mark[]) => marksShown(points, withPictures);
    let r = top([mark("young", 100, 100), mark("old", 100, 100, { old: true, days: 90 })]);
    expect(r.shown.map((m) => m.point.key)).toEqual(["old"]);
    expect(r.under.map((p) => p.key)).toEqual(["young"]);
    // A long-running creative is on top even of a young one that many more ads use.
    r = top([mark("young", 100, 100, { ads: 9 }), mark("old", 101, 100, { old: true, days: 61 })]);
    expect(r.shown.map((m) => m.point.key)).toEqual(["old"]);
    r = top([mark("few", 100, 100, { ads: 1 }), mark("many", 100, 100, { ads: 5 })]);
    expect(r.shown.map((m) => m.point.key)).toEqual(["many"]);
    r = top([mark("newer", 100, 100, { days: 3 }), mark("older", 100, 100, { days: 40 })]);
    expect(r.shown.map((m) => m.point.key)).toEqual(["older"]);
    // Nothing to choose between them: by name, the same way every time.
    r = top([mark("b", 100, 100), mark("a", 100, 100)]);
    expect(r.shown.map((m) => m.point.key)).toEqual(["a"]);
  });

  it("is drawn bottom first, so the last one is the one on top", () => {
    // Three in a row, close enough to overlap and far enough to all show.
    const { shown, under } = marksShown([mark("left", 100, 100, { days: 1 }), mark("middle", 112, 100, { days: 2, old: true }), mark("right", 124, 100, { days: 3 })], withPictures);
    expect(under).toEqual([]);
    expect(shown.map((m) => m.point.key)).toEqual(["left", "right", "middle"]);
  });

  it("in a pile, every picture drawn keeps about half of itself clear of the ones above it", () => {
    // A row like the foot of a real graph: two hundred creatives, two pixels apart, some of them long-running.
    const row = Array.from({ length: 200 }, (_, i) => mark(`c${String(i).padStart(3, "0")}`, 60 + i * 2, 250 + (i % 3), { days: i, old: i >= 120, ads: 1 + (i % 4 === 0 ? 1 : 0) }));
    const { shown, under } = marksShown(row, withPictures);
    expect(shown.length + under.length).toBe(200);
    expect(new Set([...shown.map((m) => m.point.key), ...under.map((p) => p.key)]).size).toBe(200);
    // Far fewer are drawn than there are, and still enough to fill the row: 400 pixels of it, in squares of 20 that
    // may overlap by half.
    expect(shown.length).toBeGreaterThanOrEqual(20);
    expect(shown.length).toBeLessThanOrEqual(40);
    // The rule is kept on a two-pixel grid, so "half" is half give or take a grid square.
    for (let i = 0; i < shown.length; i++) expect(clearShare(shown, i)).toBeGreaterThanOrEqual(0.4);
    // Nothing left out could have been drawn: each has less than half of itself clear of what is.
    for (const p of under) expect(clearShare([{ point: p, picture: true }, ...shown], 0)).toBeLessThan(0.6);
  });

  it("the rule can be made stricter or looser", () => {
    const row = Array.from({ length: 60 }, (_, i) => mark(`c${String(i).padStart(2, "0")}`, 60 + i * 3, 250, { days: i }));
    const strict = marksShown(row, { ...withPictures, clear: 1 }).shown;
    const half = marksShown(row, withPictures).shown;
    const loose = marksShown(row, { ...withPictures, clear: 0.2 }).shown;
    expect(strict.length).toBeLessThan(half.length);
    expect(half.length).toBeLessThan(loose.length);
    // Asked for the whole of each picture, none overlaps another.
    for (let i = 0; i < strict.length; i++) expect(clearShare(strict, i)).toBe(1);
  });

  it("a creative with no picture is a dot, and a dot needs less room", () => {
    const points = [mark("a", 100, 100, { days: 5 }), mark("b", 106, 100, { days: 4 }), mark("c", 112, 100, { days: 3 })];
    // As pictures, six pixels apart, only every other one has half of itself showing.
    expect(marksShown(points, withPictures).shown.map((m) => m.point.key)).toEqual(["c", "a"]);
    // As dots, all three show.
    const dots = marksShown(points, { picture: 20, hasPicture: () => false });
    expect(dots.shown.map((m) => [m.point.key, m.picture])).toEqual([["c", false], ["b", false], ["a", false]]);
    expect(dots.under).toEqual([]);
    // Mixed: the one without a picture is a dot among pictures, and is counted like any other.
    const mixed = marksShown(points, { picture: 20, hasPicture: (p) => p.key !== "b" });
    expect(mixed.shown.find((m) => m.point.key === "a")?.picture).toBe(true);
    expect(mixed.shown.length + mixed.under.length).toBe(3);
    expect(mixed.shown.filter((m) => !m.picture).every((m) => m.point.key === "b")).toBe(true);
  });

  it("a dot is left out too once the marks above it cover it", () => {
    const { shown, under } = marksShown([mark("picture", 100, 100, { old: true, days: 80 }), mark("dot", 100, 100, { days: 2 })], { picture: 20, hasPicture: (p) => p.key === "picture" });
    expect(shown.map((m) => m.point.key)).toEqual(["picture"]);
    expect(under.map((p) => p.key)).toEqual(["dot"]);
  });

  it("loads no more pictures than it's allowed: past that, a creative is a dot", () => {
    const spread = Array.from({ length: 10 }, (_, i) => mark(`c${i}`, 40 + i * 40, 100, { days: 10 - i }));
    const { shown, under } = marksShown(spread, { ...withPictures, most: 4 });
    expect(under).toEqual([]);
    expect(shown.filter((m) => m.picture).map((m) => m.point.key).sort()).toEqual(["c0", "c1", "c2", "c3"]);
    expect(shown.filter((m) => !m.picture)).toHaveLength(6);
    expect(marksShown(spread, withPictures).shown.every((m) => m.picture)).toBe(true);
  });

  it("leaves the creatives as they were, and answers the same whatever order they come in", () => {
    const layout = graphLayout(archive, archive, size);
    const before = layout.points.map((p) => p.key);
    const one = marksShown(layout.points, withPictures);
    expect(layout.points.map((p) => p.key)).toEqual(before);
    const two = marksShown([...layout.points].reverse(), withPictures);
    expect(two.shown.map((m) => m.point.key)).toEqual(one.shown.map((m) => m.point.key));
    expect(two.under.map((p) => p.key)).toEqual(one.under.map((p) => p.key));
  });

  it("an archive of 1,147 creatives is a readable graph: a few dozen pictures, the long-running ones on top", () => {
    const layout = graphLayout(archive, archive, size);
    const { shown, under } = marksShown(layout.points, withPictures);
    expect(shown.length + under.length).toBe(1147);
    expect(shown.length).toBeGreaterThan(60);
    expect(shown.length).toBeLessThan(200);
    for (let i = 0; i < shown.length; i++) expect(clearShare(shown, i)).toBeGreaterThanOrEqual(0.4);
    // Every long-running creative comes after (above) every young one in the drawing order.
    const firstOld = shown.findIndex((m) => m.point.old);
    expect(firstOld).toBeGreaterThan(0);
    expect(shown.slice(firstOld).every((m) => m.point.old)).toBe(true);
    // On a phone the squares are smaller, and more of them fit.
    expect(marksShown(layout.points, { picture: 14, hasPicture: () => true }).shown.length).toBeGreaterThan(shown.length);
  });
});
