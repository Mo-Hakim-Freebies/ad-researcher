#!/usr/bin/env node
/**
 * npm run demo:generate — builds the built-in demo batch in this app's own data shape:
 *
 *   demo/db/ad_researcher_runs.json, …_ads.json, …_labels.json, …_briefs.json   (the tables, as ./data keeps them)
 *   demo/storage/ad-researcher/local/<batch>/frames/<ad>/<n>.jpg               (each ad's prepared frames)
 *
 * Everything in it is made up. "Northwind Coaching (demo brand)" is a fictional online business-coaching brand; its
 * 36 ads, copy, dates and labels are invented, and its creatives are drawn from shapes, colours and text (illustrated
 * silhouettes at most), never photos of real people. The labels are in Jev's seven dimensions and marked as demo
 * labels: no model was called and nothing was billed.
 *
 * The app reads the demo alongside your own batches while you have none, and always under `npm run demo`
 * (src/lib/local-db). It can't be changed from the app.
 *
 * The output is committed, so nobody else needs to run this.
 */
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "demo");
const BRAND = "Northwind Coaching (demo brand)";
const WORKSPACE = "local";
const COLLECTED = Date.parse("2026-12-01T09:00:00.000Z");
const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString();
/** The analysis version the app's Jev request has (src/lib/ad-researcher/providers.ts), so Analyse leaves the demo be. */
const JEV_VERSION = "jev-vision-v1";
/** The frame format the app prepares (src/lib/ad-researcher/evidence.ts). */
const VISUAL_VERSION = "creative-jpeg-v2";
const DEMO_MODEL = "demo labels (made up: no model was called)";

