import "server-only";

/**
 * The local store: the part of a hosted database client that Ad Researcher uses, kept in JSON files on this computer.
 *
 * Ad Researcher's code reads and writes its five tables through calls like
 * `db.from("ad_researcher_ads").select("*, ad_researcher_labels(dimension, value, confidence)").eq("run_id", id)`,
 * runs two functions (`ad_researcher_claim`, `ad_researcher_release`) and keeps files with
 * `db.storage.from("ad-researcher").upload(path, bytes)`. This answers those same calls, in the same shape
 * (`{ data, error, count }`), from ./data, so the research code itself is unchanged.
 *
 * What it keeps from the database it stands in for:
 *   - each table's column defaults, its keys (one ad per run and ad id, one label per ad and dimension), and an
 *     `updated_at` that moves on every change to a batch or an ad (always forward, so "what changed since" never
 *     misses a change made in the same millisecond);
 *   - deleting a batch deletes its ads, labels and briefs; deleting an ad deletes its labels;
 *   - the worker's lease: `ad_researcher_claim` takes a batch that has a job and no live lease (or its own), for a
 *     few seconds to fifteen minutes, and counts the step; `ad_researcher_release` lets it go.
 *
 * Every change is made in one go, without waiting in between, and the table's file is written whole (to a temporary
 * file, then renamed over the old one), so two things changing the same table can't lose each other's change and a
 * crash never leaves half a file.
 *
 * The built-in batches (the demo in ./demo, made by `npm run demo:generate`, and the examples in ./examples) are read
 * alongside yours while you have no batch of your own, and always under `npm run demo`. They can't be changed: anything
 * that would change one is refused, with a sentence that says so.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Database } from "@/lib/database.types";
import { LOCAL_WORKSPACE, builtInDirs, dataDir, demoDir, inside, writeAtomic, writeAtomicSync } from "./files";

export { LOCAL_WORKSPACE } from "./files";

type Row = Record<string, unknown>;
export type DbError = { message: string; code?: string };
// The rows a request reads are whatever its columns say, as with the hosted client's typed answers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbResult = { data: any; error: DbError | null; count: number | null };

export const TABLES = ["ad_researcher_runs", "ad_researcher_ads", "ad_researcher_labels", "ad_researcher_briefs", "ad_researcher_cache"] as const;
export type TableName = (typeof TABLES)[number];

type Tables = Database["public"]["Tables"];
/** The rows that can be read along with a table's own (an ad's labels). */
type Embeds = { ad_researcher_ads: { ad_researcher_labels?: Tables["ad_researcher_labels"]["Row"][] } };
/** A table's row, as a request reads it. */
export type RowOf<T extends TableName> = Tables[T]["Row"] & (T extends keyof Embeds ? Embeds[T] : unknown);
/** What a request answers: its data, or the error that stopped it. */
export type Answer<D> = { data: D; error: null; count: number | null } | { data: null; error: DbError; count: number | null };

export const DEMO_REFUSED =
  "This is a built-in example batch, so it can't be changed. It steps aside by itself once you collect or upload a batch of your own.";

/* ————————————————————————————— the tables' shape */

/** Each table's key: no two rows share these columns. */
const KEYS: Record<TableName, string[][]> = {
  ad_researcher_runs: [["id"]],
  ad_researcher_ads: [["id"], ["run_id", "ad_key"]],
  ad_researcher_labels: [["ad_id", "dimension"]],
  ad_researcher_briefs: [["id"]],
  ad_researcher_cache: [["workspace_id", "fingerprint"]],
};

/** Tables whose `updated_at` moves on every change (the database's touch trigger). */
const TOUCHED = new Set<TableName>(["ad_researcher_runs", "ad_researcher_ads"]);

