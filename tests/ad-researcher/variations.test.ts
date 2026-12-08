// Ad Researcher · Variations: the five setups a batch can play in. The replay clock and the map's layouts are held to
// the tests they came with; the rest holds that every figure is the batch's own, that the studies draw in every
// frame and at every moment, and that the page only adds: the research page keeps all it had and gains one link.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { LabAd } from "@/lib/ad-researcher/core";
import { creativeMapLayout } from "@/lib/ad-researcher/map-layout";
import { emptyLibrary, type Theme } from "@/lib/ad-researcher/motion";
import { replayDuration, replayFrame, revealedLabels, visualFrame } from "@/lib/ad-researcher/replay";
import type { LabBrief } from "@/lib/ad-researcher/store";
import { SETUPS, isSetup, variationFacts, variationSize, type Variant } from "@/lib/ad-researcher/variations";
import { feedTravel, paintVariation, scannedBy } from "@/lib/ad-researcher/variations-paint";

const ROOT = process.cwd();
const source = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("the replay clock", () => {
  it("close-up reveals visual frames and all labels before its ad is counted or plotted", () => {
    expect(replayDuration(1214, "close")).toBe(1942.4);
    const early = replayFrame(1214, 0.2, "close");
    expect(early.completed).toBe(0);
    expect(early.active).toBe(0);
    expect(revealedLabels(early.phase, 7)).toBe(0);
    expect(visualFrame(early.phase, 4)).toBe(1);
    const labelled = replayFrame(1214, 1.4, "close");
    expect(labelled.completed).toBe(0);
    expect(revealedLabels(labelled.phase, 7)).toBe(7);
    expect(visualFrame(labelled.phase, 4)).toBe(3);
    expect(replayFrame(1214, 1.6, "close")).toEqual({ duration: 1942.4, completed: 1, active: 1, phase: 0 });
  });

  it("shares each timelapse completion between the wall, the count and the map, the last ad included", () => {
    for (const seconds of [20, 40, 80]) {
      for (let i = 1; i <= 1214; i++) {
        const boundary = (seconds * i) / 1214;
        expect(replayFrame(1214, boundary - 0.000001, "timelapse", seconds).completed).toBe(i - 1);
        expect(replayFrame(1214, boundary, "timelapse", seconds).completed).toBe(i);
      }
      expect(replayFrame(1214, seconds + 5, "timelapse", seconds)).toEqual({ duration: seconds, completed: 1214, active: null, phase: 1 });
    }
  });

  it("is stable at a paused moment and copes with no ads and negative time", () => {
    const paused = replayFrame(1214, 12.345, "timelapse", 40);
    expect(replayFrame(1214, 12.345, "timelapse", 40)).toEqual(paused);
    expect(replayFrame(0, 500)).toEqual({ duration: 0, completed: 0, active: null, phase: 1 });
    expect(replayFrame(1214, -5).completed).toBe(0);
    expect(visualFrame(1, 0)).toBe(0);
    expect(revealedLabels(0, 7)).toBe(0);
    expect(revealedLabels(1, 7)).toBe(7);
  });
});

