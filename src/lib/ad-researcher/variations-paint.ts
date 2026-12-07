/**
 * Ad Researcher · Variations: the four motion studies, drawn on one canvas.
 *
 * The studies as they were first drawn: Reference / Light, Control room,
 * Creative stream and Under the lens, with their own layouts, timings and
 * motion, kept line for line. Their colours are the app's tokens (read
 * from the page: readTheme), and their figures are the batch's own
 * (variations.ts): the pictures are its analysed creatives, the counters count
 * its ads and saved labels, the map places its creatives by how long they ran,
 * the patterns are its formats and the cards its briefs. What the player sets
 * is the pace. The recording studio's engine (motion.ts) is a separate,
 * reworked set of the same four; this one is the originals.
 *
 * One frame is a function of the clock alone, so pausing, scrubbing and
 * restarting all show the same picture for the same moment.
 */
import { imageIndex, withAlpha, type Library, type Theme } from "./motion";
import { LONG_FROM, variationSize, type Variant, type VariationFacts, type VariationPicture } from "./variations";

type Ctx = CanvasRenderingContext2D;

export type VariationScene = { variant: Variant; portrait: boolean; elapsed: number; duration: number };

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const ease = (n: number) => 1 - Math.pow(1 - clamp(n), 3);
const smooth = (n: number) => {
  n = clamp(n);
  return n * n * (3 - 2 * n);
};
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};

/* ————————————————————————————— the light study's feed */

/** A tile's centre crossing the scoring edge is the light study's only processing event. */
export const FEED_STEP = 130;
export function feedTravel(t: number) {
  return 520 * t + 40 * (1 - Math.cos(t * 2));
}
/** How many tiles have crossed the edge by time t, the four rows taking turns: never more than the batch's ads. */
export function scannedBy(t: number, total: number) {
  const travel = feedTravel(Math.max(0, t));
  let scanned = 0;
  for (let row = 0; row < 4; row++) {
    const phase = (row * FEED_STEP) / 4;
    // The first unprocessed tile starts with its centre at 497.5; the edge is at 496.
    scanned += Math.floor((travel + phase - 1.5) / FEED_STEP) - Math.floor((phase - 1.5) / FEED_STEP);
  }
  return Math.min(total, scanned);
}

/* ————————————————————————————— pictures by their place */

/** Which slot the library draws picture i at: imageIndex the other way round. */
const slots = new Map<number, number[]>();
function slotOf(i: number, total: number): number {
  if (total <= 1) return 0;
  let table = slots.get(total);
  if (!table) {
    table = new Array<number>(total);
    for (let n = 0; n < total; n++) table[imageIndex(n, total)] = n;
    if (slots.size > 8) slots.clear();
    slots.set(total, table);
  }
  return table[((i % total) + total) % total];
}

/** A line cut to fit its width, remembered: the same few are drawn on every frame. */
const fitted = new Map<string, string>();