/** Column defaults, as the tables were made with them. */
function defaults(table: TableName): Row {
  const now = stamp();
  switch (table) {
    case "ad_researcher_runs":
      return {
        id: randomUUID(), workspace_id: LOCAL_WORKSPACE, status: "ready", job: null, apify_input: null, apify_budget_usd: null,
        apify_run_id: null, apify_dataset_id: null, apify_status: null, apify_launch_pending: false, apify_waiting_since: null,
        apify_imported: 0, apify_cost_usd: null, brand: {}, brief_cursor: 0, jev_cost_usd: 0, unknown_cost_requests: 0,
        error: null, log: [], lease_owner: null, lease_until: null, steps: 0, created_by: null, created_at: now, updated_at: now,
      };
    case "ad_researcher_ads":
      return {
        id: randomUUID(), workspace_id: LOCAL_WORKSPACE, position: 0, brand: "Imported creative", copy: "", headline: "",
        transcript: "", ocr: "", visual_notes: "", start_date: null, end_date: null, collected_at: now, active: null, url: null,
        image_url: null, media_url: null, kind: "text", collation_id: null, source: "import", storage_path: null, media_hash: null,
        status: "pending", error: null, processing_since: null, frames: [], visual_version: null, extracted: false, warning: null,
        analysis_provider: null, analysis_version: null, model: null, input_tokens: null, analysis_cost_usd: null, cost_basis: null,
        cached: null, elapsed_ms: null, visual_samples: null, sampled_times: null, created_at: now, updated_at: now,
      };
    case "ad_researcher_labels":
      return { workspace_id: LOCAL_WORKSPACE };
    case "ad_researcher_briefs":
      return {
        id: randomUUID(), workspace_id: LOCAL_WORKSPACE, position: 0, beats: [], source_ad_id: null, source_ad_key: null,
        review: null, cost_usd: null, created_at: now,
      };
    case "ad_researcher_cache":
      return { workspace_id: LOCAL_WORKSPACE, created_at: now };
  }
}

/** Columns a row must be given. */
const REQUIRED: Record<TableName, string[]> = {
  ad_researcher_runs: ["name", "source"],
  ad_researcher_ads: ["run_id", "ad_key", "family"],
  ad_researcher_labels: ["ad_id", "dimension", "value", "confidence"],
  ad_researcher_briefs: ["run_id", "title", "hook", "kind"],
  ad_researcher_cache: ["fingerprint", "result"],
};

/* ————————————————————————————— time */

const state = globalThis as typeof globalThis & {
  __adResearcherDb?: { files: Map<string, { mtimeMs: number; size: number; rows: Row[] }>; last: number };
};
const memory = (state.__adResearcherDb ??= { files: new Map(), last: 0 });

/** Now, as the database writes a time, and never the same as or earlier than the last one written. */
function stamp(): string {
  const now = Math.max(Date.now(), memory.last + 1);
  memory.last = now;
  return new Date(now).toISOString();
}

/* ————————————————————————————— the files */

const tableFile = (root: string, table: TableName) => join(/*turbopackIgnore: true*/ root, "db", `${table}.json`);

/** A table's rows, read from its file only when the file has changed since it was last read. */
function readTable(file: string): Row[] {
  let info;
  try {
    info = statSync(/*turbopackIgnore: true*/ file);
  } catch {
    memory.files.delete(file);
    return [];
  }
  const known = memory.files.get(file);
  if (known && known.mtimeMs === info.mtimeMs && known.size === info.size) return known.rows;
  let rows: Row[] = [];
  try {
    const parsed = JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
    rows = Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new Error(`The file ${file} isn't readable JSON. Restore it from a backup, or move it away to start that table afresh.`);
  }
  memory.files.set(file, { mtimeMs: info.mtimeMs, size: info.size, rows });
  return rows;
}

function writeTable(table: TableName, rows: Row[]) {
  const file = tableFile(dataDir(), table);
  writeAtomicSync(file, JSON.stringify(rows));
  const info = statSync(/*turbopackIgnore: true*/ file);
  memory.files.set(file, { mtimeMs: info.mtimeMs, size: info.size, rows });
}

const own = (table: TableName) => readTable(tableFile(dataDir(), table));
/** The built-in batches' rows of a table: the demo's, then each example's. */
const demoRows = (table: TableName) => builtInDirs().flatMap((dir) => readTable(tableFile(dir, table)));

/** Whether the built-in batches are shown: always under `npm run demo`, otherwise only until there's a batch of your own. */
export function demoShown(): boolean {
  if (process.env.AD_RESEARCHER_DEMO === "1") return true;
  if (process.env.AD_RESEARCHER_DEMO === "0") return false;
  return own("ad_researcher_runs").length === 0;
}

/** Whether a batch is a built-in one, the demo or an example (and they're being shown). */
export function isDemoRun(id: string): boolean {
  return demoShown() && demoRows("ad_researcher_runs").some((run) => run.id === id);
}

/**
 * Which built-in batch this is: "demo" for the fictional demo brand, "example" for one of the examples of real
 * public ads, null for one of yours (or while the built-in batches aren't shown).
 */
