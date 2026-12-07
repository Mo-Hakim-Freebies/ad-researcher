/**
 * Ad Researcher · the recording studio's animation.
 *
 * Four looks drawn on one canvas from a single playback clock, so pausing,
 * scrubbing and recording all show the same frame for the same moment. The
 * pictures are real (a batch's prepared frames); every count, label, date and
 * score on screen is simulated. Nothing here calls a paid provider.
 *
 * Each look tells the same three beats in its own way: the creatives are read,
 * what's read becomes a point on the map, and the patterns become briefs. The
 * hand-offs are drawn, so the eye can follow one ad from the wall to the map:
 * a tile crosses the reading line, a spark or the picture itself flies to its
 * place, and lands with a ring. A run opens on an empty desk that fills, and
 * closes by easing to a stop with each step ticked off.
 *
 * Colours come from the app's tokens and fonts from the page (readTheme),
 * so the brand lives in globals.css, not here.
 */

export type Look = "reference" | "control" | "flow" | "scanner";

export const LOOKS: { key: Look; num: string; name: string; blurb: string; portrait: boolean }[] = [
  { key: "reference", num: "01", name: "Light", blurb: "Three columns on white: scan the library, classify, write briefs.", portrait: false },
  { key: "control", num: "02", name: "Control room", blurb: "A continuous image feed, a calm graph and briefs arriving.", portrait: true },
  { key: "flow", num: "03", name: "Creative stream", blurb: "Watch the images leave the wall and settle onto the map.", portrait: true },
  { key: "scanner", num: "04", name: "Under the lens", blurb: "Big creatives, visible classifications, a map building underneath.", portrait: true },
];

export const LENGTHS = [20, 40, 80] as const;
export const SPEEDS = [1, 1.5, 2, 3] as const;

/** The canvas's drawing size. The light look is wide only. */
export function stageSize(look: Look, portrait: boolean): { W: number; H: number } {
  if (look === "reference") return { W: 2048, H: 1128 };
  return portrait ? { W: 1080, H: 1350 } : { W: 1440, H: 1000 };
}

/**
 * How many pictures a stage is handed at most: enough for a long wall. The
 * player keeps only a couple of hundred loaded at once.
 */
export const STAGE_PICTURES = 600;

/** How many records a run pretends to read. The stage is a simulation whatever pictures it shows, and says so. */
export const RECORDS = 1599;

/* ————————————————————————————— the brand, read from the page */

export type Theme = {
  paper: string;
  paperRaised: string;
  paperSunken: string;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  line: string;
  forest: string;
  forestDeep: string;
  slate: string;
  clay: string;
  /** The dark looks' stage: deeper than the ink, so the pictures and the lime carry. */
  stage: string;
  /** Six colours that tell pattern families apart on the dark looks. */
  groups: string[];
  sans: string;
  mono: string;
};

/** The tokens from globals.css and the page's own fonts. Browser only. */
export function readTheme(root: HTMLElement, monoProbe: HTMLElement): Theme {
  const css = getComputedStyle(root);
  const v = (name: string) => css.getPropertyValue(`--${name}`).trim();
  return {
    paper: v("paper"),
    paperRaised: v("paper-raised"),
    paperSunken: v("paper-sunken"),
    ink: v("ink"),
    inkSoft: v("ink-soft"),
    inkFaint: v("ink-faint"),
    line: v("line"),
    forest: v("forest"),
    forestDeep: v("forest-deep"),
    slate: v("slate"),
    clay: v("clay"),
    stage: v("ad-stage") || v("ink"),
    groups: [v("forest"), v("forest-soft"), v("dot-amber"), v("level-step-tint"), v("phase-lead-gen-tint"), v("phase-traffic-tint")],
    sans: getComputedStyle(document.body).fontFamily,
    mono: getComputedStyle(monoProbe).fontFamily,
  };
}