describe("the creative map's layout", () => {
  const archive = Array.from({ length: 1147 }, (_, i) => ({ ad: { id: `ad-${i}` }, age: 1 + (i % 112), n: i < 1081 ? 1 : i < 1146 ? 2 : 3 }));

  it("keeps dense thumbnail stacks apart at desktop and phone widths", () => {
    for (const width of [280, 360, 560, 900]) {
      const layout = creativeMapLayout(archive, archive, width);
      const { clusters, thumbnailWidth: w, thumbnailHeight: h } = layout;
      expect(layout.xmax).toBe(120);
      expect(layout.ymax).toBe(4);
      for (let i = 0; i < clusters.length; i++)
        for (let j = i + 1; j < clusters.length; j++) {
          const a = clusters[i],
            b = clusters[j];
          expect(Math.abs(a.x - b.x) >= w + 4 / layout.scale || Math.abs(a.y - b.y) >= h + 4 / layout.scale).toBe(true);
        }
      expect(clusters.every((c) => c.x - w / 2 >= 38 && c.x + w / 2 <= 545)).toBe(true);
      expect(clusters.every((c) => c.y - h / 2 >= 20 && c.y + h / 2 <= 308)).toBe(true);
    }
  });

  it("holds its axes and places still while the replay fills it in", () => {
    const full = creativeMapLayout(archive);
    for (const count of [1, 180, 500, 1147]) {
      const partial = creativeMapLayout(archive.slice(0, count), archive);
      expect(partial.xmax).toBe(full.xmax);
      expect(partial.ymax).toBe(full.ymax);
      for (const c of partial.clusters) {
        const final = full.clusters.find((g) => g.key === c.key)!;
        expect([c.x, c.y]).toEqual([final.x, final.y]);
      }
    }
    expect(creativeMapLayout([]).clusters).toHaveLength(0);
    expect(creativeMapLayout([{ ad: { id: "undated" }, age: null, n: 1 }]).clusters).toHaveLength(0);
  });
});

/* ———— a batch ———— */

const DAY = 86_400_000;
const collected = "2026-11-30T12:00:00Z";
const startedDaysAgo = (days: number) => new Date(Date.parse(collected) - days * DAY).toISOString().slice(0, 10);
const LABELS = (format: string, hook: string) => ({
  format: { value: format, confidence: 0.9 },
  hook: { value: hook, confidence: 0.8 },
  angle: { value: "education", confidence: 0.7 },
  offer: { value: "free_resource", confidence: 0.7 },
  proof: { value: "numbers", confidence: 0.6 },
  objection: { value: "price", confidence: 0.6 },
  cta: { value: "learn_more", confidence: 0.9 },
});
function ad(i: number, over: Partial<LabAd> = {}): LabAd {
  return {
    id: `ad-${i}`,
    brand: "Brightpage",
    text: `Ad ${i}`,
    startDate: startedDaysAgo(10 + i * 9),
    collectedAt: collected,
    active: true,
    url: null,
    imageUrl: `/api/ad-researcher/frame/ad-${i}/0`,
    kind: i % 3 ? "image" : "video",
    family: `family-${Math.floor(i / 2)}`,
    source: "apify",
    status: "complete",
    labels: LABELS(i % 2 ? "graphic" : "mixed", "curiosity") as LabAd["labels"],
    ...over,
  };
}
const batch = Array.from({ length: 20 }, (_, i) => ad(i));
const brief = (i: number, source: string): LabBrief => ({
  id: `brief-${i}`,
  title: `Brief title ${i}`,
  hook: `Hook ${i}`,
  beats: [],
  sourceIds: [source],
  source: "Model draft",
  review: { scores: { clarity: 80, fit: 70, support: 60 } },
});