export function builtInKind(id: string): "demo" | "example" | null {
  if (!demoShown()) return null;
  if (readTable(tableFile(demoDir(), "ad_researcher_runs")).some((run) => run.id === id)) return "demo";
  return isDemoRun(id) ? "example" : null;
}

/** What a request sees of a table: your rows, with the demo's before them while it's shown. */
function visible(table: TableName): { rows: Row[]; demo: Set<Row> } {
  const mine = own(table);
  if (!demoShown()) return { rows: mine, demo: new Set() };
  const demo = demoRows(table);
  return { rows: [...demo, ...mine], demo: new Set(demo) };
}

/* ————————————————————————————— comparing values, as the database would */

const TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/;

/** -1, 0 or 1; null when either side is null (SQL's "unknown": no filter matches it). */
function compare(a: unknown, b: unknown): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (typeof a === "string" && typeof b === "string" && TIME.test(a) && TIME.test(b)) {
    const x = Date.parse(a),
      y = Date.parse(b);
    if (!Number.isNaN(x) && !Number.isNaN(y)) return x === y ? 0 : x < y ? -1 : 1;
  }
  if (typeof a === "number" || typeof b === "number") {
    const x = Number(a),
      y = Number(b);
    return x === y ? 0 : x < y ? -1 : 1;
  }
  if (typeof a === "boolean" || typeof b === "boolean") return String(a) === String(b) ? 0 : String(a) < String(b) ? -1 : 1;
  if (typeof a === "object" || typeof b === "object") return JSON.stringify(a) === JSON.stringify(b) ? 0 : 1;
  const x = String(a),
    y = String(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

const likeToRegExp = (pattern: string, flags = "") =>
  new RegExp(
    "^" +
      pattern
        .split("")
        .map((c) => (c === "%" ? ".*" : c === "_" ? "." : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("") +
      "$",
    flags + "s",
  );

type Test = (row: Row) => boolean;

/** One PostgREST operator, as a test of a row. */
function operator(column: string, op: string, value: unknown): Test {
  switch (op) {
    case "eq":
      return (row) => compare(row[column], value) === 0;
    case "neq":
      return (row) => {
        const c = compare(row[column], value);
        return c !== null && c !== 0;
      };
    case "gt":
      return (row) => (compare(row[column], value) ?? 0) > 0;
    case "gte":
      return (row) => {
        const c = compare(row[column], value);
        return c !== null && c >= 0;
      };
    case "lt":
      return (row) => (compare(row[column], value) ?? 0) < 0;
    case "lte":
      return (row) => {
        const c = compare(row[column], value);
        return c !== null && c <= 0;
      };
    case "is":
      return (row) =>
        value === null || value === "null" ? row[column] === null || row[column] === undefined : String(row[column]) === String(value);
    case "in": {
      const list = Array.isArray(value) ? value : parseList(String(value));
      return (row) => list.some((v) => compare(row[column], v) === 0);
    }
    case "like":
      return (row) => typeof row[column] === "string" && likeToRegExp(String(value)).test(row[column] as string);
    case "ilike":
      return (row) => typeof row[column] === "string" && likeToRegExp(String(value), "i").test(row[column] as string);
    default:
      throw new Error(`The local store doesn't know the filter "${op}".`);
  }
}

/** "(a,b,c)" → ["a", "b", "c"]. */
const parseList = (text: string) =>
  text
    .replace(/^\(|\)$/g, "")
    .split(",")
    .map((v) => v.trim().replace(/^"|"$/g, ""));

/** Split on the commas that aren't inside brackets. */
function topLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0,
    part = "";
  for (const c of text) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      out.push(part);
      part = "";
    } else part += c;
  }
  if (part.trim()) out.push(part);
  return out.map((p) => p.trim()).filter(Boolean);
}

/** A PostgREST `or` filter: "analysis_version.is.null,analysis_version.neq.v3" — any one of them. */
function orFilter(text: string): Test {
  const tests = topLevel(text).map((term) => {
    const negated = /^[\w]+\.not\./.test(term);
    const [column, ...rest] = negated ? term.replace(".not.", ".").split(".") : term.split(".");
    const op = rest[0];
    const raw = rest.slice(1).join(".");
    const test = operator(column, op, raw === "null" && op === "is" ? null : raw);
    return negated ? (row: Row) => !test(row) : test;
  });
  return (row) => tests.some((t) => t(row));
}

