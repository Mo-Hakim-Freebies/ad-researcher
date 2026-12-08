/**
 * Where the local app keeps things, and how a file is written so a crash never leaves half of one.
 *
 *   ./data            your batches: data/db/<table>.json and data/storage/<bucket>/<path>
 *   ./demo            the built-in demo batch, in the same shape (made by `npm run demo:generate`, read-only)
 *   ./examples/<name> the other built-in examples, in the same shape (kept by hand, read-only; demo:generate never
 *                     touches them): ./examples/hormozi is "Example: Alex Hormozi, public Meta ads"
 *
 * AD_RESEARCHER_DATA_DIR, AD_RESEARCHER_DEMO_DIR and AD_RESEARCHER_EXAMPLES_DIR move them (the tests use this).
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve, sep } from "node:path";

export const dataDir = () => resolve(/*turbopackIgnore: true*/ process.env.AD_RESEARCHER_DATA_DIR || join(/*turbopackIgnore: true*/ process.cwd(), "data"));
export const demoDir = () => resolve(/*turbopackIgnore: true*/ process.env.AD_RESEARCHER_DEMO_DIR || join(/*turbopackIgnore: true*/ process.cwd(), "demo"));
export const examplesDir = () =>
  resolve(/*turbopackIgnore: true*/ process.env.AD_RESEARCHER_EXAMPLES_DIR || join(/*turbopackIgnore: true*/ process.cwd(), "examples"));

/** The built-in examples beside the demo, one folder each. A fixed list, so nothing else that lands in ./examples is read. */
export const EXAMPLES = ["hormozi"] as const;

/** Every built-in batch's folder: the demo first, then the examples. */
export const builtInDirs = () => [demoDir(), ...EXAMPLES.map((name) => join(/*turbopackIgnore: true*/ examplesDir(), name))];

/** The workspace every local row belongs to. Folders in the file store start with it, as they always did. */
export const LOCAL_WORKSPACE = "local";

/** A path inside `root`, or null for one that would leave it ("..", absolute paths, odd characters). */
export function inside(root: string, path: string): string | null {
  if (typeof path !== "string" || !path || path.length > 512) return null;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return null;
  if (path.split("/").some((part) => !part || part === "." || part === "..")) return null;
  const full = resolve(/*turbopackIgnore: true*/ root, path);
  return full.startsWith(root + sep) ? full : null;
}

/** Write a whole file at once: to a temporary name beside it, then renamed over it. */
export function writeAtomicSync(file: string, data: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(/*turbopackIgnore: true*/ temp, data);
  renameSync(/*turbopackIgnore: true*/ temp, file);
}

export async function writeAtomic(file: string, data: string | Uint8Array) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(/*turbopackIgnore: true*/ temp, data);
  await rename(/*turbopackIgnore: true*/ temp, file);
}
