#!/usr/bin/env node
/** npm run setup: makes your .env from .env.example (never overwrites one) and the data folder. Prints no key. */
import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const env = join(root, ".env");
const example = join(root, ".env.example");
const data = join(root, "data");

console.log("\nAd Researcher · setup\n");
if (existsSync(env)) console.log("  ✓ .env already exists. Left as it is.");
else {
  copyFileSync(example, env);
  try {
    chmodSync(env, 0o600);
  } catch {}
  console.log("  ✓ Created .env from .env.example (all keys empty: the app opens on the demo batch).");
}
mkdirSync(join(data, "db"), { recursive: true });
mkdirSync(join(data, "storage", "ad-researcher"), { recursive: true });
console.log("  ✓ data/ is ready. Your batches, uploads and frames are saved there, on this computer.");

// The bundled FFmpeg must be runnable (some installs skip its own setup step).
const ffmpeg = join(root, "node_modules", "@ffmpeg-installer", `${process.platform}-${process.arch}`, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
if (existsSync(ffmpeg) && process.platform !== "win32") {
  try {
    chmodSync(ffmpeg, 0o755);
  } catch {}
}

console.log(`
Next steps:
  1. npm run doctor     checks Node, FFmpeg, your keys (set / not set) and the network
  2. npm start          builds once, then opens on http://127.0.0.1:3777
  3. To research real ads, open .env in a text editor, paste APIFY_TOKEN and TYPESAFE_API_KEY after the "=",
     save, and restart the app (Ctrl+C, then npm start).
`);
