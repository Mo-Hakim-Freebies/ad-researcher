/**
 * Reads the .env file into an object, for the scripts. Values are returned to the caller only: nothing here prints,
 * logs or sends them anywhere.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ENV_FILE = (root = process.cwd()) => join(root, ".env");

export function readEnvFile(root = process.cwd()) {
  const file = ENV_FILE(root);
  if (!existsSync(file)) return null;
  const out = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at <= 0) continue;
    const name = line.slice(0, at).trim().replace(/^export\s+/, "");
    let value = line.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[name] = value;
  }
  return out;
}

export function portOf(env) {
  const n = Number(String(env?.PORT ?? "").trim());
  return env?.PORT?.trim() && Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : 3777;
}