/** A steady id for a name: a version-4-shaped UUID, so the app takes it as any batch's or ad's own. */
function uuid(name) {
  const h = createHash("sha256").update("northwind-demo:" + name).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** A creative family: sixteen hex characters, as the app's fingerprints are. */
const familyOf = (name) => createHash("sha256").update("northwind-family:" + name).digest("hex").slice(0, 16);

/* ————————————————————————————— the ads
 * key, days it ran, still running?, hook, format, offer, kind, family (shared = the same creative)
 */
const ADS = [
  // Opening on a frustration: 11 ads, median 41 days.
  ["F01", 74, true, "frustration", "talking_head", "workshop", "video"],
  ["F02", 63, true, "frustration", "talking_head", "workshop", "video"],
  ["F03", 58, true, "frustration", "testimonial", "discount", "video"],
  ["F04", 52, true, "frustration", "talking_head", "workshop", "video", "fam-b"],
  ["F05", 47, true, "frustration", "talking_head", "workshop", "video", "fam-b"],
  ["F06", 41, true, "frustration", "graphic", "free_resource", "image"],
  ["F07", 38, true, "frustration", "talking_head", "course", "video"],
  ["F08", 30, true, "frustration", "creator_demo", "trial", "video"],
  ["F09", 22, false, "frustration", "graphic", "free_resource", "image"],
  ["F10", 16, false, "frustration", "comparison", "none", "image"],
  ["F11", 9, false, "frustration", "founder", "course", "video"],
  // Everything else: 25 ads, median 12 days.
  ["R01", 118, true, "result", "talking_head", "workshop", "video", "fam-a"],
  ["R02", 96, true, "curiosity", "graphic", "workshop", "image"],
  ["R03", 88, true, "mistake", "talking_head", "free_resource", "video"],
  ["R04", 69, true, "contradiction", "talking_head", "course", "video"],
  ["R05", 55, true, "curiosity", "creator_demo", "none", "video"],
  ["R06", 35, true, "result", "talking_head", "workshop", "video", "fam-a"],
  ["R07", 31, true, "result", "testimonial", "course", "video"],
  ["R08", 27, true, "curiosity", "graphic", "free_resource", "image"],
  ["R09", 23, true, "direct", "testimonial", "workshop", "video"],
  ["R10", 19, true, "offer", "graphic", "discount", "image", "fam-c"],
  ["R11", 17, true, "result", "founder", "free_resource", "video"],
  ["R12", 14, false, "mistake", "comparison", "trial", "image"],
  ["R13", 12, true, "curiosity", "talking_head", "workshop", "video"],
  ["R14", 11, false, "result", "graphic", "none", "image"],
  ["R15", 11, true, "curiosity", "testimonial", "course", "video"],
  ["R16", 10, true, "direct", "creator_demo", "trial", "video"],
  ["R17", 10, false, "offer", "graphic", "discount", "image", "fam-c"],
  ["R18", 9, true, "contradiction", "testimonial", "none", "video"],
  ["R19", 8, true, "mistake", "comparison", "free_resource", "image"],
  ["R20", 7, false, "result", "graphic", "none", "image"],
  ["R21", 6, false, "direct", "founder", "course", "video"],
  ["R22", 5, true, "curiosity", "talking_head", "free_resource", "video"],
  ["R23", 4, true, "contradiction", "creator_demo", "discount", "video"],
  ["R24", 3, false, "result", "testimonial", "none", "video"],
  ["R25", 2, false, "mistake", "graphic", "free_resource", "image"],
];

/* ————————————————————————————— the words */

const HOOKS = {
  frustration: [
    "Tired of working 60-hour weeks and still missing your revenue goal?",
    "Still stuck at the same income as last year, no matter how hard you push?",
    "Sick of posting every day and hearing nothing back?",
    "Fed up with discovery calls that end in “I’ll think about it”?",
    "Exhausted from chasing clients who never pay on time?",
    "Frustrated that your best months are followed by empty ones?",
    "Feel like you’re the bottleneck in your own business?",
    "Drowning in admin instead of doing the work you love?",
    "Burned out from saying yes to every low-paying client?",
    "Annoyed that competitors with half your skill book twice the clients?",
    "Done guessing what to post, price or pitch next?",
  ],
  result: [
    "How a two-person studio booked 14 new clients in 30 days.",
    "From 3 to 11 paying clients in one quarter, without ads.",
    "The 20-minute weekly plan our members use to fill their calendar.",
    "One email sequence, 9 discovery calls booked in a week.",
    "How one coach raised her prices and kept every client.",
    "What changed when this coach stopped offering free calls.",
    "The simple offer that doubled a consultant’s pipeline.",
  ],
  curiosity: [
    "What do coaches who sell out every program do on Monday mornings?",
    "Why do some service businesses grow in a slow economy?",
    "Which one question closes more sales calls than any script?",
    "What would you do with 10 extra hours a week?",
    "Where do your best clients actually come from?",
    "Ever wondered why your ads get clicks but no calls?",
  ],
  mistake: [
    "The pricing mistake that keeps most new coaches underpaid.",
    "Stop sending proposals before you do this one thing.",
    "Most consultants lose clients in the first week. Here’s why.",
    "The onboarding mistake that quietly kills referrals.",
  ],
  contradiction: [
    "You don’t need a bigger audience to grow your coaching business.",
    "Posting more won’t fix an offer nobody understands.",
    "Cheaper prices are not why clients say no.",
  ],
  direct: [
    "Northwind Coaching helps service businesses grow without burning out.",
    "Meet the Northwind team: business coaches for small service firms.",
    "Northwind Coaching: practical growth coaching for solo founders.",
  ],
  offer: ["This week only: 30% off the Growth Sprint program.", "This week only: 30% off the Growth Sprint program."],
};
const BODIES = [
  "We walk you through the exact steps, one week at a time.",
  "You’ll leave with a plan you can use the same afternoon.",
  "No fluff, no 40-slide decks: just what works for small teams.",
  "Built for coaches, consultants and service businesses.",
  "Our members use it to win back their evenings.",
];
const CLOSES = {
  workshop: ["Join our free live training on Thursday. Save your seat below.", "Register for the free 60-minute workshop. Seats are limited."],
  free_resource: ["Download the free 12-page Client Roadmap.", "Grab the free pricing checklist below."],
  course: ["Apply for the 8-week Growth Sprint coaching program.", "Book a call to see if the Growth Sprint program is a fit."],
  discount: ["Enroll this week and save 30%.", "Use the link to claim 30% off before Sunday."],
  trial: ["Try the first module for $1.", "Start a 7-day trial of the member library."],
  none: ["Follow along for more tips like this.", "More every week on our page."],
};
const HEADLINES = {
  workshop: ["Free live training: Fill your calendar", "Free workshop: Price with confidence"],
  free_resource: ["Free Client Roadmap", "Free pricing checklist"],
  course: ["Growth Sprint: 8-week program", "Apply for Growth Sprint"],
  discount: ["30% off Growth Sprint", "Save 30% this week"],
  trial: ["First module for $1", "7-day trial"],
  none: ["Northwind Coaching", "Weekly growth tips"],
};
const ANGLE = { workshop: "education", course: "education", free_resource: "business_growth", discount: "price", trial: "convenience", none: "business_growth" };
const CTA = { workshop: "signup", free_resource: "learn", course: "book", discount: "buy", trial: "signup", none: "learn" };
const PROOF = { testimonial: "testimonial", founder: "source", comparison: "comparison", creator_demo: "demo", graphic: "numbers", talking_head: "none" };
const OBJECTION = { frustration: "effort", result: "effectiveness", curiosity: "none", mistake: "effectiveness", contradiction: "suitability", direct: "trust", offer: "price" };

/** A steady pseudo-random number in [0, 1) for a key, so every run builds the same demo. */
function rnd(key) {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}
const conf = (key, lo = 0.62, hi = 0.97) => Math.round((lo + rnd(key) * (hi - lo)) * 100) / 100;

/* ————————————————————————————— the pictures (shapes and text only) */

const PALETTES = [
  ["#1f3a5f", "#f4d35e", "#ffffff"],
  ["#2d6a4f", "#b7e4c7", "#ffffff"],
  ["#7f3c8d", "#f2b5d4", "#ffffff"],
  ["#e76f51", "#264653", "#ffffff"],
  ["#264653", "#e9c46a", "#ffffff"],
  ["#3d405b", "#81b29a", "#ffffff"],
  ["#0b6e4f", "#fcbf49", "#ffffff"],
];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[“”]/g, '"').replace(/’/g, "'");
function wrap(text, width) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > width) {
      lines.push(line.trim());
      line = w;
    } else line += " " + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}