/* ————————————————————————————— which columns */

type Columns = { all: boolean; names: string[]; embeds: { table: TableName; columns: Columns }[] };

function parseColumns(text: string): Columns {
  const out: Columns = { all: false, names: [], embeds: [] };
  for (const item of topLevel(text || "*")) {
    if (item === "*") out.all = true;
    else {
      const embed = /^(\w+)\s*\(([\s\S]*)\)$/.exec(item);
      if (embed) {
        if (!(TABLES as readonly string[]).includes(embed[1])) throw new Error(`The local store has no table "${embed[1]}".`);
        out.embeds.push({ table: embed[1] as TableName, columns: parseColumns(embed[2]) });
      } else out.names.push(item.replace(/::\w+$/, ""));
    }
  }
  return out;
}

/** How a table's rows hang off another's: an ad's labels by their ad_id, a batch's ads and briefs by their run_id. */
const EMBEDS: Partial<Record<TableName, Partial<Record<TableName, string>>>> = {
  ad_researcher_ads: { ad_researcher_labels: "ad_id" },
  ad_researcher_runs: { ad_researcher_ads: "run_id", ad_researcher_briefs: "run_id" },
};

function project(table: TableName, row: Row, columns: Columns): Row {
  const out: Row = columns.all ? { ...row } : {};
  for (const name of columns.names) out[name] = row[name] === undefined ? null : row[name];
  for (const embed of columns.embeds) {
    const key = EMBEDS[table]?.[embed.table];
    if (!key) throw new Error(`The local store can't read ${embed.table} from ${table}.`);
    out[embed.table] = visible(embed.table)
      .rows.filter((r) => r[key] === row.id)
      .map((r) => project(embed.table, r, embed.columns));
  }
  return structuredClone(out);
}

/* ————————————————————————————— a request */

type Action =
  | { kind: "select" }
  | { kind: "insert"; rows: Row[] }
  | { kind: "upsert"; rows: Row[]; onConflict: string[] | null; ignoreDuplicates: boolean }
  | { kind: "update"; patch: Row }
  | { kind: "delete" };

const fail = (message: string, code?: string): DbResult => ({ data: null, error: { message, ...(code ? { code } : {}) }, count: null });

export class LocalQuery<R = Row, D = R[]> implements PromiseLike<Answer<D>> {
  private action: Action = { kind: "select" };
  private tests: Test[] = [];
  private orders: { column: string; ascending: boolean; nullsFirst: boolean }[] = [];
  private columns: string | null = null;
  private countRows = false;
  private headOnly = false;
  private offset = 0;
  private max = Infinity;
  private one: "single" | "maybe" | null = null;

  constructor(private table: TableName) {}

  select(columns = "*", options: { count?: "exact" | "planned" | "estimated"; head?: boolean } = {}) {
    this.columns = columns;
    this.countRows = Boolean(options.count);
    this.headOnly = Boolean(options.head);
    return this;
  }
  insert(rows: Row | Row[]) {
    this.action = { kind: "insert", rows: Array.isArray(rows) ? rows : [rows] };
    return this;
  }
  upsert(rows: Row | Row[], options: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.action = {
      kind: "upsert",
      rows: Array.isArray(rows) ? rows : [rows],
      onConflict: options.onConflict ? options.onConflict.split(",").map((c) => c.trim()) : null,
      ignoreDuplicates: Boolean(options.ignoreDuplicates),
    };
    return this;
  }
  update(patch: Row) {
    this.action = { kind: "update", patch };
    return this;
  }
  delete() {
    this.action = { kind: "delete" };
    return this;
  }