/** Draws one frame of a study. The canvas maps the study's stage onto its pixels. */
export function paintVariation(
  ctx: Ctx,
  canvasW: number,
  canvasH: number,
  scene: VariationScene,
  theme: Theme,
  lib: Library,
  facts: VariationFacts,
  /** The creator's picture, for the light study's header; a circle with their initial without it. */
  avatar?: CanvasImageSource | null,
) {
  const variant = scene.variant;
  const portrait = variant !== "reference" && scene.portrait;
  const { W, H } = variationSize(variant, portrait);
  const duration = scene.duration;
  const elapsed = clamp(scene.elapsed, 0, duration);
  const p = clamp(elapsed / duration);
  const total = lib.size;
  lib.frame();
  ctx.setTransform(canvasW / W, 0, 0, canvasH / H, 0, 0);

  /* the dark studies' palette, all from tokens */
  const D = {
    bg: theme.stage,
    ink: theme.paper,
    muted: theme.inkFaint,
    lime: theme.forest,
    line: withAlpha(theme.paper, 0.12),
    tile: withAlpha(theme.paper, 0.06),
    tileStroke: withAlpha(theme.paper, 0.16),
    blank: withAlpha(theme.paper, 0.14),
    chip: withAlpha(theme.stage, 0.87),
    grid: withAlpha(theme.paper, 0.09),
    track: withAlpha(theme.paper, 0.1),
    card: withAlpha(theme.paper, 0.045),
    cardStroke: withAlpha(theme.paper, 0.14),
    wash: withAlpha(theme.forest, 0.025),
    dash: withAlpha(theme.forest, 0.45),
    lens: withAlpha(theme.forest, 0.65),
    sweep: withAlpha(theme.forest, 0.4),
    palette: theme.groups,
  };
  let tileBg = D.tile,
    blankInk = D.blank;

  /* ————— primitives ————— */
  const font = (size: number, weight: number, mono: boolean) => `${weight} ${size}px ${mono ? theme.mono : theme.sans}`;
  const rect = (x: number, y: number, w: number, h: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const stroke = (x: number, y: number, w: number, h: number, color: string, width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.strokeRect(x + width / 2, y + width / 2, w - width, h - width);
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
  /** The line as far as it fits, with an ellipsis where it was cut. */
  const fit = (s: string, width: number, size: number, weight = 400, mono = false) => {
    const key = `${s}|${Math.round(width)}|${size}|${weight}|${mono}`;
    let v = fitted.get(key);
    if (v === undefined) {
      v = s;
      if (measure(v, size, weight, mono) > width) {
        while (v.length > 1 && measure(v + "…", size, weight, mono) > width) v = v.slice(0, -1);
        v = v.trimEnd() + "…";
      }
      if (fitted.size > 400) fitted.clear();
      fitted.set(key, v);
    }
    return v;
  };
  const rule = (x: number, y: number, w: number, color = D.line) => rect(x, y, w, 1, color);
  /** A sentence over at most `max` lines of the width; cut with an ellipsis when it runs on. */
  const wrap = (s: string, x: number, y: number, width: number, size = 22, color = D.ink, weight = 500, max = 3) => {
    const words = s.split(/\s+/).filter(Boolean);
    const rows: string[] = [];
    let str = "",
      cut = false;
    for (let i = 0; i < words.length; i++) {
      const next = str ? str + " " + words[i] : words[i];
      if (measure(next, size, weight) > width && str) {
        rows.push(str);
        str = words[i];
        if (rows.length >= max) {
          cut = true;
          break;
        }
      } else str = next;
    }
    if (!cut && str) rows.push(str);
    rows.forEach((row, i) => {
      const last = i === rows.length - 1 && cut;
      text(last ? fit(row + " …", width, size, weight) : row, x, y + i * size * 1.32, size, color, weight);
    });
  };
  const dot = (x: number, y: number, r: number, color = D.lime) => {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  /** Slot n's picture over the box, or an empty frame while it isn't there. */
  const art = (n: number, x: number, y: number, w: number, h: number, alpha = 1) => {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    rect(x, y, w, h, tileBg);
    if (!lib.draw(ctx, n, x, y, w, h)) rect(x + 9, y + h - 24, w - 18, 2, blankInk);
    ctx.restore();
  };
  /** Picture i itself (its place in the batch's pictures), or an empty frame when there's none. */
  const artPic = (i: number, x: number, y: number, w: number, h: number, alpha = 1) => {
    if (i < 0 || !total) {
      ctx.save();
      ctx.globalAlpha *= alpha;
      rect(x, y, w, h, tileBg);
      rect(x + Math.min(9, w / 4), y + h - Math.min(24, h / 3), w - Math.min(18, w / 2), 2, blankInk);
      ctx.restore();
      return;
    }
    art(slotOf(i, total), x, y, w, h, alpha);
  };
  const requestImage = (n: number) => lib.request(n);
  const requestPic = (i: number) => {
    if (i >= 0 && total) lib.request(slotOf(i, total));
  };
  /** What's saved about the picture in slot n. */
  const pic = (n: number): VariationPicture | undefined => (total ? facts.pictures[imageIndex(n, total)] : undefined);

  if (variant === "reference") {
    light();
    return;
  }

  /* ————— the dark studies ————— */
  const label = (s: string, x: number, y: number, w = 170) => {
    rect(x, y, w, 27, D.chip);
    text(fit(s, w - 18, 11, 500, true), x + 9, y + 18, 11, D.lime, 500, true);
  };
  const heading = (n: string, s: string, x: number, y: number) => {
    text(n, x, y, 13, D.lime, 600, true);
    text(s, x + 35, y, 24, D.ink, 600);
  };
  const counter = (n: number, what: string, x: number, y: number) => {
    text(fmt(n), x, y, 48, D.ink, 600);
    text(what, x, y + 26, 12, D.muted, 400, true);
  };
  const header = () => {
    rect(0, 0, W, H, D.bg);
    rect(28, 31, 12, 12, D.lime);
    text(fit(`${facts.name} / ad research`, W - 300, 22, 650), 52, 44, 22, D.ink, 650);
    text("SAVED RESULTS", W - 205, 42, 11, D.lime, 500, true);
    text(`${elapsed.toFixed(1).padStart(4, "0")}s`, W - 88, 44, 16, D.ink, 500, true);
    rule(28, 70, W - 56);
  };
  const footer = () => {
    rule(28, H - 45, W - 56);
    const what = `${fmt(facts.ads)} ANALYSED ${facts.ads === 1 ? "AD" : "ADS"} · SAVED LABELS, DATES & ${facts.briefs ? "BRIEFS" : "PATTERNS"} · NO PAID CALLS`;
    text(fit(what, W - 300, 10, 400, true), 28, H - 22, 10, D.muted, 400, true);
    const name = { control: "01 / CONTROL ROOM", flow: "02 / CREATIVE STREAM", scanner: "03 / UNDER THE LENS" }[variant as Exclude<Variant, "reference">];
    text(name, W - 236, H - 22, 10, D.lime, 500, true);
  };
  // Each column keeps its order; only the rows off screen are recycled.
  const wall = (x: number, y: number, w: number, h: number, t: number, cols = 4, speed = 78) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const gap = 9,
      cw = (w - gap * (cols - 1)) / cols,
      ch = cw * 1.43,
      step = ch + gap;
    for (let c = 0; c < cols; c++) {
      const travel = t * speed * (c % 2 ? 0.83 : 1) + c * step * 0.3,
        first = Math.floor(travel / step),
        offset = travel % step;
      for (let row = -1; row < Math.ceil(h / step) + 1; row++) {
        const n = (first + row + 4) * cols + c;
        const yy = y + row * step - offset;
        art(n, x + c * (cw + gap), yy, cw, ch);
        stroke(x + c * (cw + gap), yy, cw, ch, D.tileStroke);
        const chip = pic(n)?.label;
        if (cw > 90 && chip) label(chip, x + c * (cw + gap) + 5, yy + ch - 28, Math.min(cw - 10, 140));
      }
      for (let k = 0; k < 5; k++) requestImage((first + Math.ceil(h / step) + k + 4) * cols + c);
    }
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, withAlpha(D.bg, 0.8));
    grad.addColorStop(0.1, withAlpha(D.bg, 0));
    grad.addColorStop(0.88, withAlpha(D.bg, 0));
    grad.addColorStop(1, D.bg);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    // A single slow sweep, not a flashing full-wall highlight.
    const sy = y + h * (0.18 + 0.64 * ((t * 0.18) % 1));
    rect(x, sy, w, 1, D.sweep);
    ctx.restore();
  };
  const graph = (x: number, y: number, w: number, h: number, t: number, { thumbs = false, from = null as number[] | null } = {}) => {
    void t;
    const { points, xStep, yStep, line } = facts.map;
    const l = 34,
      r = 12,
      top = 28,
      bot = 32,
      gw = w - l - r,
      gh = h - top - bot;
    const px = (v: number) => x + l + v * gw,
      py = (v: number) => y + top + (1 - v) * gh;
    text("OBSERVED VARIANTS ↑", x + l, y + 12, 10, D.muted, 400, true);
    rect(px(line), y + top, gw * (1 - line), gh, D.wash);
    for (let j = 0; j <= 4; j++) {
      rule(x + l, py(j / 4), gw, D.grid);
      text(String(j * yStep), x + 4, py(j / 4) + 4, 10, D.muted, 400, true);
      text(`${j * xStep}d`, px(j / 4) - 10, y + h - 10, 10, D.muted, 400, true);
    }
    ctx.save();
    ctx.setLineDash([3, 6]);
    ctx.strokeStyle = D.dash;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(line), y + top);
    ctx.lineTo(px(line), y + top + gh);
    ctx.stroke();
    ctx.restore();
    text("60 DAYS", px(line) + 8, y + 43, 10, D.lime, 400, true);
    let count = 0;
    points.forEach((pt, i) => {
      const birth = (i / points.length) * 0.88;
      const age = (p - birth) * duration;
      if (thumbs && age > -3 && age < 2.4) requestPic(pt.picture);
      if (age < 0) return;
      count++;
      const a = ease(age / 0.85),
        tx = px(pt.x),
        ty = py(pt.y);
      const color = pt.long ? (D.palette[pt.group] ?? D.ink) : D.muted;
      let dx = tx,
        dy = mix(ty + 18, ty, a);
      if (from && age < 1.25) {
        const q = smooth(age / 1.25);
        dx = mix(from[0], tx, q);
        dy = mix(from[1], ty, q) - Math.sin(q * Math.PI) * 95;
        ctx.save();
        ctx.globalAlpha = 0.15 * (1 - q);
        ctx.strokeStyle = D.palette[pt.group] ?? D.ink;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(from[0], from[1]);
        ctx.quadraticCurveTo((from[0] + tx) / 2, Math.min(from[1], ty) - 90, tx, ty);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.globalAlpha = a * 0.85;
      if (thumbs && age < 2.4) {
        const s = mix(48, 10, smooth(age / 2.4));
        artPic(pt.picture, dx - s / 2, dy - s / 2, s, s);
        stroke(dx - s / 2, dy - s / 2, s, s, color);
      } else dot(dx, dy, 2.5 + pt.y * 3.5, color);
      ctx.restore();
    });
    text("DAYS SINCE REPORTED START →", x + w - 250, y + h + 13, 10, D.muted, 400, true);
    return count;
  };
  const patterns = (x: number, y: number, w: number, rows = 4) => {
    text("PATTERNS IN THIS BATCH", x, y, 11, D.muted, 500, true);
    text("60+ DAYS", x + w - 87, y, 10, D.muted, 400, true);
    const list = facts.patterns.slice(0, rows);
    if (!list.length) text("Patterns show up as ads are analysed.", x, y + 32, 14, D.muted, 500);
    list.forEach((pattern, i) => {
      const yy = y + 32 + i * 48,
        share = (pattern.share ?? 0) * ease(p * 2.1);
      text(fit(pattern.name, w * 0.59 - 14, 14, 500), x, yy, 14, D.ink, 500);
      rect(x + w * 0.59, yy - 9, w * 0.24, 4, D.track);
      rect(x + w * 0.59, yy - 9, w * 0.24 * share, 4, D.palette[i]);
      text(pattern.share === null ? "—" : `${Math.round(share * 100)}%`, x + w - 45, yy + 1, 16, D.palette[i], 500, true);
      rule(x, yy + 17, w);
    });
  };
  const briefCard = (x: number, y: number, w: number, h: number, i: number, done = 1) => {
    rect(x, y, w, h, D.card);
    stroke(x, y, w, h, D.cardStroke);
    const cards = facts.cards;
    if (!cards.length) {
      text("NO BRIEFS YET", x + 18, y + 27, 10, D.lime, 500, true);
      wrap("Briefs written for this batch on the research page appear here.", x + 18, y + 59, w - 36, w > 380 ? 27 : 22, D.muted, 550, 2);
      return;
    }
    const k = ((i % cards.length) + cards.length) % cards.length,
      card = cards[k];
    const tag = `${card.kind === "brief" ? "BRIEF" : "TEST"} ${String(k + 1).padStart(2, "0")} / ${card.title.toUpperCase()}`;
    text(fit(tag, w - 36, 10, 500, true), x + 18, y + 27, 10, D.lime, 500, true);
    wrap(card.text, x + 18, y + 59, w - 36, w > 380 ? 27 : 22, D.ink, 550, 2);
    const iy = y + h - 64;
    artPic(card.pictures[0] ?? -1, x + 18, iy, 34, 43);
    const bx = x + w * 0.65;
    text(fit(card.notes[0], bx - x - 75, 11), x + 63, iy + 15, 11, D.muted);
    text(fit(card.notes[1], bx - x - 75, 10), x + 63, iy + 32, 10, D.muted);
    for (let j = 0; j < 3; j++) {
      rect(bx, iy + 5 + j * 13, w * 0.2, 3, D.track);
      const score = card.scores[j];
      if (score) rect(bx, iy + 5 + j * 13, w * 0.2 * clamp(score.value / 100) * done, 3, D.lime);
    }
  };
  const briefFeed = (x: number, y: number, w: number, h: number, t: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const ch = 194,
      gap = 14,
      phase = Math.max(0, t - 1.8) / 3.2,
      index = Math.floor(phase),
      offset = smooth(phase - index) * 28;
    // Cards drift together; the next one enters from below.
    for (let j = -1; j < 4; j++) {
      const k = index + j;
      if (k < 0) continue;
      const yy = y + (j + 1) * (ch + gap) - offset - (phase - index) * (ch + gap - 28);
      ctx.save();
      ctx.globalAlpha = clamp((t - 0.8) / 1);
      briefCard(x, yy, w, ch, k);
      ctx.restore();
    }
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, withAlpha(D.bg, 0));
    g.addColorStop(0.82, withAlpha(D.bg, 0));
    g.addColorStop(1, D.bg);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  };
  const families = () => (facts.creatives ? Math.min(facts.creatives, Math.floor((p / 0.88) * facts.creatives) + 1) : 0);

  const control = (t: number) => {
    if (!portrait) {
      const x1 = 28,
        x2 = 504,
        x3 = 990,
        cw = 444;
      heading("01", "Read the creative.", x1, 116);
      heading("02", "Find the patterns.", x2, 116);
      heading("03", "Make it your own.", x3, 116);
      counter(facts.ads * p, "ads analysed", x1, 184);
      counter(facts.labels * p, "typed decisions", x1 + 233, 184);
      wall(x1, 235, cw, 650, t, 4, 88);
      counter(families(), "creative families", x2, 184);
      text("REAL DATA", x2 + 266, 180, 22, D.lime, 500, true);
      graph(x2, 242, cw, 378, t);
      patterns(x2, 678, cw, 5);
      briefFeed(x3, 151, W - x3 - 28, 748, t);
      rect(482, 99, 1, H - 167, D.line);
      rect(968, 99, 1, H - 167, D.line);
    } else {
      heading("01", "Read the creative.", 28, 116);
      heading("02", "Find the patterns.", 548, 116);
      counter(facts.ads * p, "ads analysed", 28, 189);
      counter(facts.labels * p, "typed decisions", 275, 189);
      wall(28, 242, 484, 665, t, 4, 80);
      graph(540, 170, 510, 421, t);
      patterns(556, 659, 480, 5);
      heading("03", "Make it your own.", 28, 953);
      briefCard(28, 983, 496, 240, Math.floor(t / 3));
      briefCard(548, 983, 504, 240, Math.floor(t / 3) + 1);
    }
  };
  const flow = (t: number) => {
    const wallW = portrait ? 300 : 370,
      gx = wallW + 64,
      gw = W - gx - 28,
      gy = portrait ? 273 : 245,
      gh = portrait ? 605 : 490;
    text(`From ${fmt(facts.ads)} ${facts.ads === 1 ? "ad" : "ads"}`, 28, 130, portrait ? 48 : 56, D.ink, 550);
    text("to your next idea.", 28, 193, portrait ? 48 : 56, D.lime, 550);
    text("A REPLAY / THE BATCH'S SAVED RESEARCH", W - 411, 108, 10, D.muted, 500, true);
    wall(28, 250, wallW, portrait ? 638 : 505, t, 3, 115);
    graph(gx, gy, gw, gh, t, { thumbs: true, from: [wallW + 40, gy + gh * 0.5] });
    text(fmt(facts.ads * p), W - 320, 185, 42, D.lime, 550);
    text("ADS ANALYSED", W - 161, 183, 10, D.muted, 500, true);
    const by = portrait ? 946 : 789,
      bw = (W - 80) / 2;
    heading("↳", "The research becomes a brief.", 28, by - 24);
    briefCard(28, by, bw, portrait ? 281 : 153, Math.floor(t / 4));
    briefCard(52 + bw, by, bw, portrait ? 281 : 153, Math.floor(t / 4) + 1);
  };
  const scanner = (t: number) => {
    const stripY = 91,
      stripH = portrait ? 146 : 105,
      cw = stripH * 0.75,
      step = cw + 8,
      travel = t * 92,
      first = Math.floor(travel / step),
      offset = travel % step;
    ctx.save();
    ctx.beginPath();
    ctx.rect(28, stripY, W - 56, stripH);
    ctx.clip();
    for (let i = -1; i < Math.ceil(W / step) + 1; i++) art(first + i + 40, 28 + i * step - offset, stripY, cw, stripH);
    ctx.restore();
    const top = portrait ? 281 : 234,
      heroW = portrait ? 335 : 294,
      heroH = portrait ? 416 : 360,
      cycle = t / 2.8,
      idx = Math.floor(cycle),
      q = cycle - idx,
      transition = smooth(q / 0.22);
    text("UNDER THE LENS", 28, top - 19, 11, D.lime, 600, true);
    art(340 + idx, 28, top, heroW, heroH);
    if (q < 0.22 && idx > 0) art(339 + idx, 28, top, heroW, heroH, 1 - transition);
    stroke(28, top, heroW, heroH, D.lens);
    const sy = top + heroH * smooth(q);
    rect(28, sy, heroW, 2, D.lime);
    const scan = ctx.createLinearGradient(0, sy - 45, 0, sy);
    scan.addColorStop(0, withAlpha(D.lime, 0));
    scan.addColorStop(1, withAlpha(D.lime, 0.15));
    ctx.fillStyle = scan;
    ctx.fillRect(28, sy - 45, heroW, 45);
    const dx = heroW + 67,
      dw = portrait ? W - dx - 28 : 460;
    text("One creative.", dx, top + 45, 42, D.ink, 550);
    text("Seven decisions.", dx, top + 96, 42, D.lime, 550);
    // The creative under the lens, read out: what was saved for it.
    const hero = pic(340 + idx);
    ["HOOK", "FORMAT", "ANGLE", "OFFER", "PROOF", "OBJECTION", "CTA"].forEach((field, i) => {
      const yy = top + 140 + i * 31,
        a = ease((q * 2.8 - i * 0.1) / 0.5),
        saved = hero?.fields.find((f) => f.name === field);
      ctx.save();
      ctx.globalAlpha = 0.2 + 0.8 * a;
      text(field, dx, yy, 10, D.muted, 500, true);
      text(fit(saved?.value ?? "—", dw - 96 - 116 - 12, 16, 500), dx + 116, yy, 16, D.ink, 500);
      rect(dx + dw - 96, yy - 8, 90 * a * (saved ? (saved.confidence ?? 1) : 0), 3, D.palette[i % 6]);
      ctx.restore();
    });
    if (!portrait) {
      const bx = 885;
      heading("↳", "Creative direction", bx, top + 3);
      briefCard(bx, top + 28, W - bx - 28, 240, idx);
      counter(facts.ads * p, "ads analysed", bx, top + 332);
      counter(facts.labels * p, "typed decisions", bx + 242, top + 332);
    }
    const gy = portrait ? 763 : 653,
      gh = portrait ? 448 : 257;
    heading("02", "The patterns build as it reads.", 28, gy - 13);
    graph(28, gy + 19, portrait ? W - 56 : 785, gh, t, { thumbs: true, from: [190, top + heroH] });
    if (!portrait) patterns(885, gy + 28, W - 913, 4);
    else {
      text(fmt(facts.ads * p), W - 300, gy - 16, 31, D.lime, 550);
      text("ADS", W - 132, gy - 17, 11, D.muted, 500, true);
    }
    for (let k = 1; k < 5; k++) requestImage(340 + idx + k);
  };

  header();
  ({ control, flow, scanner })[variant](elapsed);
  footer();

  /* ————— the light study: three columns on white ————— */
  function light() {
    const L = {
      bg: theme.paperRaised,
      card: theme.paper,
      ink: theme.ink,
      grey: theme.inkSoft,
      faint: theme.inkFaint,
      border: theme.line,
      accent: theme.forest,
      edge: theme.forestDeep,
      track: theme.paperSunken,
      negative: theme.clay,
      quiet: theme.slate,
    };
    tileBg = L.track;
    blankInk = L.border;
    const t = elapsed,
      all = facts.ads,
      travel = feedTravel(t),
      scanned = scannedBy(t, all),
      scanRate = scanned - scannedBy(t - 1, all),
      share = all ? scanned / all : 0,
      cost = facts.cost === null ? null : facts.cost * share,
      cards = facts.cards,
      // The batch's cards come out as its ads are scanned, the last with the last ad.
      perCard = cards.length ? all / cards.length : Infinity,
      written = cards.length ? Math.min(cards.length, Math.floor(scanned / perCard + 1e-9)) : 0,
      writtenRate = written - (cards.length ? Math.min(cards.length, Math.floor(scannedBy(t - 1, all) / perCard + 1e-9)) : 0),
      scanProgress = scanned === 0 ? 0 : Math.min(all, 1 + (travel - 1.5) / (FEED_STEP / 4)),
      scores = cards.slice(0, written).reduce((sum, c) => sum + (c.kind === "brief" ? c.scores.length : 0), 0);
    rect(0, 0, 2048, 1128, L.bg);
    rect(50, 26, 13, 13, L.accent);
    text("Ad Researcher", 80, 42, 21, L.ink, 650);
    text("Scans the Meta Ad Library, finds long-running patterns, then helps write your next ad brief.", 413, 39, 14, L.grey);
    // The creator whose ads these are, where the light study names its source.
    ctx.save();
    ctx.beginPath();
    ctx.arc(1505, 33, 15, 0, Math.PI * 2);
    ctx.clip();
    rect(1490, 18, 30, 30, L.accent);
    if (avatar) ctx.drawImage(avatar, 1490, 18, 30, 30);
    else text((facts.name.trim()[0] ?? "?").toUpperCase(), 1499, 39, 16, L.ink, 650);
    ctx.restore();
    // Where the light study names its source: the name as large as fits before the divider.
    let nameSize = 20;
    while (measure(facts.name, nameSize, 600) > 82 && nameSize > 13) nameSize--;
    text(fit(facts.name, 82, nameSize, 600), 1527, 39, nameSize, L.ink, 600);
    rect(1616, 21, 1, 23, L.border);
    dot(1655, 33, 3, L.edge);
    text(
      `Saved run · ${t.toFixed(1)}s elapsed · ${cost === null ? "no paid calls" : `$${cost.toFixed(2)} analysis cost`}`,
      1670,
      39,
      14,
      L.grey,
    );
    rule(50, 63, 1968, L.border);
    rect(689, 88, 1, 1022, L.border);
    rect(1380, 88, 1, 1022, L.border);
    const section = (num: string, what: string, x: number) => {
      // The accent is a fill: the number sits on it, in ink.
      rect(x - 5, 96, measure(num, 15, 600, true) + 10, 24, L.accent);
      text(num, x, 114, 15, L.ink, 600, true);
      text(what, x + 32, 113, 24, L.ink, 600);
    };
    section("01", "Scan the Ad Library", 50);
    section("02", "Jev classifies the ad", 740);
    section("03", cards.length && cards[0].kind === "test" ? "Turn patterns into tests to run" : "Turn patterns into original briefs", 1428);
    const stat = (x: number, w: number, value: string, label: string | string[], sub?: string) => {
      rect(x, 139, w, 92, L.card);
      stroke(x, 139, w, 92, L.border);
      const rightX = x + 155,
        rightWidth = w - 171,
        valueWidth = rightX - x - 28;
      let valueSize = 46;
      while (measure(value, valueSize, 600) > valueWidth && valueSize > 28) valueSize--;
      text(value, x + 16, 201, valueSize, L.ink, 600);
      if (Array.isArray(label)) label.forEach((line, i) => text(line, rightX, 169 + i * 21, 16, L.grey));
      else wrap(label, rightX, 169, rightWidth, 16, L.grey, 400, 2);
      if (sub) {
        let subSize = 15;
        while (measure(sub, subSize, 400) > rightWidth && subSize > 11) subSize--;
        text(fit(sub, rightWidth, subSize), rightX, 215, subSize, L.grey);
      }
      return { rightX, rightWidth };
    };
    const scannedCard = stat(50, 289, fmt(scanned), "ads scanned");
    for (let row = 0; row < 5; row++)
      for (let col = 0; col < 14; col++) {
        const lit = rnd(col + row * 17 + scanned) > 0.56;
        rect(scannedCard.rightX + col * 8, 185 + row * 7, 5, 5, lit ? L.accent : L.track);
      }
    const rateCard = stat(348, 289, String(scanRate), ["ads read", "per second"]);
    rect(rateCard.rightX, 209, rateCard.rightWidth, 9, L.track);
    rect(rateCard.rightX, 209, rateCard.rightWidth * clamp(scanRate / 20), 9, L.accent);
    stat(740, 289, fmt(scanned * facts.perAd), "judgments", `${facts.perAd} per ad`);
    stat(
      1039,
      289,
      cost === null ? "—" : "$" + cost.toFixed(2),
      "analysis cost",
      cost === null || !all ? "not recorded" : `$${(facts.cost! / all).toFixed(4)} per ad`,
    );
    const scored = cards.find((c) => c.kind === "brief" && c.scores.length);
    stat(1428, 289, fmt(scores), "scores given", scored ? scored.scores.map((s) => s.name.toLowerCase()).join(", ") : "no briefs reviewed yet");
    stat(1728, 290, fmt(written), cards.length && cards[0].kind === "test" ? "patterns to test" : "ad briefs written", `${writtenRate} per second`);

    /* a horizontal feed behind the stationary scoring edge */
    ctx.save();
    ctx.beginPath();
    ctx.rect(50, 246, 588, 864);
    ctx.clip();
    const tw = 115,
      th = 184,
      step = FEED_STEP,
      scanX = 496;
    for (let row = 0; row < 4; row++) {
      const start = Math.floor((travel + (row * step) / 4) / step);
      for (let ahead = 6; ahead < 9; ahead++) requestImage(80 + (start + ahead) * 4 + row);
    }
    for (let row = 0; row < 4; row++) {
      const rowTravel = travel + (row * step) / 4,
        offset = rowTravel % step,
        start = Math.floor(rowTravel / step);
      for (let col = -1; col < 6; col++) {
        const x = 50 + col * step - offset,
          y = 246 + row * 220,
          n = 80 + (start + col) * 4 + row,
          about = pic(n);
        const dim = x + tw / 2 > scanX;
        ctx.save();
        if (dim) ctx.filter = "grayscale(1)";
        art(n, x, y, tw, th);
        ctx.restore();
        if (dim) rect(x, y, tw, th, withAlpha(L.bg, 0.53));
        // Read: the ones that ran sixty days or more are marked.
        if (!dim && about?.long) stroke(x, y, tw, th, L.edge, 3);
        if (about && about.uses > 1) {
          rect(x + tw - 34, y + 6, 30, 21, withAlpha(L.ink, 0.85));
          text("×" + about.uses, x + tw - 31, y + 21, 14, L.card, 500);
        }
        if (about?.video) {
          rect(x + 3, y + th - 31, tw - 6, 27, withAlpha(L.ink, 0.85));
          text("● video", x + 10, y + th - 11, 13, L.card);
        }
        if (about?.days != null) text(`${about.days}d`, x + 5, y + th + 20, 15, dim ? L.faint : L.ink);
      }
    }
    rect(scanX - 1, 243, 4, 866, L.accent);
    text("scoring", scanX + 10, 258, 17, L.ink, 500, true);
    ctx.restore();

    /* the cloud: every scanned ad on stable axes, with a bounded region for the 60+ day ones */
    const gx = 763,
      gy = 271,
      gw = 563,
      gh = 286,
      cut = gx + LONG_FROM * gw;
    rule(gx, gy, gw, L.border);
    rule(gx, gy + gh, gw, L.border);
    rect(cut, 252, gx + gw - cut, 302, withAlpha(L.accent, 0.1));
    stroke(cut, 252, gx + gw - cut, 302, withAlpha(L.edge, 0.6));
    let longRunning = 0;
    for (let i = 0; i < scanned; i++) if (facts.dots[i]?.long) longRunning++;
    text(`60+ days · ${fmt(longRunning)} ${longRunning === 1 ? "ad" : "ads"}`, cut + 210, 278, 19, L.ink, 600);
    ctx.save();
    ctx.translate(749, 442);
    ctx.rotate(-Math.PI / 2);
    text("Variants", 0, 0, 16, L.grey);
    ctx.restore();
    text("Days live", 1006, 576, 17, L.grey);
    for (let i = 0; i < scanned; i++) {
      const d = facts.dots[i];
      if (!d) continue;
      const a = ease((scanned - i) / 8),
        xx = gx + d.x * gw,
        yy = gy + gh - d.y * gh;
      const activity = 0.5 + 0.5 * Math.sin(t * 2.4 + i * 1.93);
      ctx.save();
      ctx.globalAlpha = (0.45 + 0.5 * a) * (0.76 + activity * 0.24);
      const r = ((d.long ? 2.8 : 1.4) + d.size * a) * (0.88 + activity * 0.12);
      if (d.long) {
        dot(xx, yy + 8 * (1 - a), r + 0.8, withAlpha(L.ink, 0.35));
        dot(xx, yy + 8 * (1 - a), r, L.accent);
      } else dot(xx, yy + 8 * (1 - a), r, L.faint);
      ctx.restore();
    }

    /* the patterns, each with its own strip of examples */
    text("Pattern", 740, 650, 17, L.grey);
    text("Their ads", 910, 650, 17, L.grey);
    text("60d vs average", 1118, 650, 17, L.grey);
    text("Days", 1281, 650, 17, L.grey);
    rule(740, 665, 588, L.border);
    const stripSpeed = [61, 24, 48, 18, 67, 29];
    facts.patterns.slice(0, 6).forEach((pattern, i) => {
      const y = 680 + i * 70;
      wrap(pattern.name, 740, y + 25, 158, 17, L.ink, 550, 2);
      const distance = t * stripSpeed[i],
        firstThumb = Math.floor(distance / 50),
        thumbOffset = distance % 50,
        own = pattern.pictures,
        thumb = (j: number) => (own.length ? own[(firstThumb + j) % own.length] : -1);
      for (let j = 0; j < 9; j++) requestPic(thumb(j));
      ctx.save();
      ctx.beginPath();
      ctx.rect(911, y - 5, 198, 59);
      ctx.clip();
      for (let j = 0; j < 5; j++) artPic(thumb(j), 911 + j * 50 - thumbOffset, y - 5, 48, 59);
      ctx.restore();
      const lift = pattern.lift;
      const c = lift !== null && lift < 1 ? L.negative : L.ink,
        ww = 65;
      rect(1118, y + 15, ww, 12, L.track);
      rect(1118, y + 15, ww * clamp((lift ?? 0) / 2.6) * ease(p * 2), 12, lift !== null && lift < 1 ? L.negative : L.accent);
      text(lift === null ? "—" : lift.toFixed(1) + "×", 1212, y + 31, 24, c, 600);
      text(pattern.days === null ? "—" : pattern.days + "d", 1285, y + 28, 17, L.grey);
      rule(740, y + 53, 588, L.border);
    });
    if (!facts.patterns.length) text("Patterns show up as ads are analysed.", 740, 705, 17, L.grey);

    /* a slowly moving list of what's written out, with the score column in its own place */
    ctx.save();
    ctx.beginPath();
    ctx.rect(1428, 246, 590, 865);
    ctx.clip();
    const stepBrief = 170,
      travelBrief = cards.length ? Math.max(0, scanProgress / perCard - 6) * stepBrief : 0,
      first = Math.floor(travelBrief / stepBrief),
      offsetBrief = travelBrief % stepBrief;
    for (let row = -1; row < 7; row++) {
      const i = first + row,
        y = 246 + row * stepBrief - offsetBrief;
      if (i < 0 || i >= written) continue;
      const card = cards[i];
      rect(1428, y, 590, 158, L.card);
      stroke(1428, y, 590, 158, L.border);
      text(fit(`${card.kind === "brief" ? "Brief" : "Test"} ${String(i + 1).padStart(2, "0")} · ${card.title}`, 370, 16, 500, true), 1445, y + 24, 16, L.ink, 500, true);
      wrap(card.kind === "brief" ? `“${card.text}”` : card.text, 1445, y + 50, 349, 19, L.ink, 550, 2);
      text(card.kind === "brief" ? "modelled on" : "examples", 1445, y + 125, 16, L.grey);
      if (card.pictures.length) {
        artPic(card.pictures[0], 1552, y + 93, 44, 51);
        if (card.pictures[1] !== undefined) artPic(card.pictures[1], 1599, y + 93, 44, 51);
      } else text("—", 1552, y + 125, 16, L.grey);
      text(card.figure === null ? "—" : `${card.figure}${card.unit}`, 1820, y + 43, 42, L.ink, 600);
      for (let j = 0; j < 3; j++) {
        const yy = y + 76 + j * 30,
          score = card.scores[j];
        if (!score) continue;
        text(fit(score.name, 100, 17), 1820, yy, 17, L.grey);
        rect(1928, yy - 9, 72, 7, L.track);
        rect(1928, yy - 9, ((72 * score.value) / 100) * ease(p * 4), 7, j === 0 ? L.accent : L.quiet);
      }
      if (!card.scores.length) text("Not reviewed yet", 1820, y + 76, 17, L.grey);
    }
    if (!cards.length) {
      text("No briefs yet", 1445, 290, 19, L.grey, 550);
      text("Briefs written for this batch on the research page appear here.", 1445, 320, 16, L.grey);
    }
    ctx.restore();

    /* the two small, circular hand-off markers on the column dividers */
    for (const x of [689, 1380]) {
      dot(x, 600, 24, L.accent);
      ctx.strokeStyle = L.ink;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 5, 591);
      ctx.lineTo(x + 5, 600);
      ctx.lineTo(x - 5, 609);
      ctx.stroke();
    }
  }
}