const textBlock = (lines, x, y, size, color, weight = 700, anchor = "start") =>
  lines.map((l, i) => `<text x="${x}" y="${y + i * size * 1.18}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(l)}</text>`).join("");

/** An illustrated silhouette: a head and shoulders, flat colour. Not anyone in particular. */
const silhouette = (cx, cy, s, color) =>
  `<g fill="${color}"><circle cx="${cx}" cy="${cy}" r="${48 * s}"/><path d="M ${cx - 110 * s} ${cy + 175 * s} Q ${cx - 105 * s} ${cy + 62 * s} ${cx} ${cy + 60 * s} Q ${cx + 105 * s} ${cy + 62 * s} ${cx + 110 * s} ${cy + 175 * s} Z"/></g>`;

const W = 480,
  H = 600;

function creative({ format, kind, hook, headline, palette, frame, frames }) {
  const [bg, accent, ink] = palette;
  const parts = [`<rect width="${W}" height="${H}" fill="${bg}"/>`];
  const brand = `<text x="24" y="40" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" font-weight="700" letter-spacing="2" fill="${accent}">NORTHWIND COACHING</text>`;
  const hookLines = wrap(hook, 26).slice(0, 4);
  const shift = frame * 6;
  if (format === "talking_head" || format === "founder") {
    parts.push(`<circle cx="${W - 60}" cy="${120}" r="70" fill="${accent}" opacity="0.35"/>`);
    parts.push(`<rect x="0" y="${H - 250}" width="${W}" height="250" fill="#000" opacity="0.12"/>`);
    parts.push(silhouette(W / 2 + shift - 6, 210, 1.15, accent));
    // Captions, as a talking-head video shows them: a part of the hook on each frame.
    const caption = frame === 0 ? hookLines.slice(0, 2) : frame === 1 ? hookLines.slice(1, 3) : [headline];
    parts.push(`<rect x="24" y="${H - 170}" width="${W - 48}" height="${36 + caption.length * 30}" rx="10" fill="${ink}"/>`);
    parts.push(textBlock(caption, W / 2, H - 140, 24, bg, 800, "middle"));
    if (format === "founder") parts.push(`<rect x="24" y="60" width="150" height="30" rx="15" fill="${accent}"/>` + textBlock(["Founder story"], 99, 81, 15, bg, 700, "middle"));
  } else if (format === "testimonial") {
    parts.push(`<text x="30" y="150" font-family="DejaVu Serif, serif" font-size="140" fill="${accent}" opacity="0.6">“</text>`);
    parts.push(textBlock(wrap(hook, 24).slice(0, 5), 40, 190, 27, ink, 700));
    parts.push(silhouette(78, H - 150, 0.45, accent));
    parts.push(textBlock(["A member (fictional)", "★★★★★"], 140, H - 92, 16, ink, 600));
    if (frame > 0) parts.push(`<rect x="24" y="${H - 50}" width="${(W - 48) * (frame / frames)}" height="6" rx="3" fill="${accent}"/>`);
  } else if (format === "creator_demo") {
    parts.push(silhouette(120 + shift, 230, 0.8, accent));
    parts.push(`<rect x="210" y="190" width="240" height="150" rx="10" fill="${ink}"/><rect x="225" y="205" width="210" height="110" rx="4" fill="${accent}" opacity="0.5"/>`);
    parts.push(`<rect x="235" y="220" width="${70 + frame * 40}" height="14" rx="7" fill="${bg}"/><rect x="235" y="245" width="150" height="10" rx="5" fill="${bg}" opacity="0.6"/>`);
    parts.push(textBlock(hookLines.slice(0, 3), 30, H - 160, 25, ink, 800));
  } else if (format === "comparison") {
    parts.push(`<rect x="24" y="70" width="${W / 2 - 36}" height="300" rx="14" fill="#000" opacity="0.18"/><rect x="${W / 2 + 12}" y="70" width="${W / 2 - 36}" height="300" rx="14" fill="${accent}"/>`);
    parts.push(textBlock(["Before"], W / 4, 110, 24, ink, 800, "middle") + textBlock(["After"], (3 * W) / 4, 110, 24, bg, 800, "middle"));
    for (let i = 0; i < 4; i++) {
      parts.push(`<rect x="50" y="${140 + i * 50}" width="${130 - i * 18}" height="14" rx="7" fill="${ink}" opacity="0.5"/>`);
      parts.push(`<rect x="${W / 2 + 38}" y="${140 + i * 50}" width="${100 + i * 12}" height="14" rx="7" fill="${bg}"/>`);
    }
    parts.push(textBlock(hookLines.slice(0, 3), 30, 430, 24, ink, 800));
  } else {
    // A text graphic: shapes and the headline, big.
    parts.push(`<circle cx="${W - 40}" cy="${H - 60}" r="160" fill="${accent}" opacity="0.9"/><rect x="24" y="70" width="80" height="10" rx="5" fill="${accent}"/>`);
    parts.push(textBlock(wrap(hook, 18).slice(0, 6), 28, 140, 34, ink, 800));
    parts.push(`<rect x="24" y="${H - 90}" width="${Math.min(W - 48, 44 + headline.length * 10.5)}" height="44" rx="22" fill="${ink}"/>`);
    parts.push(textBlock([headline], 44, H - 61, 18, bg, 700));
  }
  if (kind === "video") parts.push(`<g opacity="0.9"><circle cx="${W - 40}" cy="36" r="18" fill="${ink}"/><path d="M ${W - 46} 26 L ${W - 30} 36 L ${W - 46} 46 Z" fill="${bg}"/></g>`);
  parts.push(brand);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

/* ————————————————————————————— build */

await rm(OUT, { recursive: true, force: true });
const RUN_ID = uuid("batch");
const folder = join(OUT, "storage", "ad-researcher", WORKSPACE, RUN_ID, "frames");

const used = {};
const pick = (list, key) => {
  used[key] = (used[key] ?? -1) + 1;
  return list[used[key] % list.length];
};
const byFamily = new Map();
const ads = [];
const labels = [];
let bytes = 0;
const at = iso(COLLECTED);
for (const [i, [key, days, active, hook, format, offer, kind, family]] of ADS.entries()) {
  const id = uuid("ad-" + key);
  const twin = family ? byFamily.get(family) : null;
  const opening = twin?.opening ?? pick(HOOKS[hook], hook);
  const body = twin?.body ?? pick(BODIES, "body");
  const close = twin?.close ?? pick(CLOSES[offer], offer);
  const headline = twin?.headline ?? pick(HEADLINES[offer], "h-" + offer);
  const palette = twin?.palette ?? PALETTES[i % PALETTES.length];
  if (family && !twin) byFamily.set(family, { opening, body, close, headline, palette, id });
  // A stopped ad started between a month and four months ago and ran `days`; a running one started `days` ago.
  const start = active ? COLLECTED - days * DAY : COLLECTED - Math.round(30 + rnd(key + "s") * 88 + days) * DAY;
  const end = active ? null : start + days * DAY;
  const times = kind === "video" ? [0, 1, 3] : [null];
  const frames = [];
  for (const [n, time] of times.entries()) {
    const svg = creative({ format, kind, hook: opening, headline, palette, frame: n, frames: times.length });
    const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 70, mozjpeg: true }).toBuffer();
    await mkdir(join(folder, id), { recursive: true });
    await writeFile(join(folder, id, `${n}.jpg`), jpeg);
    bytes += jpeg.length;
    frames.push({ path: `${WORKSPACE}/${RUN_ID}/frames/${id}/${n}.jpg`, time });
  }
  const chosen = {
    format: [format, conf(key + "f", 0.74)],
    hook: [hook, conf(key + "h", 0.7)],
    angle: [ANGLE[offer], conf(key + "a")],
    offer: [offer, conf(key + "o", 0.72)],
    proof: [PROOF[format], conf(key + "p", 0.55)],
    objection: [OBJECTION[hook], conf(key + "b", 0.5, 0.88)],
    cta: [CTA[offer], conf(key + "c", 0.7)],
  };
  for (const [dimension, [value, confidence]] of Object.entries(chosen))
    labels.push({ ad_id: id, workspace_id: WORKSPACE, dimension, value, confidence });
  ads.push({
    id,
    workspace_id: WORKSPACE,
    run_id: RUN_ID,
    ad_key: `demo-${key}`,
    position: i,
    brand: BRAND,
    copy: `${opening}\n\n${body}\n\n${close}`,
    headline,
    transcript: kind === "video" ? `${opening} ${body} ${close}` : "",
    ocr: "",
    visual_notes: "",
    start_date: iso(start),
    end_date: end === null ? null : iso(end),
    collected_at: at,
    active,
    url: null,
    image_url: null,
    media_url: null,
    kind,
    collation_id: null,
    family: familyOf(family ?? key),
    source: "import",
    storage_path: null,
    media_hash: null,
    status: "complete",
    error: null,
    processing_since: null,
    frames,
    visual_version: VISUAL_VERSION,
    extracted: true,
    warning:
      kind === "video"
        ? "Demo data: this fictional ad's frames and Jev labels were made up for the demo. No model was called."
        : "Demo data: this fictional creative and its Jev labels were made up for the demo. No model was called.",
    analysis_provider: "jev",
    analysis_version: JEV_VERSION,
    model: DEMO_MODEL,
    input_tokens: null,
    analysis_cost_usd: 0,
    cost_basis: "Demo data: nothing was billed",
    cached: false,
    elapsed_ms: 1800 + Math.round(rnd(key + "t") * 2400),
    visual_samples: frames.length,
    sampled_times: frames.map((f) => f.time),
    created_at: at,
    updated_at: at,
  });
}
// Ordered as a collection would bring them: newest first.
ads.sort((a, b) => b.start_date.localeCompare(a.start_date));
ads.forEach((a, i) => (a.position = i));