  eq(column: string, value: unknown) {
    return this.where(operator(column, "eq", value));
  }
  neq(column: string, value: unknown) {
    return this.where(operator(column, "neq", value));
  }
  gt(column: string, value: unknown) {
    return this.where(operator(column, "gt", value));
  }
  gte(column: string, value: unknown) {
    return this.where(operator(column, "gte", value));
  }
  lt(column: string, value: unknown) {
    return this.where(operator(column, "lt", value));
  }
  lte(column: string, value: unknown) {
    return this.where(operator(column, "lte", value));
  }
  in(column: string, values: readonly unknown[]) {
    return this.where(operator(column, "in", [...values]));
  }
  is(column: string, value: unknown) {
    return this.where(operator(column, "is", value));
  }
  like(column: string, pattern: string) {
    return this.where(operator(column, "like", pattern));
  }
  ilike(column: string, pattern: string) {
    return this.where(operator(column, "ilike", pattern));
  }
  not(column: string, op: string, value: unknown) {
    const test = operator(column, op, value);
    return this.where((row) => !test(row));
  }
  or(filters: string) {
    return this.where(orFilter(filters));
  }
  match(values: Row) {
    for (const [column, value] of Object.entries(values)) this.eq(column, value);
    return this;
  }
  filter(column: string, op: string, value: unknown) {
    return this.where(operator(column, op, value));
  }
  order(column: string, { ascending = true, nullsFirst }: { ascending?: boolean; nullsFirst?: boolean } = {}) {
    // As the database sorts: nulls after everything going up, before everything going down.
    this.orders.push({ column, ascending, nullsFirst: nullsFirst ?? !ascending });
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }
  range(from: number, to: number) {
    this.offset = from;
    this.max = to - from + 1;
    return this;
  }
  single(): LocalQuery<R, R> {
    this.one = "single";
    return this as unknown as LocalQuery<R, R>;
  }
  maybeSingle(): LocalQuery<R, R | null> {
    this.one = "maybe";
    return this as unknown as LocalQuery<R, R | null>;
  }

