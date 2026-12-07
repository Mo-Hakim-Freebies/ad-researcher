#!/usr/bin/env node
/**
 * npm start: builds the app if it hasn't been built (or the code changed since), then serves it on 127.0.0.1 only,
 * on PORT from .env (3777 by default). --dev runs the development server instead; --demo always shows the demo
 * batch, beside any batches of your own.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { portOf, readEnvFile } from "./env-file.mjs";

const root = process.cwd();
const require = createRequire(import.meta.url);
const next = require.resolve("next/dist/bin/next");
const dev = process.argv.includes("--dev");
const demo = process.argv.includes("--demo");
const env = readEnvFile(root) ?? {};
const port = portOf({ PORT: process.env.PORT ?? env.PORT });
const childEnv = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", ...(demo ? { AD_RESEARCHER_DEMO: "1" } : {}) };

if (!existsSync(join(root, ".env"))) console.log("No .env yet: run npm run setup to make one. Starting with the demo batch.");

/** The newest change among the files the build is made from. */
function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

if (!dev) {
  const id = join(root, ".next", "BUILD_ID");
  const sources = Math.max(newest(join(root, "src")), statSync(join(root, "package.json")).mtimeMs, statSync(join(root, "next.config.ts")).mtimeMs);
  if (!existsSync(id) || statSync(id).mtimeMs < sources) {
    console.log("Building Ad Researcher (the first time takes a minute)…");
    const built = spawnSync(process.execPath, [next, "build"], { stdio: "inherit", env: childEnv, cwd: root });
    if (built.status !== 0) {
      console.error("\nThe build failed. Run npm run doctor, and see Troubleshooting in the README.");
      process.exit(built.status ?? 1);
    }
  }
}

console.log(`\nAd Researcher${demo ? " (demo mode)" : ""} → http://127.0.0.1:${port}   (Ctrl+C stops it)\n`);
const child = spawn(process.execPath, [next, dev ? "dev" : "start", "-H", "127.0.0.1", "-p", String(port)], { stdio: "inherit", env: childEnv, cwd: root });
const stop = (signal) => child.kill(signal);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