describe("a batch, in the studies' terms", () => {
  it("counts the batch's own ads, decisions and creatives", () => {
    const { images, facts } = variationFacts({ name: "Brightpage", ads: batch, briefs: [], cost: 0.26, costUnknown: false });
    expect(facts.ads).toBe(20);
    expect(facts.labels).toBe(140);
    expect(facts.perAd).toBe(7);
    expect(facts.creatives).toBe(10);
    expect(facts.cost).toBe(0.26);
    expect(images).toEqual(batch.map((a) => a.imageUrl));
    expect(facts.pictures).toHaveLength(20);
    // The lens reads out what was saved for the creative, hook first, as the study has it.
    expect(facts.pictures[0].fields.map((f) => f.name)).toEqual(["HOOK", "FORMAT", "ANGLE", "OFFER", "PROOF", "OBJECTION", "CTA"]);
    expect(facts.pictures[0].fields[1]).toEqual({ name: "FORMAT", value: "Mixed", confidence: 0.9 });
    expect(facts.pictures[0].video).toBe(true);
    expect(facts.pictures[1].label).toBe("Graphic");
  });

  it("puts each creative where its days and ads put it, the sixty-day line between", () => {
    const { facts } = variationFacts({ name: "Brightpage", ads: batch, briefs: [], cost: null, costUnknown: false });
    const { points, line, xStep } = facts.map;
    expect(points).toHaveLength(10);
    expect(line).toBeCloseTo(60 / (xStep * 4));
    for (const p of points) expect(p.long ? p.x > line : p.x < line).toBe(true);
    expect(facts.dots).toHaveLength(20);
    expect(facts.dots.filter((d) => d?.long).length).toBe(batch.filter((a) => 10 + Number(a.id.slice(3)) * 9 >= 60).length);
  });

  it("writes out the batch's own briefs, and its patterns worth testing while it has none", () => {
    const withBriefs = variationFacts({ name: "Brightpage", ads: batch, briefs: [brief(1, "ad-3"), brief(2, "ad-9")], cost: null, costUnknown: false }).facts;
    expect(withBriefs.cards.map((c) => [c.kind, c.title, c.text])).toEqual([
      ["brief", "Brief title 1", "Hook 1"],
      ["brief", "Brief title 2", "Hook 2"],
    ]);
    expect(withBriefs.cards[0].pictures).toEqual([3]);
    expect(withBriefs.cards[0].figure).toBe(70);
    expect(withBriefs.briefs).toBe(2);
    const without = variationFacts({ name: "Brightpage", ads: batch, briefs: [], cost: null, costUnknown: false }).facts;
    expect(without.cards.every((c) => c.kind === "test")).toBe(true);
  });

  it("invents nothing for a batch with nothing analysed", () => {
    const waiting = batch.map((a) => ({ ...a, status: "pending" as const, labels: null }));
    const { images, facts } = variationFacts({ name: "Brightpage", ads: waiting, briefs: [], cost: null, costUnknown: false });
    expect(images).toEqual([]);
    expect([facts.ads, facts.labels, facts.creatives, facts.map.points.length, facts.patterns.length, facts.cards.length]).toEqual([0, 0, 0, 0, 0, 0]);
    // An ad with no dates has no place on a map, and a cost not fully told isn't shown.
    const undated = variationFacts({ name: "D", ads: [ad(1, { startDate: null })], briefs: [], cost: 1, costUnknown: true }).facts;
    expect(undated.dots).toEqual([null]);
    expect(undated.map.points).toEqual([]);
    expect(undated.cost).toBeNull();
  });
});