/** A token with transparency: "#rrggbb" (or "#rgb") at alpha a. */
export function withAlpha(color: string, a: number): string {
  const hex = color.trim().replace(/^#/, "");
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return color;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, a))})`;
}

/* ————————————————————————————— the images */

type Ctx = CanvasRenderingContext2D;

export type Library = {
  /** How many different pictures it holds. With none, the tiles are drawn as empty frames. */
  size: number;
  /** Draws picture n over the box (it may spill: the caller clips); false while it isn't loaded yet. */
  draw(ctx: Ctx, n: number, x: number, y: number, w: number, h: number): boolean;
  /** Asks for picture n ahead of time. */
  request(n: number): void;
  /** Called once per frame, to age the cache. */
  frame(): void;
  /** Nothing waiting to load. */
  idle(): boolean;
};

/** No pictures: every tile is an empty frame. What the stage shows before any batch has been analysed. */
export const emptyLibrary: Library = { size: 0, draw: () => false, request() {}, frame() {}, idle: () => true };

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/**
 * Which picture a slot shows: a fixed shuffle, so neighbours differ. The step
 * through the pictures shares no factor with how many there are, so every
 * picture gets its turn whatever the batch's size.
 */
export function imageIndex(n: number, total: number): number {
  if (total <= 1) return 0;
  let step = 37 % total || 1;
  while (gcd(step, total) !== 1) step++;
  return (((Math.floor(n) * step) % total) + total) % total;
}

/**
 * A batch's prepared frames, loaded six at a time and kept in a small cache
 * (about 220 images), so a long wall never holds every image at once.
 * crossOrigin keeps the canvas recordable.
 *
 * A picture that's on the stage now goes to the front of the line, ahead of
 * the ones asked for in advance: after a jump along the clip or a change of
 * look, what's on screen is what arrives first.
 */
export function urlLibrary(urls: string[], onLoad: () => void): Library {
  const total = urls.length;
  const cache = new Map<number, { img: HTMLImageElement; used: number }>();
  /** Waiting their turn, next first; and on their way. */
  const jobs: number[] = [];
  const loading = new Set<number>();
  let tick = 0;
  const pump = () => {
    while (loading.size < 6 && jobs.length) {
      const i = jobs.shift()!;
      loading.add(i);
      const img = new Image();
      img.decoding = "async";
      img.crossOrigin = "anonymous";
      img.src = urls[i];
      img
        .decode()
        .then(() => {
          cache.set(i, { img, used: tick });
          if (cache.size > 260) {
            const oldest = [...cache].sort((a, b) => a[1].used - b[1].used);
            const excess = cache.size - 220;
            for (let k = 0; k < excess; k++) cache.delete(oldest[k][0]);
          }
          onLoad();
        })
        .catch(() => {})
        .finally(() => {
          loading.delete(i);
          pump();
        });
    }
  };
  /** Ask for picture i: `now` when it's being drawn this frame, otherwise for later. */
  const want = (i: number, now: boolean) => {
    const hit = cache.get(i);
    if (hit) {
      hit.used = tick;
      return;
    }
    if (loading.has(i)) return;
    const at = jobs.indexOf(i);
    if (at >= 0) {
      if (!now || at === 0) return;
      jobs.splice(at, 1);
      jobs.unshift(i);
      return;
    }
    if (now) jobs.unshift(i);
    else jobs.push(i);
    pump();
  };
  return {
    size: total,
    request: (n) => {
      if (total) want(imageIndex(n, total), false);
    },
    frame: () => void tick++,
    idle: () => !loading.size && !jobs.length,
    draw(ctx, n, x, y, w, h) {
      if (!total) return false;
      const i = imageIndex(n, total);
      const hit = cache.get(i);
      if (!hit) {
        want(i, true);
        return false;
      }
      hit.used = tick;
      const { img } = hit,
        scale = Math.max(w / img.width, h / img.height);
      ctx.drawImage(img, x + (w - img.width * scale) / 2, y + (h - img.height * scale) / 2, img.width * scale, img.height * scale);
      return true;
    },
  };
}

/** The images every look shows first, so playback starts with them loaded. */
export function warmUp(lib: Library, look: Look) {
  for (let i = 0; i < 110; i++) lib.request(i);
  for (let i = 150; i < 240; i += 3) lib.request(i);
  if (look === "reference")
    for (let row = 0; row < 6; row++) for (let ahead = 0; ahead < 9; ahead++) lib.request(45 + row * 139 + ahead);
}

/* ————————————————————————————— shared maths */

export const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
/** Fast out of the gate, gentle into place. */
export const ease = (n: number) => 1 - Math.pow(1 - clamp(n), 3);
export const smooth = (n: number) => {
  const c = clamp(n);
  return c * c * (3 - 2 * c);
};
const easeInOut = (n: number) => {
  const c = clamp(n);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
/** Lands a touch past its place and settles back: for things that pop in. */
const easeOutBack = (n: number) => {
  const c = clamp(n) - 1;
  return 1 + 2.70158 * c * c * c + 1.70158 * c * c;
};
const mix = (a: number, b: number, q: number) => a + (b - a) * q;
/** How far through a window the clock is: 0 before `from`, 1 once `length` has passed. */
const span = (now: number, from: number, length: number) => clamp((now - from) / length);
/** A repeatable pseudo-random number in [0, 1) for seed n. */
export const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
/** Seconds the moving parts take to reach full speed, and to come to rest at the end. */
const RAMP_IN = 1.2;
const RAMP_OUT = 2.2;
/**
 * Time as the moving parts feel it. Everything that scrolls starts from rest,
 * runs at an even pace, and eases to a stop as the clip ends, so a recording
 * opens and closes on a still frame instead of being cut off mid-flight.
 */
export function runTime(t: number, duration: number): number {
  const u = clamp(t, 0, duration),
    a = Math.min(RAMP_IN, duration / 4),
    b = Math.min(RAMP_OUT, duration / 3);
  if (u < a) return (u * u) / (2 * a);
  const out = u - (duration - b);
  if (out <= 0) return u - a / 2;
  return duration - b - a / 2 + out - (out * out) / (2 * b);
}

/** The light look's wall: how far it has travelled after t seconds of a clip that long. */
const WALL_STEP = 130;
export function wallTravel(t: number, duration: number) {
  const r = runTime(t, duration);
  return 520 * r + 40 * (1 - Math.cos(r * 2));
}
/** A tile crosses the scoring edge every quarter step, its four rows taking turns. */
const CROSSING = WALL_STEP / 4;
const FIRST_CROSSING = 1.5;
/** The scan count as a moving figure: its whole part is the ads scanned, the rest how near the next one is. */
export function scanValue(travel: number) {
  const v = travel < FIRST_CROSSING ? travel / FIRST_CROSSING : 1 + (travel - FIRST_CROSSING) / CROSSING;
  return Math.min(RECORDS, Math.max(0, v));
}
/** Tiles that have crossed the scoring edge by time t: the light look's "ads scanned". */
export function scannedAt(t: number, duration: number) {
  return Math.floor(scanValue(wallTravel(Math.max(0, t), duration)) + 1e-9);
}
/** When ad number i (from 0) crosses the scoring edge; never, if the clip ends first. */
export function crossingTime(i: number, duration: number) {
  const target = FIRST_CROSSING + i * CROSSING;
  if (wallTravel(duration, duration) < target) return Infinity;
  let lo = 0,
    hi = duration;
  for (let k = 0; k < 26; k++) {
    const mid = (lo + hi) / 2;
    if (wallTravel(mid, duration) < target) lo = mid;
    else hi = mid;
  }
  return hi;
}
/** Which of the wall's four rows ad number i is in. */
const CROSSING_ROWS = [0, 3, 2, 1];

/** The light look's map: where each ad lands, as shares of its width and height. Past a third of the way across is 60+ days. */
const LONG_FROM = 180 / 563;
const PLACES = Array.from({ length: RECORDS }, (_, i) => {
  const x = Math.pow(rnd(i + 510), 2.1);
  return { x, y: i % 9 === 0 ? 0.135 : Math.pow(rnd(i + 2100), x > LONG_FROM ? 1.5 : 2.6), size: rnd(i + 300) * 2.5 };
});

/** The dark looks' map: where each of its 220 points lands and when it appears. */
const POINTS = Array.from({ length: 220 }, (_, i) => ({
  x: 0.03 + Math.pow(rnd(i + 1), 0.78) * 0.94,
  y: 0.03 + Math.pow(rnd(i + 490), 2) * 0.9,
  birth: 0.015 + (i / 220) * 0.86,
  group: i % 6,
  n: 150 + i * 3,
}));

const NAMES = ["Problem → solution", "Show the product", "Customer proof", "The comparison", "Make an offer", "A fresh perspective"];
const HOOKS = [
  "Start with the problem.",
  "Show it. Then explain it.",
  "Let the customer open.",
  "Make the difference visible.",
  "One offer. One next step.",
  "Challenge the default.",
];
const SHARES = [0.86, 0.77, 0.71, 0.63, 0.58, 0.49];
/** Letters a second, when a line is being written. */
export const TYPING = 34;

/*
 * Timings the research page shares. It has no stage, but what moves on it
 * (live-stage.tsx) moves by these, so it moves as the stage does.
 */
/** A tile is dealt onto the desk as a run opens: after a wait of its own, of up to `within` seconds, and over `takes`. */
export const DEAL = { after: 0.05, within: 0.5, takes: 0.5 } as const;
/** The close: each step is ticked off in turn over the last second and a half, each tick taking `takes` to draw. */
export const CLOSE = { last: 1.5, apart: 0.22, takes: 0.45 } as const;
/** A counter's digit rolls into its next one over this long. */
export const ROLL = 0.22;
/** How long a creative is in flight from where it's read to its place on the map: as a spark, as its picture, and on the light stage. */
export const FLIGHTS = { spark: 0.8, picture: 1.15, light: 0.7 } as const;
/** How it lands: a ring that widens and fades over `ring` seconds, and its dot coming up over `pop`. */
export const LANDING = { ring: 0.7, pop: 0.45 } as const;
/**
 * A card being written: it rises into place over `rises` seconds, its line starts to be typed `waits` after it began
 * to, at `typing` letters a second, and each of its scores fills over `fills`, `apart` after the one before. The dark
 * stages write at one pace, the light stage at another.
 */
export const WRITING = {
  stage: { rises: 0.45, waits: 0.25, typing: TYPING, fills: 0.5, apart: 0.12 },
  light: { rises: 0.4, waits: 0.15, typing: 60, fills: 0.6, apart: 0.12 },
} as const;
/**
 * Under the lens: a creative is read for about `each` seconds. Its first decision starts to be typed `opens` of the
 * way through that, each of the others `apart` after the one before, and how sure it is fills in over `sure` seconds.
 * The frame it was taken from drops into the lens over the first `drops` of that time, and the line reads down it
 * from `reads` of the way in, for `sweeps` of it.
 */
export const LENS = { each: 2.8, opens: 0.14, apart: 0.085, sure: 0.45, drops: 0.3, reads: 0.1, sweeps: 0.62 } as const;
/**
 * What the lens "notices" on a creative as its line passes: three places, each a share of the picture (from its left
 * and its top, and of its width and its height), with a name. They are the stage's own and they're for show: nothing
 * has measured the creative, and they're the same three on every one.
 */
export const NOTICED = [
  { name: "HOOK", x: 0.08, y: 0.07, w: 0.6, h: 0.2 },
  { name: "SUBJECT", x: 0.2, y: 0.36, w: 0.62, h: 0.34 },
  { name: "CTA", x: 0.1, y: 0.79, w: 0.5, h: 0.13 },
] as const;
/**
 * How a noticed place is drawn. It's nudged sideways from one creative to the next, by up to `nudge` of the
 * picture's width. It comes up over `comes` of the line's sweep once the line has passed its middle, its four corners
 * (arms `arm` long) closing in from `from` pixels out. All three go over the last `over` of the turn, from `goes` of
 * the way through it. The line's wash, on what it has just passed, is `wash` pixels deep.
 */
export const NOTICING = { nudge: 0.08, comes: 0.1, goes: 0.93, over: 0.07, arm: 11, from: 8, wash: 70 } as const;
/** How far down a creative the lens's line has read, q of the way through its turn: from none of it to all. */
export const lensSweep = (q: number) => smooth(span(q, LENS.reads, LENS.sweeps));
/** How much of a noticed place shows then, from none to all of it. */
export const noticedAt = (place: { y: number; h: number }, q: number) =>
  q < LENS.reads ? 0 : ease((lensSweep(q) - (place.y + place.h / 2)) / NOTICING.comes) * (1 - span(q, NOTICING.goes, NOTICING.over));
/** How far sideways a noticed place is nudged on one creative (by its number), as a share of the picture's width. */
export const noticedNudge = (creative: number, i: number) => (rnd(creative * 7 + i) - 0.5) * NOTICING.nudge;

/** A point on the curve from a to b that bends through `via`. */
export const curveAt = (a: readonly number[], via: readonly number[], b: readonly number[], u: number) => {
  const v = 1 - u;
  return [v * v * a[0] + 2 * v * u * via[0] + u * u * b[0], v * v * a[1] + 2 * v * u * via[1] + u * u * b[1]] as const;
};
/** The stretch of that curve just behind a thing in flight, fading back to nothing. */
export function drawTrail(ctx: CanvasRenderingContext2D, a: readonly number[], via: readonly number[], b: readonly number[], u: number, color: string, strength: number, back = 0.34) {
  const steps = 9;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  for (let k = 0; k < steps; k++) {
    const u0 = Math.max(0, u - back * (1 - k / steps)),
      u1 = Math.max(0, u - back * (1 - (k + 1) / steps));
    if (u1 <= u0) continue;
    const from = curveAt(a, via, b, u0),
      to = curveAt(a, via, b, u1);
    ctx.globalAlpha = strength * ((k + 1) / steps) ** 2;
    ctx.lineWidth = 0.6 + 1.6 * ((k + 1) / steps);
    ctx.beginPath();
    ctx.moveTo(from[0], from[1]);
    ctx.lineTo(to[0], to[1]);
    ctx.stroke();
  }
  ctx.restore();
}
/** A dot, with an edge when one is given. */
export function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, edge?: string) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/* ————————————————————————————— the dark stage's backdrop */

/**
 * The dark looks' stage, before anything is on it: deep, lifted a little behind the
 * work so the edges fall away, with a breath of lime in one corner. It never changes
 * during a clip, and its two soft lights are the dearest thing on the stage to draw,
 * so it's painted once per canvas size and copied onto each frame after that.
 */
const backdrops = new Map<string, HTMLCanvasElement>();
function drawBackdrop(ctx: Ctx, w: number, h: number, theme: Theme) {
  ctx.fillStyle = theme.stage;
  ctx.fillRect(0, 0, w, h);
  if (typeof ctx.createRadialGradient !== "function") return;
  const light = (x: number, y: number, r: number, color: string, strength: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, withAlpha(color, strength));
    g.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  };
  light(w * 0.4, h * 0.42, Math.max(w, h) * 0.75, theme.paper, 0.05);
  light(w * 0.08, h * 0.1, Math.max(w, h) * 0.42, theme.forest, 0.035);
}
function backdrop(w: number, h: number, theme: Theme): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const key = `${w}x${h}|${theme.stage}|${theme.paper}|${theme.forest}`;
  const kept = backdrops.get(key);
  if (kept) return kept;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return null;
  drawBackdrop(ctx, w, h, theme);
  // A handful of sizes at most: the stage wide and tall, a recording's, the previews'.
  if (backdrops.size >= 8) backdrops.delete(backdrops.keys().next().value!);
  backdrops.set(key, canvas);
  return canvas;
}

/** A label cut to fit its chip, remembered: the same few are drawn on every frame. */
const fitted = new Map<string, string>();

/* ————————————————————————————— the painter */

export type Scene = {
  look: Look;
  portrait: boolean;
  elapsed: number;
  duration: number;
  /** One frame to be looked at, not played: a preview card. Its counters are drawn at rest, never caught mid-turn. */
  still?: boolean;
};

/** Draws one frame of the scene. The canvas maps the stage's size onto its pixels. */
export function paint(ctx: Ctx, canvasW: number, canvasH: number, scene: Scene, theme: Theme, lib: Library) {
  const { look, duration } = scene;
  const portrait = look !== "reference" && scene.portrait;
  const { W, H } = stageSize(look, portrait);
  const t = clamp(scene.elapsed, 0, duration);
  /** How far through the clip the clock is, and how far through its work the run is. */
  const p = clamp(t / duration);
  const run = runTime(t, duration);
  const done = run / runTime(duration, duration);
  /** The close: each step is ticked off in turn over the last second and a half. */
  const closing = (order: number) => ease(span(t, duration - CLOSE.last + order * CLOSE.apart, CLOSE.takes));
  lib.frame();
  ctx.setTransform(canvasW / W, 0, 0, canvasH / H, 0, 0);

  /* the dark looks' palette, all from tokens */
  const D = {
    bg: theme.stage,
    ink: theme.paper,
    soft: withAlpha(theme.paper, 0.66),
    muted: theme.inkFaint,
    accent: theme.forest,
    line: withAlpha(theme.paper, 0.12),
    tile: withAlpha(theme.paper, 0.06),
    tileStroke: withAlpha(theme.paper, 0.16),
    blank: withAlpha(theme.paper, 0.1),
    grid: withAlpha(theme.paper, 0.08),
    chip: withAlpha(theme.stage, 0.84),
    card: withAlpha(theme.paper, 0.045),
    cardTint: withAlpha(theme.forest, 0.028),
    cardStroke: withAlpha(theme.paper, 0.13),
    track: withAlpha(theme.paper, 0.12),
    groups: theme.groups,
  };
  let tileBg = D.tile,
    blankInk = D.blank;

  /* ————— primitives ————— */
  const font = (size: number, weight: number, mono: boolean) => `${weight} ${size}px ${mono ? theme.mono : theme.sans}`;
  const path = (x: number, y: number, w: number, h: number, r = 0) => {
    ctx.beginPath();
    if (r > 0 && typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2)));
    else ctx.rect(x, y, w, h);
  };
  const rect = (x: number, y: number, w: number, h: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  /** A filled box with rounded corners. */
  const box = (x: number, y: number, w: number, h: number, r: number, color: string | CanvasGradient) => {
    if (w <= 0 || h <= 0) return;
    path(x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const stroke = (x: number, y: number, w: number, h: number, color: string, width = 1, r = 0) => {
    if (w <= width || h <= width) return;
    path(x + width / 2, y + width / 2, w - width, h - width, Math.max(0, r - width / 2));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  const text = (s: string | number, x: number, y: number, size = 14, color = D.ink, weight = 400, mono = false) => {
    ctx.fillStyle = color;
    ctx.font = font(size, weight, mono);
    ctx.textBaseline = "alphabetic";
    ctx.fillText(String(s), x, y);
  };
  const measure = (s: string, size: number, weight: number, mono = false) => {
    ctx.font = font(size, weight, mono);
    return ctx.measureText(s).width;
  };
  const textRight = (s: string, right: number, y: number, size: number, color: string, weight = 400, mono = false) =>
    text(s, right - measure(s, size, weight, mono), y, size, color, weight, mono);
  const rule = (x: number, y: number, w: number, color = D.line) => rect(x, y, w, 1, color);
  /** A sentence broken into the lines that fit a width. */
  const lines = (s: string, width: number, size: number, weight: number, max = 3) => {
    const out: string[] = [];
    let line = "";
    for (const word of s.split(" ")) {
      const next = line ? line + " " + word : word;
      if (measure(next, size, weight) > width && line) {
        out.push(line);
        line = word;
        if (out.length >= max) return out;
      } else line = next;
    }
    out.push(line);
    return out;
  };
  /**
   * Lines of text, of which only the first `shown` letters are written yet. The lines are
   * broken from the whole sentence, so no word changes line while it's typed. Returns where
   * the writing has got to, for a caret.
   */
  const write = (s: string, x: number, y: number, width: number, size: number, color: string, weight: number, max = 3, shown = Infinity) => {
    let left = shown,
      row = 0,
      end = { x, y };
    for (const line of lines(s, width, size, weight, max)) {
      if (left <= 0) break;
      const part = line.slice(0, Math.max(0, Math.floor(left)));
      text(part, x, y + row * size * 1.32, size, color, weight);
      end = { x: x + measure(part, size, weight), y: y + row * size * 1.32 };
      left -= line.length + 1;
      row++;
    }
    return end;
  };
  const dot = (x: number, y: number, r: number, color: string, edge?: string) => drawDot(ctx, x, y, r, color, edge);
  /** A ring: what a point leaves behind where it lands. */
  const ring = (x: number, y: number, r: number, color: string, alpha: number, width = 1.5) => {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
  };
  /** A soft light: a colour fading to nothing from a centre. */
  const glow = (x: number, y: number, r: number, color: string, strength: number) => {
    if (strength <= 0 || typeof ctx.createRadialGradient !== "function") return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, withAlpha(color, strength));
    g.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  /** Something drawn at less than full strength, and perhaps moved. */
  const faded = (alpha: number, draw: () => void, dx = 0, dy = 0) => {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= clamp(alpha);
    if (dx || dy) ctx.translate(dx, dy);
    draw();
    ctx.restore();
  };
  /** A tick, drawn as far as `amount` of its stroke. */
  const tick = (x: number, y: number, size: number, color: string, amount: number, width = 2.5) => {
    if (amount <= 0) return;
    const a = [x - size * 0.5, y],
      b = [x - size * 0.12, y + size * 0.38],
      c = [x + size * 0.55, y - size * 0.42];
    const first = clamp(amount / 0.4),
      second = clamp((amount - 0.4) / 0.6);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(mix(a[0], b[0], first), mix(a[1], b[1], first));
    if (second > 0) ctx.lineTo(mix(b[0], c[0], second), mix(b[1], c[1], second));
    ctx.stroke();
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
  };
  /** An empty frame, where a picture would be: a headline, a line and a button, as blocks. */
  const emptyFrame = (n: number, x: number, y: number, w: number, h: number) => {
    const u = Math.min(w, h);
    if (u < 30) return;
    box(x + w * 0.14, y + h * 0.16, w * (0.4 + rnd(n) * 0.3), Math.max(3, u * 0.075), 2, blankInk);
    box(x + w * 0.14, y + h * 0.16 + u * 0.14, w * (0.26 + rnd(n + 7) * 0.3), Math.max(2, u * 0.05), 2, blankInk);
    box(x + w * 0.14, y + h * 0.8, w * 0.36, Math.max(4, u * 0.1), u, blankInk);
  };
  /** Picture n, cropped to a box. `zoom` draws it larger than the box, for a slow push in. */
  const art = (n: number, x: number, y: number, w: number, h: number, o: { alpha?: number; r?: number; zoom?: number } = {}) => {
    const { alpha = 1, r = 0, zoom = 1 } = o;
    if (alpha <= 0 || w <= 0 || h <= 0) return;
    ctx.save();
    ctx.globalAlpha *= clamp(alpha);
    path(x, y, w, h, r);
    ctx.clip();
    rect(x, y, w, h, tileBg);
    const zw = w * zoom,
      zh = h * zoom;
    // A picture still on its way is a plain tile for a moment; with no pictures at all, the tile is an empty frame.
    if (!lib.draw(ctx, n, x - (zw - w) / 2, y - (zh - h) / 2, zw, zh) && !lib.size) emptyFrame(n, x, y, w, h);
    ctx.restore();
  };
  /**
   * A figure that turns over like a counter's. `at(ahead)` is the whole number it shows
   * that many seconds from now. Each digit sits in a cell of one width, so nothing jitters;
   * a digit about to change rolls into its next one over the fifth of a second before it
   * does, and one that changes faster than that simply changes. Returns the width.
   */
  const odometer = (
    at: (ahead: number) => number,
    x: number,
    y: number,
    size: number,
    color: string,
    weight = 600,
    o: { decimals?: number; prefix?: string; right?: boolean } = {},
  ) => {
    const { decimals = 0, prefix = "", right = false } = o;
    const whole = (ahead: number) => Math.max(0, Math.round(at(ahead)));
    // The window ahead, in four parts: a digit that changes in just one of them is about to roll.
    const ahead = [0, 0.25, 0.5, 0.75, 1].map((part) => whole(part * ROLL));
    const digits = String(ahead[0]).padStart(decimals + 1, "0");
    ctx.font = font(size, weight, false);
    ctx.fillStyle = color;
    ctx.textBaseline = "alphabetic";
    const cell = ctx.measureText("0").width,
      comma = ctx.measureText(",").width,
      point = ctx.measureText(".").width,
      lead = prefix ? ctx.measureText(prefix).width : 0;
    const pieces: { ch: string; w: number; place: number | null }[] = [];
    for (let k = 0; k < digits.length; k++) {
      const place = digits.length - 1 - k;
      pieces.push({ ch: digits[k], w: cell, place });
      if (decimals > 0 && place === decimals) pieces.push({ ch: ".", w: point, place: null });
      else if (place > decimals && (place - decimals) % 3 === 0) pieces.push({ ch: ",", w: comma, place: null });
    }
    const width = lead + pieces.reduce((sum, piece) => sum + piece.w, 0);
    let cx = right ? x - width : x;
    if (prefix) {
      ctx.fillText(prefix, cx, y);
      cx += lead;
    }
    const drop = size * 1.08;
    for (const piece of pieces) {
      if (piece.place === null) {
        ctx.fillText(piece.ch, cx, y);
        cx += piece.w;
        continue;
      }
      const unit = Math.pow(10, piece.place),
        shown = ahead.map((v) => Math.floor(v / unit)),
        changes = shown.reduce((n, v, j) => n + (j > 0 && v !== shown[j - 1] ? 1 : 0), 0);
      let turning = 0,
        next = piece.ch;
      if (changes === 1 && !scene.still) {
        // Find the moment it changes, to roll right up to it.
        const j = shown.findIndex((v, k) => k > 0 && v !== shown[k - 1]);
        let lo = ((j - 1) / 4) * ROLL,
          hi = (j / 4) * ROLL;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) / 2;
          if (Math.floor(whole(mid) / unit) === shown[0]) lo = mid;
          else hi = mid;
        }
        turning = easeInOut(1 - hi / ROLL);
        next = String(shown[j] % 10);
      }
      const dw = ctx.measureText(piece.ch).width;
      if (turning < 0.002) ctx.fillText(piece.ch, cx + (piece.w - dw) / 2, y);
      else {
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx - 1, y - size * 0.86, piece.w + 2, size * 1.1);
        ctx.clip();
        ctx.fillText(piece.ch, cx + (piece.w - dw) / 2, y - turning * drop);
        ctx.fillText(next, cx + (piece.w - ctx.measureText(next).width) / 2, y + (1 - turning) * drop);
        ctx.restore();
      }
      cx += piece.w;
    }
    return width;
  };
  /** A caret, blinking where a line is being written. */
  const caret = (at: { x: number; y: number }, size: number, color: string) => {
    if (Math.floor(t * 3.2) % 2 === 0) rect(at.x + 3, at.y - size * 0.78, Math.max(2, size * 0.09), size * 0.95, color);
  };
  const curve = curveAt;
  const trail = (a: readonly number[], via: readonly number[], b: readonly number[], u: number, color: string, strength: number, back = 0.34) =>
    drawTrail(ctx, a, via, b, u, color, strength, back);

  if (look === "reference") return light();

  /* ————— the dark looks ————— */
  const label = (s: string, x: number, y: number, w = 170) => {
    box(x, y, w, 25, 5, D.chip);
    const key = `${s}|${Math.round(w)}|${theme.mono}`;
    let v = fitted.get(key);
    if (v === undefined) {
      v = s;
      if (measure(v, 11, 500, true) > w - 18) {
        while (v.length > 1 && measure(v + "…", 11, 500, true) > w - 18) v = v.slice(0, -1);
        v += "…";
      }
      if (fitted.size > 200) fitted.clear();
      fitted.set(key, v);
    }
    text(v, x + 9, y + 17, 11, D.accent, 500, true);
  };
  const heading = (n: string, s: string, x: number, y: number, order: number) => {
    text(n, x, y, 13, D.accent, 600, true);
    text(s, x + 35, y, 24, D.ink, 600);
    tick(x + 35 + measure(s, 24, 600) + 20, y - 8, 15, D.accent, closing(order));
  };
  /** How much of the run is done a moment from now, for the counters to turn toward. */
  const doneAt = (ahead: number) => runTime(t + ahead, duration) / runTime(duration, duration);
  const images = (ahead: number) => Math.floor(RECORDS * doneAt(ahead));
  const decisions = (ahead: number) => Math.floor(RECORDS * 7 * doneAt(ahead));
  const counter = (at: (ahead: number) => number, what: string, x: number, y: number) => {
    odometer(at, x, y, 48, D.ink, 600);
    text(what, x, y + 26, 12, D.muted, 400, true);
  };
  const stage = () => {
    const kept = backdrop(Math.round(canvasW), Math.round(canvasH), theme);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (kept) ctx.drawImage(kept, 0, 0);
    else drawBackdrop(ctx, canvasW, canvasH, theme);
    ctx.restore();
  };
  const header = () => {
    // The square breathes while the run is on, and holds once it's over.
    box(28, 31, 12, 12, 2, withAlpha(D.accent, done >= 1 ? 1 : 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(t * 3.4))));
    text("Ad Researcher", 52, 44, 22, D.ink, 650);
    text("/ STUDIO", 52 + measure("Ad Researcher", 22, 650) + 14, 43, 11, D.muted, 500, true);
    text("SIMULATION", W - 205, 42, 11, D.accent, 500, true);
    text(`${t.toFixed(1).padStart(4, "0")}s`, W - 88, 44, 16, D.ink, 500, true);
    // The rule under the header is the run's own progress.
    rule(28, 70, W - 56);
    rect(28, 70, (W - 56) * p, 1, D.accent);
    if (p > 0 && p < 1) {
      glow(28 + (W - 56) * p, 70.5, 26, theme.forest, 0.5);
      dot(28 + (W - 56) * p, 70.5, 2.6, D.accent);
    }
  };
  const footer = () => {
    rule(28, H - 45, W - 56);
    text(`${lib.size ? "CREATIVE IMAGES" : "NO IMAGES YET"} · SIMULATED LABELS, DATES & SCORES`, 28, H - 22, 10, D.muted, 400, true);
    const name = { control: "02 / CONTROL ROOM", flow: "03 / CREATIVE STREAM", scanner: "04 / UNDER THE LENS" }[look as Exclude<Look, "reference">];
    textRight(name, W - 28, H - 22, 10, D.accent, 500, true);
  };
  /**
   * The feed. Each column keeps its order and climbs at its own pace; only the rows off
   * screen are recycled. A tile arrives unread, dimmed and unlabelled; as it crosses the
   * reading line it lights up and its label is set. Returns the line's height on the stage.
   */
  const wall = (x: number, y: number, w: number, h: number, cols = 4, speed = 78) => {
    const gap = 9,
      cw = (w - gap * (cols - 1)) / cols,
      ch = cw * 1.43,
      step = ch + gap,
      lineY = y + h * 0.7;
    ctx.save();
    path(x, y, w, h, 10);
    ctx.clip();
    for (let c = 0; c < cols; c++) {
      const travel = run * speed * (c % 2 ? 0.83 : 1) + c * step * 0.3,
        first = Math.floor(travel / step),
        offset = travel % step,
        tx = x + c * (cw + gap);
      for (let row = -1; row < Math.ceil(h / step) + 1; row++) {
        const n = (first + row + 4) * cols + c,
          yy = y + row * step - offset;
        // Dealt onto the desk as the run opens.
        const dealt = ease(span(t, DEAL.after + rnd(n + 3) * DEAL.within, DEAL.takes));
        if (dealt <= 0) continue;
        const read = ease((lineY - (yy + ch / 2)) / (ch * 0.3));
        const inset = (1 - dealt) * 7;
        art(n, tx + inset, yy + inset, cw - inset * 2, ch - inset * 2, { alpha: dealt * (0.36 + 0.64 * read), r: 8 });
        stroke(tx, yy, cw, ch, D.tileStroke, 1, 8);
        // The moment it's read.
        if (read > 0 && read < 1) faded(1 - read, () => stroke(tx, yy, cw, ch, D.accent, 2, 8));
        if (cw > 90 && read > 0)
          faded(read, () => label(NAMES[n % 6].split(" →")[0], tx + 5, yy + ch - 30, Math.min(cw - 10, 140)), 0, (1 - read) * 10);
      }
      for (let k = 0; k < 5; k++) lib.request((first + Math.ceil(h / step) + k + 4) * cols + c);
    }
    // The reading line, and its light on what's about to be read.
    const beam = ctx.createLinearGradient(0, lineY, 0, lineY + 90);
    beam.addColorStop(0, withAlpha(D.accent, 0.16));
    beam.addColorStop(1, withAlpha(D.accent, 0));
    rect(x, lineY, w, 90, beam);
    rect(x, lineY - 0.75, w, 1.5, withAlpha(D.accent, 0.85));
    const fade = ctx.createLinearGradient(0, y, 0, y + h);
    fade.addColorStop(0, withAlpha(D.bg, 0.85));
    fade.addColorStop(0.09, withAlpha(D.bg, 0));
    fade.addColorStop(0.86, withAlpha(D.bg, 0));
    fade.addColorStop(1, D.bg);
    rect(x, y, w, h, fade);
    ctx.restore();
    return lineY;
  };
  /**
   * The map. A point leaves `from` (the reading line, or the creative under the lens),
   * flies to its place and lands with a ring. With `thumbs` it travels as the picture
   * itself, rests a moment where it lands, then settles into its dot.
   */
  const graph = (x: number, y: number, w: number, h: number, o: { thumbs?: boolean; from: readonly [number, number] }) => {
    const { thumbs = false, from } = o;
    const l = 34,
      r = 12,
      top = 28,
      bot = 32,
      gw = w - l - r,
      gh = h - top - bot,
      flight = thumbs ? FLIGHTS.picture : FLIGHTS.spark,
      // A picture rests on the map at a size that suits the map's own.
      rest = clamp(gh * 0.1, 22, 40);
    const px = (v: number) => x + l + v * gw,
      py = (v: number) => y + top + (1 - v) * gh;
    text("OBSERVED VARIANTS ↑", x + l, y + 12, 10, D.muted, 400, true);
    const zone = ctx.createLinearGradient(px(0.25), 0, px(1), 0);
    zone.addColorStop(0, withAlpha(D.accent, 0.06));
    zone.addColorStop(1, withAlpha(D.accent, 0.012));
    rect(px(0.25), y + top, gw * 0.75, gh, zone);
    for (let j = 0; j <= 4; j++) {
      rule(x + l, py(j / 4), gw, D.grid);
      text(String(j * 8), x + 4, py(j / 4) + 4, 10, D.muted, 400, true);
      text(`${j * 60}d`, px(j / 4) - 10, y + h - 10, 10, D.muted, 400, true);
    }
    ctx.save();
    ctx.setLineDash([3, 6]);
    ctx.strokeStyle = withAlpha(D.accent, 0.5);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(0.25), y + top);
    ctx.lineTo(px(0.25), y + top + gh);
    ctx.stroke();
    ctx.restore();
    text("60 DAYS", px(0.25) + 8, y + 43, 10, D.accent, 400, true);
    let long = 0;
    const flying: { pt: (typeof POINTS)[number]; age: number }[] = [];
    for (const pt of POINTS) {
      const age = (p - pt.birth) * duration;
      if (thumbs && age > -3 && age < 3.2) lib.request(pt.n);
      if (age < 0) continue;
      const landed = age - flight;
      if (landed < 0) {
        flying.push({ pt, age });
        continue;
      }
      const tx = px(pt.x),
        ty = py(pt.y),
        color = pt.x > 0.25 ? D.groups[pt.group] : D.muted,
        size = 2.5 + pt.y * 3.5;
      if (pt.x > 0.25) long++;
      if (landed < LANDING.ring) ring(tx, ty, size + 13 * ease(landed / LANDING.ring), color, (1 - landed / LANDING.ring) * 0.65);
      if (thumbs && landed < 1.9) {
        // It rests where it landed, then settles into its dot.
        const s = mix(rest, size * 2, smooth((landed - 0.5) / 1.4));
        art(pt.n, tx - s / 2, ty - s / 2, s, s, { r: Math.min(5, s / 4) });
        stroke(tx - s / 2, ty - s / 2, s, s, color, 1, Math.min(5, s / 4));
      } else faded(0.9, () => dot(tx, ty, size * easeOutBack(landed / LANDING.pop), color));
    }
    for (const { pt, age } of flying) {
      const to = [px(pt.x), py(pt.y)] as const,
        u = ease(age / flight),
        via = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - (thumbs ? 96 : 54) - rnd(pt.n) * 46] as const,
        at = curve(from, via, to, u),
        color = pt.x > 0.25 ? D.groups[pt.group] : D.muted;
      trail(from, via, to, u, color, thumbs ? 0.5 : 0.7);
      if (thumbs) {
        const s = mix(rest * 0.75, rest, ease(u * 2.2)),
          leaving = ease(age / 0.18);
        ctx.save();
        ctx.translate(at[0], at[1]);
        ctx.rotate((rnd(pt.n + 5) - 0.5) * 0.5 * (1 - u));
        ctx.globalAlpha *= leaving;
        box(-s / 2 + 3, -s / 2 + 5, s, s, 6, withAlpha(D.bg, 0.55));
        art(pt.n, -s / 2, -s / 2, s, s, { r: 6 });
        stroke(-s / 2, -s / 2, s, s, color, 1.5, 6);
        ctx.restore();
      } else {
        dot(at[0], at[1], 7, withAlpha(D.accent, 0.2));
        dot(at[0], at[1], 3, D.accent);
      }
    }
    textRight(`${long} LONG-RUNNING`, x + w - r, y + 12, 10, long ? D.accent : D.muted, 500, true);
    text("DAYS SINCE REPORTED START →", x + w - 250, y + h + 13, 10, D.muted, 400, true);
  };
  /** How many of the map's points have appeared, a moment from now. */
  const families = (ahead: number) => {
    const then = clamp((t + ahead) / duration);
    return POINTS.reduce((n, pt) => n + (then >= pt.birth ? 1 : 0), 0);
  };
  const patterns = (x: number, y: number, w: number, rows = 4) => {
    text("ILLUSTRATIVE PATTERNS", x, y, 11, D.muted, 500, true);
    textRight("60+ DAYS", x + w, y, 10, D.muted, 400, true);
    for (let i = 0; i < rows; i++) {
      const yy = y + 32 + i * 48,
        grown = ease(span(p, 0.03 + i * 0.03, 0.42)),
        // Once a bar is full it keeps breathing: the figures are still coming in.
        share = SHARES[i] * grown + (grown >= 1 ? 0.012 * Math.sin(t * 0.9 + i * 2.1) : 0),
        bx = x + w * 0.59,
        bw = w * 0.24;
      text(NAMES[i], x, yy, 14, D.ink, 500);
      box(bx, yy - 10, bw, 4, 2, D.track);
      box(bx, yy - 10, bw * share, 4, 2, D.groups[i]);
      if (grown > 0 && grown < 1) {
        glow(bx + bw * share, yy - 8, 12, D.groups[i], 0.5);
        dot(bx + bw * share, yy - 8, 3, D.groups[i]);
      }
      textRight(`${Math.round(share * 100)}%`, x + w - 4, yy + 1, 16, D.groups[i], 500, true);
      rule(x, yy + 17, w);
    }
  };
  /** A brief, being written: it rises into place, its line is typed, then its three scores fill. */
  const briefCard = (x: number, y: number, w: number, h: number, i: number, age: number) => {
    const arrived = ease(age / WRITING.stage.rises);
    if (arrived <= 0) return;
    const k = ((i % 6) + 6) % 6,
      hook = HOOKS[k],
      written = clamp((age - WRITING.stage.waits) * WRITING.stage.typing, 0, hook.length),
      writing = written < hook.length,
      size = w > 380 ? 27 : 22;
    faded(
      arrived,
      () => {
        box(x, y, w, h, 12, D.card);
        box(x, y, w, h, 12, D.cardTint);
        stroke(x, y, w, h, D.cardStroke, 1, 12);
        // The line across its top is drawn as it's written, and stays as its mark.
        box(x + 18, y, (w - 36) * (written / hook.length), 2, 1, withAlpha(D.accent, writing ? 0.95 : 0.4));
        text(`BRIEF ${String(i + 1).padStart(2, "0")} / ${NAMES[k].toUpperCase()}`, x + 18, y + 27, 10, D.accent, 500, true);
        const end = write(hook, x + 18, y + 59, w - 36, size, D.ink, 600, 2, written);
        if (writing && age > WRITING.stage.waits) caret(end, size, D.accent);
        const iy = y + h - 64;
        art(150 + i * 3, x + 18, iy, 34, 43, { r: 4 });
        text("Example concept", x + 63, iy + 15, 11, D.muted);
        text("Simulated review", x + 63, iy + 32, 10, D.muted);
        const bx = x + w * 0.65,
          scored = age - WRITING.stage.waits - hook.length / WRITING.stage.typing;
        for (let j = 0; j < 3; j++) {
          box(bx, iy + 5 + j * 13, w * 0.2, 3, 1.5, D.track);
          box(bx, iy + 5 + j * 13, w * 0.2 * (0.7 + rnd(i + j) * 0.25) * ease((scored - j * WRITING.stage.apart) / WRITING.stage.fills), 3, 1.5, D.accent);
        }
      },
      0,
      (1 - arrived) * 18,
    );
  };
  /** The control room's column of briefs: they drift up together, and the next one enters from below. */
  const briefFeed = (x: number, y: number, w: number, h: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const ch = 194,
      gap = 14,
      every = 3.2,
      opens = 1.8,
      phase = Math.max(0, run - opens) / every,
      index = Math.floor(phase),
      within = phase - index;
    for (let j = -1; j < 4; j++) {
      const k = index + j;
      if (k < 0) continue;
      const yy = y + (j + 1) * (ch + gap) - smooth(within) * 28 - within * (ch + gap - 28);
      // The first three are written one after another; the rest as they come into view.
      const born = k < 3 ? 0.55 + k * 0.5 : opens + (k - 2.62) * every;
      briefCard(x, yy, w, ch, k, run - born);
    }
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, withAlpha(D.bg, 0));
    g.addColorStop(0.82, withAlpha(D.bg, 0));
    g.addColorStop(1, D.bg);
    rect(x, y, w, h, g);
    ctx.restore();
  };
  /** Two briefs side by side. They hold, then move along one place: one leaves, the next is written. */
  const briefPair = (x: number, y: number, w: number, h: number, every: number) => {
    const gap = 24,
      bw = (w - gap) / 2,
      phase = run / every,
      index = Math.floor(phase),
      moved = easeInOut((phase - index - 0.84) / 0.16);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - 2, y - 20, w + 4, h + 40);
    ctx.clip();
    for (let k = index; k <= index + 2; k++) {
      const place = k - index - moved,
        born = k < 2 ? 0.6 + k * 0.45 : (k - 1) * every - every * 0.1,
        edge = place < 0 ? 1 + place : place > 1 ? 2 - place : 1;
      faded(edge, () => briefCard(x + place * (bw + gap), y, bw, h, k, run - born));
    }
    ctx.restore();
  };

  stage();
  header();
  if (look === "control") {
    if (!portrait) {
      const x1 = 28,
        x2 = 504,
        x3 = 990,
        cw = 444;
      heading("01", "Read the creative.", x1, 116, 0);
      heading("02", "Find the patterns.", x2, 116, 1);
      heading("03", "Make it your own.", x3, 116, 2);
      counter(images, "creative images", x1, 184);
      counter(decisions, "typed decisions", x1 + 233, 184);
      const line = wall(x1, 235, cw, 650, 4, 88);
      counter(families, "pattern families", x2, 184);
      text("SIMULATED", x2 + 266, 180, 22, D.accent, 500, true);
      graph(x2, 242, cw, 378, { from: [x1 + cw, line] });
      patterns(x2, 678, cw, 5);
      briefFeed(x3, 151, W - x3 - 28, 748);
      rect(482, 99, 1, H - 167, D.line);
      rect(968, 99, 1, H - 167, D.line);
    } else {
      heading("01", "Read the creative.", 28, 116, 0);
      heading("02", "Find the patterns.", 548, 116, 1);
      counter(images, "creative images", 28, 189);
      counter(decisions, "typed decisions", 275, 189);
      const line = wall(28, 242, 484, 665, 4, 80);
      graph(540, 170, 510, 421, { from: [512, line] });
      patterns(556, 659, 480, 5);
      heading("03", "Make it your own.", 28, 953, 2);
      briefPair(28, 983, W - 56, 240, 3.4);
    }
  } else if (look === "flow") {
    const wallW = portrait ? 300 : 370,
      gx = wallW + 64,
      gw = W - gx - 28,
      gy = portrait ? 273 : 245,
      gh = portrait ? 605 : 490,
      big = portrait ? 48 : 56;
    // The headline: the first line settles, the second is drawn across after it.
    faded(ease(span(t, 0.05, 0.6)), () => text("From a thousand ads", 28, 130, big, D.ink, 550), (1 - ease(span(t, 0.05, 0.6))) * -16);
    const second = "to your next idea.",
      across = ease(span(t, 0.35, 0.8)),
      secondW = measure(second, big, 550);
    ctx.save();
    ctx.beginPath();
    ctx.rect(28, 140, (secondW + 8) * across, 80);
    ctx.clip();
    text(second, 28, 193, big, D.accent, 550);
    ctx.restore();
    // …and underlined when the run is done.
    box(28, 205, secondW * closing(0), 4, 2, D.accent);
    text("A LIVE VISUALIZATION / SIMULATED RESEARCH", W - 411, 108, 10, D.muted, 500, true);
    const line = wall(28, 250, wallW, portrait ? 638 : 505, 3, 115);
    const origin = [28 + wallW, line] as const;
    graph(gx, gy, gw, gh, { thumbs: true, from: origin });
    // Where the pictures leave the wall.
    glow(origin[0], origin[1], 22, theme.forest, 0.35 + 0.2 * Math.sin(t * 5));
    dot(origin[0], origin[1], 4, D.accent);
    odometer(images, W - 320, 185, 42, D.accent, 550);
    text("CREATIVE IMAGES", W - 161, 183, 10, D.muted, 500, true);
    const by = portrait ? 946 : 789;
    heading("↳", "The research becomes a brief.", 28, by - 24, 1);
    briefPair(28, by, W - 56, portrait ? 281 : 153, 4);
  } else {
    scanner();
  }
  footer();

  function scanner() {
    const stripY = 91,
      stripH = portrait ? 146 : 105,
      cw = stripH * 0.75,
      step = cw + 8,
      top = portrait ? 281 : 234,
      heroW = portrait ? 335 : 294,
      heroH = portrait ? 416 : 360,
      heroX = 28,
      markX = heroX + heroW / 2;
    // A whole number of creatives fit the clip, so the last one is read to the end.
    const count = Math.max(1, Math.round(duration / LENS.each)),
      every = duration / count,
      idx = Math.min(count - 1, Math.floor(t / every)),
      q = clamp(t / every - idx),
      opened = idx * every;
    /** How far the film strip has run by a moment, and which of its frames is over the lens then. */
    const stripAt = (when: number) => runTime(when, duration) * 92;
    const frameOver = (when: number) => Math.floor((stripAt(when) + markX - 28) / step);
    const travel = stripAt(t),
      first = Math.floor(travel / step),
      picked = frameOver(opened),
      before = idx > 0 ? frameOver(opened - every) : picked;
    const pictureOf = (frame: number) => frame + 40;

    /* the film strip, and the frame the lens took from it */
    ctx.save();
    path(28, stripY, W - 56, stripH, 8);
    ctx.clip();
    for (let i = -1; i < Math.ceil(W / step) + 1; i++) {
      const frame = first + i,
        x = 28 + frame * step - travel,
        dealt = ease(span(t, 0.05 + rnd(frame + 9) * 0.4, 0.45));
      art(pictureOf(frame), x, stripY + (1 - dealt) * 8, cw, stripH, { alpha: dealt * (frame === picked ? 1 : 0.72), r: 5 });
      if (frame === picked) faded(1 - span(q, 0.42, 0.3), () => stroke(x, stripY, cw, stripH, D.accent, 2, 5));
    }
    for (let k = 1; k < 6; k++) lib.request(pictureOf(first + Math.ceil(W / step) + k));
    const edge = ctx.createLinearGradient(28, 0, W - 28, 0);
    edge.addColorStop(0, withAlpha(D.bg, 0));
    edge.addColorStop(0.9, withAlpha(D.bg, 0));
    edge.addColorStop(1, withAlpha(D.bg, 0.9));
    rect(28, stripY, W - 56, stripH, edge);
    ctx.restore();
    // The frame drops out of the strip into the lens.
    const drop = 1 - span(q, 0.02, LENS.drops);
    if (drop > 0) {
      const from = [28 + picked * step - travel + cw / 2, stripY + stripH] as const;
      faded(drop * 0.9, () => {
        ctx.strokeStyle = D.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(from[0], from[1]);
        ctx.lineTo(markX, top);
        ctx.stroke();
        dot(from[0], from[1], 3, D.accent);
      });
    }

    /* the creative under the lens */
    text("UNDER THE LENS", heroX, top - 19, 11, D.accent, 600, true);
    text(`${String(idx + 1).padStart(2, "0")} / ${String(count).padStart(2, "0")}`, heroX + heroW - 46, top - 19, 11, D.muted, 500, true);
    const arriving = smooth(q / 0.16),
      push = 1 + 0.05 * q;
    if (arriving < 1 && idx > 0) art(pictureOf(before), heroX, top, heroW, heroH, { r: 10, zoom: 1.05 });
    art(pictureOf(picked), heroX, top, heroW, heroH, { alpha: idx > 0 ? arriving : ease(span(t, 0.1, 0.5)), r: 10, zoom: push + (1 - arriving) * 0.06 });
    stroke(heroX, top, heroW, heroH, withAlpha(D.accent, 0.7), 1, 10);
    // The beam goes down it once, slowly, and what it passes is noticed.
    const sweep = lensSweep(q),
      sy = top + heroH * sweep,
      beaming = q > LENS.reads && sweep < 1;
    ctx.save();
    path(heroX, top, heroW, heroH, 10);
    ctx.clip();
    if (beaming) {
      const wash = ctx.createLinearGradient(0, sy - NOTICING.wash, 0, sy);
      wash.addColorStop(0, withAlpha(D.accent, 0));
      wash.addColorStop(1, withAlpha(D.accent, 0.22));
      rect(heroX, sy - NOTICING.wash, heroW, NOTICING.wash, wash);
      rect(heroX, sy - 1, heroW, 2, D.accent);
    }
    NOTICED.forEach((region, i) => {
      const jitter = noticedNudge(picked, i),
        bx = heroX + heroW * (region.x + jitter),
        byy = top + heroH * region.y,
        bw = heroW * region.w,
        bh = heroH * region.h,
        seen = noticedAt(region, q);
      if (seen <= 0) return;
      faded(seen, () => {
        // Four corners, closing on what was noticed.
        const c = NOTICING.arm,
          g = (1 - seen) * NOTICING.from;
        ctx.strokeStyle = D.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const [cx, cy, sx, sy2] of [
          [bx - g, byy - g, 1, 1],
          [bx + bw + g, byy - g, -1, 1],
          [bx - g, byy + bh + g, 1, -1],
          [bx + bw + g, byy + bh + g, -1, -1],
        ]) {
          ctx.moveTo(cx + sx * c, cy);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx, cy + sy2 * c);
        }
        ctx.stroke();
        const tag = measure(region.name, 9, 600, true) + 12;
        box(bx, byy - 9, tag, 17, 4, D.accent);
        text(region.name, bx + 6, byy + 3, 9, theme.ink, 600, true);
      });
    });
    ctx.restore();
    // The lens's own corners.
    const lock = 14 + 5 * (1 - arriving);
    ctx.strokeStyle = D.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [cx, cy, sx, sy2] of [
      [heroX - 6, top - 6, 1, 1],
      [heroX + heroW + 6, top - 6, -1, 1],
      [heroX - 6, top + heroH + 6, 1, -1],
      [heroX + heroW + 6, top + heroH + 6, -1, -1],
    ]) {
      ctx.moveTo(cx + sx * lock, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy2 * lock);
    }
    ctx.stroke();

    /* one creative, seven decisions */
    const dx = heroX + heroW + 39,
      dw = portrait ? W - dx - 28 : 460;
    text("One creative.", dx, top + 45, 42, D.ink, 550);
    text("Seven decisions.", dx, top + 96, 42, D.accent, 550);
    const fields = ["HOOK", "FORMAT", "ANGLE", "OFFER", "PROOF", "OBJECTION", "CTA"],
      values = [
        ["Problem first", "Static creative", "Convenience", "Product bundle", "Customer quote", "Time", "Shop now"],
        ["Curiosity", "Comparison", "Simplicity", "Intro offer", "Demonstration", "Complexity", "Learn more"],
        ["Direct offer", "Product still", "Value", "Two-pack", "Product detail", "Price", "Explore the range"],
      ][idx % 3];
    let decided = 0;
    fields.forEach((f, i) => {
      const yy = top + 140 + i * 31,
        since = (q - LENS.opens - i * LENS.apart) * every,
        value = values[i],
        written = clamp(since * TYPING, 0, value.length),
        sure = ease((since - value.length / TYPING) / LENS.sure),
        confidence = 0.78 + rnd(picked * 13 + i) * 0.2;
      if (sure >= 1) decided++;
      text(f, dx, yy, 10, since > 0 ? D.soft : D.muted, 500, true);
      if (since > 0) {
        const end = write(value, dx + 116, yy, dw - 230, 16, D.ink, 500, 1, written);
        if (written < value.length) caret(end, 16, D.accent);
      } else box(dx + 116, yy - 9, 54 + rnd(i) * 40, 6, 3, D.track);
      box(dx + dw - 96, yy - 8, 90, 3, 1.5, D.track);
      box(dx + dw - 96, yy - 8, 90 * confidence * sure, 3, 1.5, D.groups[i % 6]);
      if (sure > 0) faded(sure, () => textRight(`${Math.round(confidence * 100)}%`, dx + dw - 104, yy, 10, D.soft, 500, true));
    });
    textRight(`${decided} / 7`, dx + dw, top + 96, 13, decided === 7 ? D.accent : D.muted, 500, true);

    if (!portrait) {
      const bx = 885;
      heading("↳", "Creative direction", bx, top + 3, 1);
      // The brief is written once the creative has been read.
      const writtenAt = 0.62 * every,
        since = q * every - writtenAt;
      if (since < 0 && idx > 0) faded(1 - span(q, 0.5, 0.1), () => briefCard(bx, top + 28, W - bx - 28, 240, idx - 1, 99));
      briefCard(bx, top + 28, W - bx - 28, 240, idx, since);
      counter(images, "creative images", bx, top + 332);
      counter(decisions, "typed decisions", bx + 242, top + 332);
    }
    const gy = portrait ? 763 : 653,
      gh = portrait ? 448 : 257;
    heading("02", "The patterns build as it reads.", 28, gy - 13, 0);
    graph(28, gy + 19, portrait ? W - 56 : 785, gh, { thumbs: true, from: [markX, top + heroH + 6] });
    if (!portrait) patterns(885, gy + 28, W - 913, 4);
    else {
      odometer(images, W - 132 - 14, gy - 16, 31, D.accent, 550, { right: true });
      text("IMAGES", W - 132, gy - 17, 11, D.muted, 500, true);
    }
    for (let k = 1; k < 3; k++) lib.request(pictureOf(frameOver(opened + every * k)));
  }

  /* ————— the light look: three columns on white ————— */
  function light() {
    const L = {
      bg: theme.paperRaised,
      card: theme.paper,
      ink: theme.ink,
      grey: theme.inkSoft,
      faint: theme.inkFaint,
      border: theme.line,
      accent: theme.forest,
      accentEdge: theme.forestDeep,
      track: theme.paperSunken,
      negative: theme.clay,
      quiet: theme.slate,
    };
    tileBg = L.track;
    blankInk = L.border;
    const patternsL = ["Talking head demo", "Myth-buster comparison", "Cartoon explainer", "Quote static", "Price anchor", "Product still"];
    const titles = ["quote static", "cartoon explainer", "price anchor", "myth-buster comparison", "talking head demo", "product still"];
    const copy = [
      "“Covered my gray completely, and my hair feels healthier.”",
      "“Ammonia walks into a bathroom.”",
      "“17 shades. One price. $12.98.”",
      "“Read the label. Then read ours.”",
      "“I stopped paying $180 to hide two inches of roots.”",
      "“Your daily essentials. Nothing extra.”",
    ];
    const score = [86, 79, 81, 85, 94, 76];
    const multiples = [1.9, 2.4, 2.3, 1.55, 1.4, 0.3];
    const variation = [0.12, 0.12, 0.12, 0.17, 0.12, 0.11];
    const stripSpeed = [61, 24, 48, 18, 67, 29];
    const days = [96, 89, 126, 74, 62, 19];
    // Every moving field derives from the clock, so a paused or scrubbed frame stays coherent.
    const moving = (seed: number, base: number, spread: number) =>
      base + spread * (0.7 * Math.sin(t * 2.1 + seed * 1.7) + 0.3 * Math.sin(t * 3.7 + seed * 2.3));

    /** An ad takes this long to get from the scoring edge to its place on the map, and a brief from the patterns to the list. */
    const FLIGHT = FLIGHTS.light,
      BRIEF_FLIGHT = 0.6,
      PER_BRIEF = 12;
    const travel = wallTravel(t, duration),
      reading = scanValue(travel),
      scanned = Math.floor(reading + 1e-9),
      landed = scannedAt(t - FLIGHT, duration),
      before = scanValue(wallTravel(Math.max(0, t - 1), duration)),
      scanRate = reading - before,
      briefs = Math.floor(scanned / PER_BRIEF),
      briefRate = briefs - Math.floor(Math.floor(before + 1e-9) / PER_BRIEF),
      cost = scanned * 0.0004;
    /** The counters' figures a moment from now, for their digits to turn toward. */
    const scannedIn = (ahead: number) => scannedAt(t + ahead, duration),
      briefsIn = (ahead: number) => Math.floor(scannedIn(ahead) / PER_BRIEF),
      rateIn = (ahead: number) => scanValue(wallTravel(t + ahead, duration)) - scanValue(wallTravel(Math.max(0, t + ahead - 1), duration));
    /** When brief number i (from 0) is written: as its twelfth ad is scanned. */
    const writtenAt = (i: number) => crossingTime((i + 1) * PER_BRIEF - 1, duration);

    rect(0, 0, W, H, L.bg);
    box(50, 26, 13, 13, 2, L.accent);
    text("Ad Researcher", 80, 42, 21, L.ink, 650);
    text("/ STUDIO", 80 + measure("Ad Researcher", 21, 650) + 12, 41, 12, L.faint, 500, true);
    text("Scans the Meta Ad Library, finds long-running patterns, then helps write your next ad brief.", 413, 39, 14, L.grey);
    textRight("Meta Ad Library", 1600, 39, 20, L.ink, 600);
    rect(1616, 21, 1, 23, L.border);
    // The dot is live while the run is.
    if (done < 1) ring(1655, 33, 4 + 9 * ((t * 0.9) % 1), L.accentEdge, 0.6 * (1 - ((t * 0.9) % 1)));
    dot(1655, 33, 4, L.accent, withAlpha(L.ink, 0.35));
    text(`Simulated run · ${t.toFixed(1)}s elapsed · $${cost.toFixed(2)} estimated cost`, 1670, 39, 14, L.grey);
    // The rule under the header is the run's own progress.
    rule(50, 63, 1968, L.border);
    rect(50, 62, 1968 * p, 3, L.accent);
    rect(689, 88, 1, 1022, L.border);
    rect(1380, 88, 1, 1022, L.border);
    const section = (num: string, what: string, x: number, order: number) => {
      box(x - 6, 95, measure(num, 15, 600, true) + 12, 26, 5, L.accent);
      text(num, x, 114, 15, L.ink, 600, true);
      text(what, x + 36, 113, 24, L.ink, 600);
      // Ticked off as the run closes.
      const ticked = closing(order);
      if (ticked > 0) {
        const cx = x + 36 + measure(what, 24, 600) + 24;
        faded(ticked, () => dot(cx, 105, 12, L.accent));
        tick(cx, 105, 11, L.ink, ticked);
      }
    };
    section("01", "Scan the Ad Library", 50, 0);
    section("02", "Jev classifies the ad", 740, 1);
    section("03", "Turn patterns into original briefs", 1428, 2);
    const stat = (
      x: number,
      w: number,
      at: (ahead: number) => number,
      shown: string,
      what: string | string[],
      sub?: string,
      o: { decimals?: number; prefix?: string } = {},
    ) => {
      box(x, 139, w, 92, 10, L.card);
      stroke(x, 139, w, 92, L.border, 1, 10);
      const rightX = x + 155,
        rightWidth = w - 171,
        valueWidth = rightX - x - 28;
      let size = 46;
      while (measure(shown, size, 600) > valueWidth && size > 28) size--;
      odometer(at, x + 16, 201, size, L.ink, 600, o);
      if (Array.isArray(what)) what.forEach((line, i) => text(line, rightX, 169 + i * 21, 16, L.grey));
      else write(what, rightX, 169, rightWidth, 16, L.grey, 400, 2);
      if (sub) {
        let subSize = 15;
        while (measure(sub, subSize, 400) > rightWidth && subSize > 11) subSize--;
        text(sub, rightX, 215, subSize, L.grey);
      }
      return { rightX, rightWidth };
    };
    const scannedCard = stat(50, 289, scannedIn, fmt(scanned), "ads scanned");
    for (let row = 0; row < 5; row++)
      for (let col = 0; col < 14; col++) {
        const lit = rnd(col + row * 17 + scanned) > 0.56;
        box(scannedCard.rightX + col * 8, 185 + row * 7, 5, 5, 1, lit ? L.accent : L.track);
      }
    const rateCard = stat(348, 289, rateIn, String(Math.round(scanRate)), ["ads read", "per second"]);
    box(rateCard.rightX, 209, rateCard.rightWidth, 9, 4.5, L.track);
    box(rateCard.rightX, 209, rateCard.rightWidth * clamp(scanRate / 20), 9, 4.5, L.accent);
    stat(740, 289, (ahead) => scannedIn(ahead) * 3, fmt(scanned * 3), "judgments", "3 per ad");
    stat(1039, 289, (ahead) => scannedIn(ahead) * 0.04, "$" + cost.toFixed(2), "estimated cost", "$0.0004 per ad", { decimals: 2, prefix: "$" });
    stat(1428, 289, (ahead) => briefsIn(ahead) * 3, fmt(briefs * 3), "scores given", "hook, fit, survival");
    stat(1728, 290, briefsIn, fmt(briefs), "ad briefs written", `${briefRate} per second`);

    /* a horizontal feed sliding behind a fixed scoring edge */
    ctx.save();
    ctx.beginPath();
    ctx.rect(50, 246, 588, 864);
    ctx.clip();
    const tw = 115,
      th = 184,
      scanX = 496;
    for (let row = 0; row < 4; row++) {
      const start = Math.floor((travel + (row * WALL_STEP) / 4) / WALL_STEP);
      for (let ahead = 6; ahead < 9; ahead++) lib.request(80 + (start + ahead) * 4 + row);
    }
    // What the edge is about to score, in its light.
    const wash = ctx.createLinearGradient(scanX, 0, scanX + 64, 0);
    wash.addColorStop(0, withAlpha(L.accent, 0.26));
    wash.addColorStop(1, withAlpha(L.accent, 0));
    for (let row = 0; row < 4; row++) {
      const rowTravel = travel + (row * WALL_STEP) / 4,
        offset = rowTravel % WALL_STEP,
        start = Math.floor(rowTravel / WALL_STEP);
      for (let col = -1; col < 6; col++) {
        const x = 50 + col * WALL_STEP - offset,
          y = 246 + row * 220,
          n = 80 + (start + col) * 4 + row;
        // Dealt onto the desk as the run opens.
        const dealt = ease(span(t, 0.04 + rnd(n + 3) * 0.45, 0.45));
        if (dealt <= 0) continue;
        const past = scanX - (x + tw / 2),
          dim = past < 0,
          // The moment it's scored: it lifts, and its edge flashes.
          scored = dim ? 0 : 1 - clamp(past / 70),
          lift = Math.sin(scored * Math.PI) * 4,
          inset = (1 - dealt) * 8 - lift;
        art(n, x + inset, y + inset, tw - inset * 2, th - inset * 2, { alpha: dealt, r: 7 });
        if (dim) {
          // Not scored yet: its colour is taken out, and it sits back behind a veil.
          ctx.globalCompositeOperation = "saturation";
          box(x, y, tw, th, 7, L.ink);
          ctx.globalCompositeOperation = "source-over";
          box(x, y, tw, th, 7, withAlpha(L.bg, 0.53 * dealt));
        }
        else if (scored > 0) faded(scored, () => stroke(x - lift, y - lift, tw + lift * 2, th + lift * 2, L.accent, 4, 8));
        if (!dim && scored <= 0 && rnd(n + 44) > 0.56) stroke(x, y, tw, th, L.accent, 4, 7);
        if (rnd(n + 4) > 0.69) {
          box(x + tw - 30, y + 6, 26, 21, 5, withAlpha(L.ink, 0.85 * dealt));
          faded(dealt, () => text("×" + (2 + Math.floor(rnd(n) * 5)), x + tw - 27, y + 21, 14, L.card, 500));
        }
        if (row === 2 && col === 0) {
          box(x + 3, y + th - 31, tw - 6, 27, 5, withAlpha(L.ink, 0.85));
          text("● video", x + 10, y + th - 11, 13, L.card);
        }
        faded(dealt, () => text(`${Math.floor(rnd(n + 91) * 166) + 4}d`, x + 5, y + th + 20, 15, dim ? L.faint : L.ink));
      }
    }
    rect(scanX + 3, 243, 64, 866, wash);
    rect(scanX - 1, 243, 4, 866, L.accent);
    rect(scanX + 3, 243, 1, 866, withAlpha(L.ink, 0.25));
    box(scanX + 12, 244, measure("SCORING", 13, 600, true) + 18, 26, 5, L.accent);
    text("SCORING", scanX + 21, 262, 13, L.ink, 600, true);
    ctx.restore();

    /* a dense cloud on stable axes, with a bounded region for the 60+ day ads */
    const gx = 763,
      gy = 271,
      gw = 563,
      gh = 286,
      cut = gx + 180;
    /** Where ad number i sits on the map. */
    const place = (i: number) => [gx + PLACES[i].x * gw, gy + gh - PLACES[i].y * gh] as const;
    rule(gx, gy, gw, L.border);
    rule(gx, gy + gh, gw, L.border);
    box(cut, 252, gw - 180, 302, 8, withAlpha(L.accent, 0.08));
    stroke(cut, 252, gw - 180, 302, L.accentEdge, 1, 8);
    let longRunning = 0;
    for (let i = 0; i < landed; i++) if (PLACES[i].x > LONG_FROM) longRunning++;
    textRight(`60+ days · ${fmt(longRunning)} ads`, cut + gw - 180 - 14, 278, 19, L.ink, 600);
    ctx.save();
    ctx.translate(749, 442);
    ctx.rotate(-Math.PI / 2);
    text("Variants", 0, 0, 16, L.grey);
    ctx.restore();
    text("Days live", 1006, 576, 17, L.grey);
    const dotEdge = withAlpha(L.ink, 0.35);
    for (let i = 0; i < landed; i++) {
      const [xx, yy] = place(i),
        highlight = PLACES[i].x > LONG_FROM,
        // Only the newest are still settling; the rest are spared the working out.
        since = i > landed - 14 ? t - crossingTime(i, duration) - FLIGHT : 9,
        a = since < 0.4 ? easeOutBack(since / 0.4) : 1,
        activity = 0.5 + 0.5 * Math.sin(t * 2.4 + i * 1.93),
        size = (highlight ? 2.8 : 1.4) + PLACES[i].size;
      if (since < 0.8) ring(xx, yy, size + 14 * ease(since / 0.8), highlight ? L.accentEdge : L.faint, (1 - since / 0.8) * 0.8);
      ctx.globalAlpha = 0.76 + activity * 0.24;
      dot(xx, yy, size * a * (0.88 + activity * 0.12), highlight ? L.accent : L.faint, highlight ? dotEdge : undefined);
    }
    ctx.globalAlpha = 1;

    /* each example strip advances on its own */
    text("Pattern", 740, 650, 17, L.grey);
    text("Their ads", 910, 650, 17, L.grey);
    text("60d vs average", 1118, 650, 17, L.grey);
    text("Days", 1281, 650, 17, L.grey);
    rule(740, 665, 588, L.border);
    for (let i = 0; i < 6; i++) {
      const y = 680 + i * 70;
      write(patternsL[i], 740, y + 25, 158, 17, L.ink, 550, 2);
      const distance = run * stripSpeed[i],
        firstThumb = Math.floor(distance / 50),
        thumbOffset = distance % 50;
      for (let j = 0; j < 9; j++) lib.request(45 + i * 139 + firstThumb + j);
      ctx.save();
      path(911, y - 5, 198, 59, 6);
      ctx.clip();
      for (let j = 0; j < 5; j++) art(45 + i * 139 + firstThumb + j, 911 + j * 50 - thumbOffset, y - 5, 48, 59, { r: 4 });
      ctx.restore();
      const multiple = moving(i, multiples[i], variation[i]);
      const below = i === 5,
        grown = ease(span(p, 0.02 + i * 0.02, 0.4));
      box(1118, y + 15, 65, 12, 6, L.track);
      box(1118, y + 15, 65 * clamp(multiple / 2.6) * grown, 12, 6, below ? L.negative : L.accent);
      text(multiple.toFixed(1) + "×", 1212, y + 31, 24, below ? L.negative : L.ink, 600);
      text(days[i] + "d", 1285, y + 28, 17, L.grey);
      rule(740, y + 53, 588, L.border);
    }

    /* a slowly moving list of briefs, each written as it arrives */
    ctx.save();
    ctx.beginPath();
    ctx.rect(1420, 246, 606, 865);
    ctx.clip();
    const stepBrief = 170,
      travelBrief = Math.max(0, reading / PER_BRIEF - 6) * stepBrief,
      firstBrief = Math.floor(travelBrief / stepBrief),
      offsetBrief = travelBrief % stepBrief;
    const briefY = (i: number) => 246 + (i - firstBrief) * stepBrief - offsetBrief;
    for (let row = -1; row < 7; row++) {
      const i = firstBrief + row,
        k = ((i % 6) + 6) % 6,
        y = briefY(i);
      if (i < 0 || i >= briefs) continue;
      // Only the newest are still being written.
      const age = i > briefs - 4 ? t - writtenAt(i) : 9,
        arrived = ease(age / WRITING.light.rises),
        letters = clamp((age - WRITING.light.waits) * WRITING.light.typing, 0, copy[k].length),
        counted = ease((age - 0.2) / 0.7),
        strong = k === 0 || k === 3 || k === 4;
      faded(
        arrived,
        () => {
          box(1428, y, 590, 158, 12, L.card);
          stroke(1428, y, 590, 158, L.border, 1, 12);
          text(`Brief ${String(i + 1).padStart(2, "0")} · ${titles[k]}`, 1445, y + 24, 16, L.ink, 500, true);
          const end = write(copy[k], 1445, y + 50, 349, 19, L.ink, 550, 2, letters);
          if (letters < copy[k].length) caret(end, 19, L.ink);
          text("modelled on", 1445, y + 125, 16, L.grey);
          art(45 + k * 29, 1552, y + 93, 44, 51, { r: 4 });
          art(46 + k * 29, 1599, y + 93, 44, 51, { r: 4 });
          text(Math.round(score[k] * counted), 1820, y + 43, 42, strong ? L.ink : L.grey, 600);
          for (let j = 0; j < 3; j++) {
            const yy = y + 76 + j * 30;
            const s = [score[k], score[k] - 3, score[k] + 2][j];
            text(["Hook", "Brand fit", "Survival"][j], 1820, yy, 17, L.grey);
            box(1928, yy - 9, 72, 7, 3.5, L.track);
            box(1928, yy - 9, ((72 * s) / 100) * ease((age - 0.3 - j * WRITING.light.apart) / WRITING.light.fills), 7, 3.5, strong ? L.accent : L.quiet);
          }
        },
        0,
        (1 - arrived) * 22,
      );
    }
    ctx.restore();

    /* the hand-offs: an ad from the scoring edge to the map, a pattern on to a brief */
    const marker = (x: number, busy: number) => {
      const beat = (t * 1.4 + x) % 1;
      if (busy > 0) ring(x, 600, 24 + 16 * beat, L.accentEdge, 0.5 * (1 - beat) * busy, 2);
      dot(x, 600, 24 + 1.5 * busy * Math.sin(t * 9), L.accent);
      ctx.strokeStyle = L.ink;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(x - 5, 591);
      ctx.lineTo(x + 5, 600);
      ctx.lineTo(x - 5, 609);
      ctx.stroke();
      ctx.lineCap = "butt";
      ctx.lineJoin = "miter";
    };
    /** A spark along the path from a, through a divider's marker, to b. */
    const spark = (a: readonly number[], via: readonly number[], b: readonly number[], u: number) => {
      // Two bends that meet at the marker, so every spark goes through it.
      const half = u < 0.5,
        w = half ? smooth(u * 2) : smooth((u - 0.5) * 2),
        from = half ? a : via,
        to = half ? via : b,
        bend = half ? [mix(a[0], via[0], 0.55), a[1]] : [mix(via[0], b[0], 0.45), b[1]],
        at = curve(from, bend, to, w);
      trail(from, bend, to, w, L.accentEdge, 0.9, 0.5);
      dot(at[0], at[1], 4.5, L.accent, withAlpha(L.ink, 0.45));
    };
    for (let i = landed; i < scanned; i++) {
      const u = (t - crossingTime(i, duration)) / FLIGHT;
      if (u <= 0 || u >= 1) continue;
      spark([scanX + 2, 246 + CROSSING_ROWS[i % 4] * 220 + th / 2], [689, 600], place(i), u);
    }
    for (let i = briefs; i < briefs + 2; i++) {
      const u = 1 - (writtenAt(i) - t) / BRIEF_FLIGHT;
      if (u <= 0 || u >= 1) continue;
      const k = i % 6;
      spark([1330, 680 + k * 70 + 21], [1380, 600], [1436, Math.min(1090, briefY(i) + 40)], u);
    }
    marker(689, clamp(scanRate / 8));
    marker(1380, clamp(scanRate / 8));
  }
}