const run = {
  id: RUN_ID,
  workspace_id: WORKSPACE,
  name: BRAND,
  source: "import",
  status: "complete",
  job: null,
  apify_input: null,
  apify_budget_usd: null,
  apify_run_id: null,
  apify_dataset_id: null,
  apify_status: null,
  apify_launch_pending: false,
  apify_waiting_since: null,
  apify_imported: 0,
  apify_cost_usd: null,
  brand: { name: "Northwind Coaching (demo brand)", audience: "Solo coaches and small service businesses (fictional)", facts: "", offer: "Growth Sprint, an 8-week program (fictional)" },
  brief_cursor: 3,
  jev_cost_usd: 0,
  unknown_cost_requests: 0,
  error: null,
  log: [
    { time: iso(COLLECTED - 60_000), message: "Demo data: a fictional brand, with 36 made-up ads, made for the demo. Nothing was collected." },
    { time: iso(COLLECTED - 50_000), message: "Processing imported evidence." },
    { time: iso(COLLECTED - 20_000), message: "Analysis finished." },
    { time: iso(COLLECTED - 10_000), message: "Writing briefs." },
    { time: iso(COLLECTED), message: "Wrote 3 briefs." },
  ],
  lease_owner: null,
  lease_until: null,
  steps: 0,
  created_by: null,
  created_at: at,
  updated_at: at,
};