describe("the studies", () => {
  it("are the four, in the studies' order, with the replay after them", () => {
    expect(SETUPS.map((s) => [s.num, s.name])).toEqual([
      ["NEW", "Reference / Light"],
      ["01", "Control room"],
      ["02", "Creative stream"],
      ["03", "Under the lens"],
      ["04", "Replay the run"],
    ]);
    expect(isSetup("replay") && isSetup("scanner") && !isSetup("lab")).toBe(true);
    expect(variationSize("reference", true)).toEqual({ W: 2048, H: 1128 });
    expect(variationSize("control", false)).toEqual({ W: 1440, H: 1000 });
    expect(variationSize("scanner", true)).toEqual({ W: 1080, H: 1350 });
  });

  it("scan the light study's feed at its own pace, never past the batch's ads", () => {
    expect(feedTravel(0)).toBe(0);
    let last = 0;
    for (let t = 0; t <= 20; t += 0.25) {
      const n = scannedBy(t, 1599);
      expect(n).toBeGreaterThanOrEqual(last);
      last = n;
    }
    expect(scannedBy(20, 46)).toBe(46);
    expect(scannedBy(0, 46)).toBe(0);
  });

  it("draw every study, wide and tall, from the first moment to the last", () => {
    const theme: Theme = {
      paper: "#ffffff",
      paperRaised: "#f5f6f7",
      paperSunken: "#ebedef",
      ink: "#222222",
      inkSoft: "#6e6e73",
      inkFaint: "#8e8e93",
      line: "#dcdfe2",
      forest: "#7fff00",
      forestDeep: "#6ee000",
      slate: "#4b5563",
      clay: "#c8271b",
      stage: "#222222",
      groups: ["#7fff00", "#b4ff7a", "#eab308", "#e0f2fe", "#ede9fe", "#ffedd5"],
      sans: "Inter",
      mono: "JetBrains Mono",
    };
    const drawn: string[] = [];
    const gradient = { addColorStop() {} };
    const ctx = new Proxy({} as Record<string, unknown>, {
      get(target, key) {
        if (key in target) return target[key as string];
        if (key === "measureText") return (s: string) => ({ width: s.length * 7 });
        if (key === "createLinearGradient" || key === "createRadialGradient") return () => gradient;
        if (key === "fillText") return (s: string) => drawn.push(s);
        return () => {};
      },
      set(target, key, value) {
        target[key as string] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const withBriefs = variationFacts({ name: "Brightpage", ads: batch, briefs: [brief(1, "ad-3")], cost: 0.2, costUnknown: false }).facts;
    const nothing = variationFacts({ name: "Empty", ads: [], briefs: [], cost: null, costUnknown: false }).facts;
    for (const facts of [withBriefs, nothing])
      for (const variant of ["reference", "control", "flow", "scanner"] as Variant[])
        for (const portrait of [false, true])
          for (const elapsed of [0, 0.5, 9, 19.99, 20])
            expect(() => paintVariation(ctx, 960, 640, { variant, portrait, elapsed, duration: 20 }, theme, emptyLibrary, facts)).not.toThrow();
    // What they write is the batch's: its creator, its ads and its briefs.
    expect(drawn).toContain("Brightpage / ad research");
    expect(drawn).toContain("From 20 ads");
    expect(drawn.some((s) => s.startsWith("BRIEF 01 / BRIEF TITLE 1"))).toBe(true);
    expect(drawn).toContain("NO BRIEFS YET");
    expect(drawn).not.toContain("SIMULATION");
    expect(drawn).not.toContain("ILLUSTRATIVE PATTERNS");
  });
});

describe("the page", () => {
  const PAGE = "src/app/admin/ad-researcher/variations";
  const files = (readdirSync(path.join(ROOT, PAGE)) as string[]).map((f) => `${PAGE}/${f}`);
  const research = source("src/app/admin/ad-researcher/ad-researcher-view.tsx");

  it("is linked from the research page, beside the studio and the clean view, which stay", () => {
    expect(research).toContain("Recording studio ↗");
    expect(research).toContain("Clean view ↗");
    expect(research).toContain("<LookPicker look={look}");
    expect(research).toContain("href={run ? `/admin/ad-researcher/variations?run=${run.id}` : \"/admin/ad-researcher/variations\"}");
    expect(research.indexOf("Recording studio ↗")).toBeLessThan(research.indexOf("Variations ↗"));
  });

  it("calls no provider and changes nothing: it reads the batch and plays it", () => {
    for (const file of [...files, "src/lib/ad-researcher/variations.ts", "src/lib/ad-researcher/variations-paint.ts", "src/lib/ad-researcher/replay.ts"]) {
      const text = source(file);
      expect(text, file).not.toMatch(/from "@\/lib\/ad-researcher\/(providers|claude|worker|kick|evidence)"|from "\.\.\/actions"|\bfetch\(/);
      // The database is only read: nothing is written, removed or run there.
      expect(text, file).not.toMatch(/\.(insert|update|upsert|rpc)\(|\.from\([^)]*\)\s*\.delete\(/);
      expect(text, file).not.toMatch(/process\.env/);
    }
    // The studio's player stays in the studio.
    for (const file of files) expect(source(file), file).not.toMatch(/stage-player|StagePlayer|MediaRecorder|captureStream/);
  });

  it("plays with Space, starts again with R and hides its controls with C", () => {
    for (const file of [`${PAGE}/variation-player.tsx`, `${PAGE}/replay-run.tsx`]) {
      const text = source(file);
      expect(text, file).toMatch(/e\.code === "Space"/);
      expect(text, file).toMatch(/key === "r"/);
      expect(text, file).toMatch(/key === "c"/);
    }
    // It reads the local store, and nothing else: no sign-in, no hosted database.
    expect(source(`${PAGE}/page.tsx`)).toContain('import { builtInKind, createClient } from "@/lib/local-db";');
  });
});
