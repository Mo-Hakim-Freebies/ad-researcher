// Ad Researcher · the recording studio's animation, painted onto a stand-in
// canvas that records every call: each look and framing draws without error,
// says Ad Researcher, and stays deterministic for a given moment. And the
// clock behind it: a run that starts from rest, eases to a stop, and counts
// each ad once as it crosses the scoring edge.
import { describe, expect, it } from "vitest";
import {
  LOOKS,
  RECORDS,
  crossingTime,
  emptyLibrary,
  imageIndex,
  paint,
  runTime,
  scannedAt,
  stageSize,
  wallTravel,
  withAlpha,
  type Library,
  type Look,
  type Theme,
} from "@/lib/ad-researcher/motion";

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
  stage: "#0d0d0d",
  groups: ["#7fff00", "#b4ff7a", "#eab308", "#e0f2fe", "#ede9fe", "#ffedd5"],
  sans: "Inter, sans-serif",
  mono: "JetBrains Mono, monospace",
};

/** A 2D context that keeps what was drawn: every text and fill, and the colours they were drawn in. */
function recorder() {
  const texts: string[] = [];
  const colours = new Set<string>();
  let fills = 0;
  const noop = () => {};
  const ctx = {
    fillStyle: "" as unknown,
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    textBaseline: "alphabetic",
    setTransform: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    rect: noop,
    roundRect: noop,
    clip: noop,
    arc: noop,
    fill() {
      fills++;
      if (typeof ctx.fillStyle === "string") colours.add(ctx.fillStyle);
    },
    stroke: noop,
    moveTo: noop,
    lineTo: noop,
    setLineDash: noop,
    translate: noop,
    rotate: noop,
    fillRect() {
      fills++;
      if (typeof ctx.fillStyle === "string") colours.add(ctx.fillStyle);
    },
    fillText(s: string) {
      texts.push(s);
    },
    measureText: (s: string) => ({ width: s.length * 9 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, colours, fills: () => fills };
}

/** A library with pictures: it says which were asked for and drawn. */
function pictures(size: number) {
  const drawn: number[] = [];
  const lib: Library = {
    size,
    draw: (_ctx, n) => {
      drawn.push(n);
      return true;
    },
    request() {},
    frame() {},
    idle: () => true,
  };
  return { lib, drawn };
}

function frame(look: Look, portrait: boolean, elapsed: number, lib: Library = pictures(96).lib, duration = 20) {
  const r = recorder();
  const { W, H } = stageSize(look, portrait);
  paint(r.ctx, W, H, { look, portrait, elapsed, duration }, theme, lib);
  return r;
}

describe("the recording studio's animation", () => {
  it("draws every look, wide and portrait, at the start, middle and end, at every length", () => {
    for (const { key, portrait } of LOOKS)
      for (const p of portrait ? [false, true] : [false])
        for (const duration of [20, 40, 80])
          for (const t of [0, 0.5, 9.3, duration - 1, duration, duration + 5]) {
            const r = frame(key, p, t, undefined, duration);
            // The very first frame is an empty desk: the stage and its headings, before anything is dealt onto it.
            expect(r.fills()).toBeGreaterThan(t === 0 ? 8 : 20);
            expect(r.texts.length).toBeGreaterThan(10);
          }
  });

  it("says Ad Researcher, is honest that it's a simulation, and never shows an old name or Meta's logo", () => {
    for (const { key } of LOOKS) {
      const all = frame(key, false, 9).texts.join(" | ");
      expect(all).toContain("Ad Researcher");
      expect(all).toMatch(/simulat/i);
      expect(all).not.toMatch(/ad[\s_-]?lab|pattern lab|artem|jev for meta|jev \/ ad research|meta ads(?! library)/i);
      // Nothing on the stage is called a demo any more: the cost is an estimate, the pictures are creatives.
      expect(all).not.toMatch(/demo cost|demo creative|illustrative creative/i);
    }
    // The light look names its data source in words, not with a logo.
    expect(frame("reference", false, 9).texts).toContain("Meta Ad Library");
  });

  it("says when there are no pictures yet, and that the pictures are creatives when there are", () => {
    expect(frame("control", false, 9, emptyLibrary).texts.join(" ")).toContain("NO IMAGES YET · SIMULATED LABELS, DATES & SCORES");
    expect(frame("control", false, 9).texts.join(" ")).toContain("CREATIVE IMAGES · SIMULATED LABELS, DATES & SCORES");
  });

  it("draws the batch's pictures where it has them, and empty frames where it has none", () => {
    for (const { key } of LOOKS) {
      const { lib, drawn } = pictures(96);
      frame(key, false, 9, lib);
      expect(drawn.length, key).toBeGreaterThan(20);
      // No pictures: every look still draws, on empty frames.
      expect(frame(key, false, 9, emptyLibrary).fills(), key).toBeGreaterThan(40);
    }
  });

  it("is a pure function of the clock: the same moment draws the same frame", () => {
    for (const { key } of LOOKS) expect(frame(key, false, 7.25).texts).toEqual(frame(key, false, 7.25).texts);
    expect(frame("flow", false, 3).texts).not.toEqual(frame("flow", false, 12).texts);
    // Past the end is the end: the clip holds its last frame.
    for (const { key } of LOOKS) expect(frame(key, false, 25).texts).toEqual(frame(key, false, 20).texts);
  });

  it("the dark looks stand on the stage's own colour, and the light look on the app's paper", () => {
    for (const key of ["control", "flow", "scanner"] as const) expect(frame(key, false, 9).colours).toContain(theme.stage);
    const light = frame("reference", false, 9).colours;
    expect(light).toContain(theme.paperRaised);
    expect(light).not.toContain(theme.stage);
  });

  it("opens on an empty desk and closes with the work done", () => {
    const opening = frame("reference", false, 0).texts.join(" | ");
    expect(opening).toContain("Simulated run · 0.0s elapsed · $0.00 estimated cost");
    const scanned = scannedAt(20, 20);
    expect(frame("reference", false, 20).texts.join(" | ")).toContain(`Simulated run · 20.0s elapsed · $${(scanned * 0.0004).toFixed(2)} estimated cost`);
    // Under the lens reads a whole number of creatives: the last one is finished, all seven decisions made.
    const lens = frame("scanner", false, 20).texts;
    expect(lens).toContain("07 / 07");
    expect(lens).toContain("7 / 7");
    expect(frame("scanner", false, 0.2).texts).toContain("0 / 7");
  });
});

describe("the studio's clock", () => {
  it("starts from rest, runs evenly, and eases to a stop as the clip ends", () => {
    for (const duration of [20, 40, 80]) {
      expect(runTime(0, duration)).toBe(0);
      let prev = 0;
      for (let t = 0.05; t <= duration + 1e-9; t += 0.05) {
        const now = runTime(t, duration);
        expect(now).toBeGreaterThanOrEqual(prev);
        prev = now;
      }
      // Slow off the mark, and all but still at the end.
      expect(runTime(0.1, duration)).toBeLessThan(0.01);
      expect(runTime(duration, duration) - runTime(duration - 0.05, duration)).toBeLessThan(0.002);
      // An even second in the middle.
      expect(runTime(duration / 2 + 1, duration) - runTime(duration / 2, duration)).toBeCloseTo(1, 9);
      // Past either end the clock holds.
      expect(runTime(-3, duration)).toBe(0);
      expect(runTime(duration + 9, duration)).toBe(runTime(duration, duration));
    }
  });

  it("counts ads crossing the scoring edge one at a time, never backwards, never past what a run reads", () => {
    for (const duration of [20, 40, 80]) {
      expect(scannedAt(0, duration)).toBe(0);
      let prev = 0;
      for (let t = 0.02; t <= duration; t += 0.02) {
        const now = scannedAt(t, duration);
        expect(now).toBeGreaterThanOrEqual(prev);
        expect(now - prev).toBeLessThanOrEqual(1);
        prev = now;
      }
      expect(prev).toBeGreaterThan(duration * 12);
      expect(prev).toBeLessThanOrEqual(RECORDS);
    }
    expect(wallTravel(1, 20)).toBeGreaterThan(wallTravel(0.5, 20));
  });

  it("knows the moment each ad is scanned: its spark leaves the edge exactly then", () => {
    const last = scannedAt(20, 20);
    for (const i of [0, 1, 2, 17, 100, last - 1]) {
      const at = crossingTime(i, 20);
      expect(scannedAt(at + 0.002, 20)).toBeGreaterThanOrEqual(i + 1);
      expect(scannedAt(at - 0.002, 20)).toBeLessThanOrEqual(i);
    }
    // An ad the clip ends before reaching is never scanned.
    expect(crossingTime(last + 5, 20)).toBe(Infinity);
  });

  it("sizes the stage per look and framing", () => {
    expect(stageSize("reference", true)).toEqual({ W: 2048, H: 1128 });
    expect(stageSize("control", false)).toEqual({ W: 1440, H: 1000 });
    expect(stageSize("flow", true)).toEqual({ W: 1080, H: 1350 });
  });

  it("gives every picture its turn, whatever the batch's size", () => {
    // 37, 74 and 111 share a factor with the usual step through the pictures; a batch that size once showed one or two of them.
    for (const total of [1, 2, 3, 16, 37, 40, 53, 74, 77, 97, 111, 148, 600]) {
      const seen = new Set(Array.from({ length: total }, (_, n) => imageIndex(n, total)));
      expect(seen.size, `a batch of ${total}`).toBe(total);
    }
    expect(imageIndex(-3, 40)).toBeGreaterThanOrEqual(0);
    expect(imageIndex(5, 0)).toBe(0);
    // Neighbouring slots show different pictures.
    expect(imageIndex(0, 97)).not.toBe(imageIndex(1, 97));
  });

  it("adds transparency to a token", () => {
    expect(withAlpha("#7fff00", 0.5)).toBe("rgba(127, 255, 0, 0.5)");
    expect(withAlpha("#fff", 0.25)).toBe("rgba(255, 255, 255, 0.25)");
    expect(withAlpha("rgb(1, 2, 3)", 0.5)).toBe("rgb(1, 2, 3)");
  });
});