/** Three outlines, each on a different creative family, as the brief writer leaves them without a writer key. */
const briefFrom = [ads.find((a) => a.ad_key === "demo-R01"), ads.find((a) => a.ad_key === "demo-F01"), ads.find((a) => a.ad_key === "demo-R03")];
const BRIEFS = [
  {
    title: "Result-first workshop invite",
    hook: "How a two-person studio filled its calendar in 30 days, and the one change behind it.",
    beats: ["Open on the result, said plainly, in the first two seconds.", "Name the change behind it.", "Show the plan on screen, one week at a time.", "Invite to the free live training."],
    scores: { clarity: 82, fit: 76, support: 64 },
  },
  {
    title: "Frustration hook, talking head",
    hook: "Still working late and still short of your goal? Here's the week that changes it.",
    beats: ["Say the frustration in the viewer's own words.", "Turn it: it isn't effort, it's the plan.", "One concrete step they can take today.", "Seat for the free workshop."],
    scores: { clarity: 78, fit: 81, support: 58 },
  },
  {
    title: "The pricing mistake",
    hook: "The pricing mistake that keeps most new coaches underpaid.",
    beats: ["Name the mistake.", "Show what it costs over a year.", "The fix, in one sentence.", "Download the free checklist."],
    scores: { clarity: 85, fit: 72, support: 61 },
  },
];
const briefs = BRIEFS.map((b, i) => ({
  id: uuid("brief-" + i),
  workspace_id: WORKSPACE,
  run_id: RUN_ID,
  position: i,
  title: b.title,
  hook: b.hook,
  beats: b.beats,
  source_ad_id: briefFrom[i].id,
  source_ad_key: briefFrom[i].ad_key,
  kind: "outline",
  review: { scores: b.scores },
  cost_usd: 0,
  created_at: iso(COLLECTED - (2 - i) * 1000),
}));

await mkdir(join(OUT, "db"), { recursive: true });
const write = (table, rows) => writeFile(join(OUT, "db", `${table}.json`), JSON.stringify(rows, null, 1) + "\n");
await write("ad_researcher_runs", [run]);
await write("ad_researcher_ads", ads);
await write("ad_researcher_labels", labels);
await write("ad_researcher_briefs", briefs);
await write("ad_researcher_cache", []);
await writeFile(
  join(OUT, "README.md"),
  "# The demo batch\n\nNorthwind Coaching (demo brand) is fictional: its 36 ads, pictures, dates and Jev-style labels are made up.\nNothing here was collected from Meta or analysed by a model. Rebuild it with `npm run demo:generate`.\n\nThe app ships with two built-in examples: this one, and \"Example: Alex Hormozi, public Meta ads\" (250 real public ads,\nlabelled by Jev), kept apart in `examples/hormozi/`, which `npm run demo:generate` never touches. Switch between them in the\nrow of creators.\n",
);
console.log(`Demo built: ${ads.length} ads, ${labels.length} labels, ${briefs.length} briefs, ${(bytes / 1024).toFixed(0)} KB of creatives in demo/.`);