  then<A = Answer<D>, B = never>(
    done?: ((value: Answer<D>) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    let result: DbResult;
    try {
      // All at once, with no waiting in between: nothing else can change the table while this reads and writes it.
      result = this.run();
    } catch (e) {
      result = fail(e instanceof Error ? e.message : String(e));
    }
    return Promise.resolve(result as Answer<D>).then(done, failed);
  }

  private where(test: Test) {
    this.tests.push(test);
    return this;
  }

  private matches(rows: Row[]) {
    return rows.filter((row) => this.tests.every((t) => t(row)));
  }

  private sorted(rows: Row[]) {
    if (!this.orders.length) return rows;
    return [...rows].sort((a, b) => {
      for (const { column, ascending, nullsFirst } of this.orders) {
        const x = a[column],
          y = b[column];
        const xNull = x === null || x === undefined,
          yNull = y === null || y === undefined;
        if (xNull || yNull) {
          if (xNull && yNull) continue;
          return (xNull ? -1 : 1) * (nullsFirst ? 1 : -1);
        }
        const c = compare(x, y) ?? 0;
        if (c) return ascending ? c : -c;
      }
      return 0;
    });
  }

  /** What a request hands back: its rows (or one), and a count when asked for. */
  private answer(rows: Row[], counted = rows.length): DbResult {
    const count = this.countRows ? counted : null;
    if (this.headOnly) return { data: null, error: null, count };
    if (this.columns === null && this.action.kind !== "select") return { data: null, error: null, count };
    const columns = parseColumns(this.columns ?? "*");
    const out = rows.map((row) => project(this.table, row, columns));
    if (this.one) {
      if (out.length > 1 || (this.one === "single" && !out.length))
        return fail("JSON object requested, multiple (or no) rows returned", "PGRST116");
      return { data: out[0] ?? null, error: null, count };
    }
    return { data: out, error: null, count };
  }

  private run(): DbResult {
    const action = this.action;
    if (action.kind === "select") {
      const found = this.sorted(this.matches(visible(this.table).rows));
      return this.answer(found.slice(this.offset, this.offset + this.max), found.length);
    }
    if (action.kind === "insert") return this.write(action.rows, null, false);
    if (action.kind === "upsert") return this.write(action.rows, action.onConflict ?? KEYS[this.table][0], action.ignoreDuplicates);

    const { rows, demo } = visible(this.table);
    const hit = this.matches(rows);
    if (hit.some((row) => demo.has(row))) return fail(DEMO_REFUSED, "DEMO");
    const mine = own(this.table);
    if (action.kind === "update") {
      const now = stamp();
      const changed = new Map<Row, Row>();
      for (const row of hit) changed.set(row, { ...row, ...clean(action.patch), ...(TOUCHED.has(this.table) ? { updated_at: now } : {}) });
      const problem = this.clash(mine.map((row) => changed.get(row) ?? row));
      if (problem) return problem;
      writeTable(this.table, mine.map((row) => changed.get(row) ?? row));
      return this.answer([...changed.values()]);
    }
    // Delete, and what hangs off what's deleted.
    const gone = new Set(hit);
    writeTable(this.table, mine.filter((row) => !gone.has(row)));
    cascade(this.table, hit);
    return this.answer(hit);
  }

  /** Insert, or upsert on the given columns. */
  private write(given: Row[], onConflict: string[] | null, ignoreDuplicates: boolean): DbResult {
    const { demo } = visible(this.table);
    const mine = [...own(this.table)];
    const out: Row[] = [];
    const now = stamp();
    for (const raw of given) {
      const values = clean(raw);
      const missing = REQUIRED[this.table].filter((c) => values[c] === undefined || values[c] === null);
      if (missing.length) return fail(`null value in column "${missing[0]}" of relation "${this.table}" violates not-null constraint`, "23502");
      if (onConflict) {
        const existing = [...demo, ...mine].find((row) => onConflict.every((c) => compare(row[c], values[c]) === 0));
        if (existing) {
          if (ignoreDuplicates) continue;
          if (demo.has(existing)) return fail(DEMO_REFUSED, "DEMO");
          const merged = { ...existing, ...values, ...(TOUCHED.has(this.table) ? { updated_at: now } : {}) };
          mine[mine.indexOf(existing)] = merged;
          const earlier = out.indexOf(existing);
          if (earlier >= 0) out[earlier] = merged;
          else out.push(merged);
          continue;
        }
      }
      const row = { ...defaults(this.table), ...values };
      mine.push(row);
      out.push(row);
    }
    const problem = this.clash([...(demoShown() ? demoRows(this.table) : []), ...mine]);
    if (problem) return problem;
    writeTable(this.table, mine);
    return this.answer(out);
  }

  /** A key two rows would share. */
  private clash(rows: Row[]): DbResult | null {
    for (const key of KEYS[this.table]) {
      const seen = new Set<string>();
      for (const row of rows) {
        const id = JSON.stringify(key.map((c) => row[c] ?? null));
        if (seen.has(id)) return fail(`duplicate key value violates unique constraint "${this.table}_${key.join("_")}_key"`, "23505");
        seen.add(id);
      }
    }
    return null;
  }
}

/** A value as it's stored: no `undefined`s, nothing shared with the caller's own object. */
function clean(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (v !== undefined) out[k] = v instanceof Date ? v.toISOString() : v;
  return structuredClone(out);
}

/** What goes with deleted rows: a batch's ads and briefs, an ad's labels (and its name on a brief). */
function cascade(table: TableName, deleted: Row[]) {
  if (!deleted.length) return;
  const ids = new Set(deleted.map((row) => row.id));
  const drop = (child: TableName, key: string) => {
    const rows = own(child);
    const gone = rows.filter((row) => ids.has(row[key]));
    if (!gone.length) return;
    writeTable(child, rows.filter((row) => !ids.has(row[key])));
    cascade(child, gone);
  };
  if (table === "ad_researcher_runs") {
    drop("ad_researcher_ads", "run_id");
    drop("ad_researcher_briefs", "run_id");
  }
  if (table === "ad_researcher_ads") {
    drop("ad_researcher_labels", "ad_id");
    const briefs = own("ad_researcher_briefs");
    if (briefs.some((b) => ids.has(b.source_ad_id))) writeTable("ad_researcher_briefs", briefs.map((b) => (ids.has(b.source_ad_id) ? { ...b, source_ad_id: null } : b)));
  }
}

/* ————————————————————————————— the worker's lease */

type Rpc = { data: unknown; error: DbError | null };
type Stored<T> = Promise<{ data: T; error: null } | { data: null; error: DbError }>;

function rpc(name: string, params: Record<string, unknown>): PromiseLike<Rpc> {
  const run = (): Rpc => {
    const runs = own("ad_researcher_runs");
    const at = runs.findIndex((r) => r.id === params.p_run);
    if (name === "ad_researcher_claim") {
      // A batch with a job, whose lease has run out or is this step's own.
      const row = runs[at];
      const now = Date.now();
      const free = row && row.job !== null && row.job !== undefined && (!row.lease_until || Date.parse(String(row.lease_until)) < now || row.lease_owner === params.p_owner);
      if (!free) return { data: false, error: null };
      const seconds = Math.max(5, Math.min(Number(params.p_seconds ?? 60) || 60, 900));
      const next = [...runs];
      next[at] = { ...row, lease_owner: params.p_owner, lease_until: new Date(now + seconds * 1000).toISOString(), steps: Number(row.steps ?? 0) + 1, updated_at: stamp() };
      writeTable("ad_researcher_runs", next);
      return { data: true, error: null };
    }
    if (name === "ad_researcher_release") {
      const row = runs[at];
      if (row && row.lease_owner === params.p_owner) {
        const next = [...runs];
        next[at] = { ...row, lease_owner: null, lease_until: null, updated_at: stamp() };
        writeTable("ad_researcher_runs", next);
      }
      return { data: null, error: null };
    }
    return { data: null, error: { message: `The local store has no function "${name}".` } };
  };
  let result: Rpc;
  try {
    result = run();
  } catch (e) {
    result = { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
  }
  return Promise.resolve(result);
}

/* ————————————————————————————— the file store */

type Body = Uint8Array | ArrayBuffer | Blob;

const bytesOf = async (body: Body) =>
  body instanceof Uint8Array ? body : body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(await body.arrayBuffer());

const storageRoot = (root: string, bucket: string) => join(/*turbopackIgnore: true*/ root, "storage", bucket);

/** A file in your store, or a built-in batch's while they're shown. */
function located(bucket: string, path: string): string | null {
  const mine = inside(storageRoot(dataDir(), bucket), path);
  if (mine && existsSync(/*turbopackIgnore: true*/ mine)) return mine;
  if (demoShown()) {
    for (const dir of builtInDirs()) {
      const builtIn = inside(storageRoot(dir, bucket), path);
      if (builtIn && existsSync(/*turbopackIgnore: true*/ builtIn)) return builtIn;
    }
  }
  return null;
}

export function bucket(name: string) {
  return {
    async upload(path: string, body: Body, options: { contentType?: string; upsert?: boolean } = {}): Stored<{ path: string }> {
      const file = inside(storageRoot(dataDir(), name), path);
      if (!file) return { data: null, error: { message: "Invalid key" } };
      if (!options.upsert && existsSync(/*turbopackIgnore: true*/ file)) return { data: null, error: { message: "The resource already exists" } };
      await writeAtomic(file, await bytesOf(body));
      return { data: { path }, error: null };
    },
    async download(path: string): Stored<Blob> {
      const file = located(name, path);
      if (!file) return { data: null, error: { message: "Object not found" } };
      try {
        return { data: new Blob([new Uint8Array(await readFile(/*turbopackIgnore: true*/ file))]), error: null };
      } catch {
        return { data: null, error: { message: "Object not found" } };
      }
    },
    async remove(paths: string[]): Stored<{ name: string }[]> {
      const removed: { name: string }[] = [];
      for (const path of paths) {
        const file = inside(storageRoot(dataDir(), name), path);
        if (!file || !existsSync(/*turbopackIgnore: true*/ file)) continue;
        await rm(/*turbopackIgnore: true*/ file, { force: true });
        removed.push({ name: path });
      }
      return { data: removed, error: null };
    },
    /** There are no links to sign here: a file that's there gets its own path back, one that isn't an error. */
    async createSignedUrl(path: string, _seconds: number): Stored<{ signedUrl: string }> {
      return located(name, path) ? { data: { signedUrl: path }, error: null } : { data: null, error: { message: "Object not found" } };
    },
    async createSignedUrls(paths: string[], _seconds: number) {
      return {
        data: paths.map((path) => (located(name, path) ? { path, signedUrl: path, error: null } : { path, signedUrl: "", error: "Object not found" })),
        error: null,
      };
    },
    /** The size of a stored file, or null. */
    async size(path: string) {
      const file = located(name, path);
      return file ? (await stat(/*turbopackIgnore: true*/ file)).size : null;
    },
  };
}

/* ————————————————————————————— the client */

export type LocalDb = {
  from<T extends TableName>(table: T): LocalQuery<RowOf<T>>;
  rpc(name: "ad_researcher_claim" | "ad_researcher_release", params: Record<string, unknown>): PromiseLike<Rpc>;
  storage: { from(bucketName: string): ReturnType<typeof bucket> };
};

export function localDb(): LocalDb {
  return {
    from<T extends TableName>(table: T) {
      if (!(TABLES as readonly string[]).includes(table)) throw new Error(`The local store has no table "${table}".`);
      return new LocalQuery<RowOf<T>>(table);
    },
    rpc,
    storage: { from: bucket },
  };
}

/** The same client, the way the pages and actions ask for one. */
export async function createClient(): Promise<LocalDb> {
  return localDb();
}
