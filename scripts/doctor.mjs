#!/usr/bin/env node
/**
 * npm run doctor: checks this computer can run Ad Researcher, in plain English.
 *
 * It says whether each key is "set" or "not set". It never prints, logs or sends a key's value, and the network
 * check sends no key: just a HEAD request to see each service answers. Exit code 0 when the app can run, 1 when not.
 * --offline skips the network check.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { portOf, readEnvFile } from "./env-file.mjs";

const root = process.cwd();
const offline = process.argv.includes("--offline");
let problems = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const warn = (m) => console.log(`  ! ${m}`);
const bad = (m) => {
  problems++;
  console.log(`  ✗ ${m}`);
};

console.log("\nAd Researcher · doctor\n");

// Node
const [major, minor] = process.versions.node.split(".").map(Number);
if (major > 20 || (major === 20 && minor >= 9)) ok(`Node ${process.versions.node} (20.9 or newer needed)`);
else bad(`Node ${process.versions.node} is too old. Install the LTS version (20.9 or newer) from https://nodejs.org, then reopen the terminal.`);

if (existsSync(join(root, "node_modules", "next"))) ok("Packages are installed");
else bad("Packages aren't installed yet. Run: npm ci");

// FFmpeg: the bundled one first (what the app uses), else one on the PATH.
const bundled = join(root, "node_modules", "@ffmpeg-installer", `${process.platform}-${process.arch}`, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
const tryRun = (cmd) => spawnSync(cmd, ["-version"], { encoding: "utf8", timeout: 10000 });
const firstLine = (r) => (r.stdout.split("\n")[0] || "").replace(/ Copyright.*/, "").trim();
const own = existsSync(bundled) ? tryRun(bundled) : null;
if (own?.status === 0) ok(`FFmpeg is bundled and runs (${firstLine(own)}): video ads get their frames sampled`);
else {
  const system = tryRun("ffmpeg");
  if (system.status === 0) warn(`The bundled FFmpeg doesn't run here, but ${firstLine(system)} is installed. Video ads may fall back to their preview picture.`);
  else warn("FFmpeg doesn't run here. Only needed for video ads: image ads and the demo work without it. Run npm run setup, or reinstall with npm ci.");
}

// .env and the keys: set / not set, never the value
const env = readEnvFile(root);
if (env) ok(".env exists");
else bad(".env is missing. Run: npm run setup");
const KEYS = [
  ["APIFY_TOKEN", "collects ads from Meta (Collect from Meta)", true],
  ["TYPESAFE_API_KEY", "analyses ads with Jev (Analyse)", true],
  ["TRANSCRIPTION_PROVIDER", "optional: fireworks, groq or none (blank = whichever speech key is set)", false],
  ["FIREWORKS_API_KEY", "optional: reads what's said in video ads", false],
  ["GROQ_API_KEY", "optional: reads what's said in video ads", false],
  ["ANTHROPIC_API_KEY", "optional: Claude writes the briefs out in full", false],
  ["LLM_BASE_URL", "optional: another writer for the briefs", false],
  ["LLM_API_KEY", "optional: another writer for the briefs", false],
  ["LLM_MODEL", "optional: another writer for the briefs", false],
  ["JEV_MODEL", "optional: which Jev model (blank = jev-latest)", false],
  ["ANALYSIS_PROVIDER", "optional: only jev is supported (blank = jev)", false],
  ["APIFY_PAGE_SEARCH_ACTOR", "optional: the Actor that finds pages by name", false],
  ["ANALYSIS_CONCURRENCY", "optional: ads analysed at once, 1 to 6 (blank = 4)", false],
  ["PORT", "optional: the port (blank = 3777)", false],
];
const isSet = (name) => Boolean(env?.[name]?.trim());
for (const [name, what, needed] of KEYS) {
  if (isSet(name)) ok(`${name}: set · ${what}`);
  else if (needed) warn(`${name}: not set · ${what}. The demo works without it.`);
  else console.log(`  · ${name}: not set · ${what}`);
}
for (const [name] of KEYS) {
  const value = env?.[name];
  if (value && value !== value.trim()) warn(`${name} has spaces around it in .env. Remove them.`);
}
const provider = env?.ANALYSIS_PROVIDER?.trim().toLowerCase();
if (provider && provider !== "jev") warn("ANALYSIS_PROVIDER is set to something other than jev. Set it to jev, or leave it blank.");

// The demo batch
if (existsSync(join(root, "demo", "db", "ad_researcher_runs.json"))) ok("The demo batch is there (Northwind Coaching, a fictional brand)");
else warn("The demo batch is missing. Run: npm run demo:generate");
if (existsSync(join(root, "examples", "hormozi", "db", "ad_researcher_runs.json"))) ok("The built-in example is there (Alex Hormozi's public Meta ads, labelled by Jev)");
else warn("The built-in example (examples/hormozi) is missing. Get it back from the download or the repository.");

// The port
const port = portOf({ PORT: process.env.PORT ?? env?.PORT });
const free = await new Promise((resolve) => {
  const s = createServer();
  s.once("error", () => resolve(false));
  s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
});
if (free) ok(`Port ${port} is free (the app will be on http://127.0.0.1:${port})`);
else warn(`Port ${port} is in use. If Ad Researcher is already running, that's fine. Otherwise set PORT=3778 in .env and open http://127.0.0.1:3778.`);

// The network: a HEAD request each, no key sent
if (!offline) {
  for (const [name, url] of [
    ["Apify", "https://api.apify.com/"],
    ["TypeSafe (Jev)", "https://api.typesafe.ai/"],
  ]) {
    try {
      const r = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) });
      ok(`Can reach ${name} (${new URL(url).host}, answered ${r.status})`);
    } catch {
      warn(`Can't reach ${name} (${new URL(url).host}). Check your internet connection, VPN or firewall. The demo works offline.`);
    }
  }
}

console.log(
  problems
    ? `\n${problems} thing${problems === 1 ? "" : "s"} to fix before the app can run (marked ✗ above).\n`
    : `\nAll set. Start it with: npm start   (then open http://127.0.0.1:${port})\n`,
);
process.exit(problems ? 1 : 0);
