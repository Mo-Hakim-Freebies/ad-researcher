// Ad Researcher · the local store (src/lib/local-db): the tables as JSON files in a folder of the test's own, read and
// written the way the research code reads and writes them, the worker's lease, and the file store.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEMO_REFUSED, localDb } from "@/lib/local-db";
import { insertAds, loadRunAds, runCounts, toLabAd } from "@/lib/ad-researcher/store";
import { normalizeMany } from "@/lib/ad-researcher/data";

let dir: string;
const env = { ...process.env };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ad-researcher-db-"));
  process.env.AD_RESEARCHER_DATA_DIR = join(dir, "data");
  process.env.AD_RESEARCHER_DEMO_DIR = join(dir, "no-demo");
  process.env.AD_RESEARCHER_EXAMPLES_DIR = join(dir, "no-examples");
  delete process.env.AD_RESEARCHER_DEMO;
});
afterEach(() => {
  process.env = { ...env };
  rmSync(dir, { recursive: true, force: true });
});

const tableFile = (table: string) => join(dir, "data", "db", `${table}.json`);
const onDisk = (table: string) => JSON.parse(readFileSync(tableFile(table), "utf8")) as Record<string, unknown>[];

async function newRun(name = "Acme Fitness · 2026-12-01") {
  const db = localDb();
  const { data, error } = await db.from("ad_researcher_runs").insert({ name, source: "import" }).select("id, workspace_id, name, status, log, steps").single();
  if (error) throw new Error(error.message);
  return data;
}

describe("the tables", () => {
  it("insert fills in the columns' defaults and keeps the row in its table's file", async () => {
    const run = await newRun();
    expect(run.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(run).toMatchObject({ workspace_id: "local", status: "ready", log: [], steps: 0 });
    const saved = onDisk("ad_researcher_runs");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ id: run.id, name: "Acme Fitness · 2026-12-01", job: null, jev_cost_usd: 0, brief_cursor: 0 });
    // Written whole and renamed into place: no temporary file is left beside it.
    expect(readdirSync(join(dir, "data", "db")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("a row that's missing a required column is refused, as the database refuses it", async () => {
    const { data, error } = await localDb().from("ad_researcher_runs").insert({ source: "import" }).select("id").single();
    expect(data).toBeNull();
    expect(error?.message).toContain('"name"');
    expect(existsSync(tableFile("ad_researcher_runs"))).toBe(false);
  });

  it("select, eq, in, order, range, limit, maybeSingle and counts read as the hosted client did", async () => {
    const run = await newRun();
    const ads = normalizeMany(
      Array.from({ length: 12 }, (_, n) => ({ id: `ad-${n}`, brand: "Acme Fitness", text: `Ad number ${n}` })),
      { source: "import" },
    );
    expect(await insertAds(localDb(), run, ads)).toBe(12);
    // The same ad twice in a run is kept once.
    expect(await insertAds(localDb(), run, ads.slice(0, 3))).toBe(0);
    const db = localDb();
    const { data: page } = await db.from("ad_researcher_ads").select("ad_key, position").eq("run_id", run.id).order("position", { ascending: false }).range(2, 4);
    expect(page).toEqual([
      { ad_key: "ad-9", position: 9 },
      { ad_key: "ad-8", position: 8 },
      { ad_key: "ad-7", position: 7 },
    ]);
    const { data: some } = await db.from("ad_researcher_ads").select("ad_key").in("ad_key", ["ad-1", "ad-5", "nope"]).order("ad_key");
    expect(some?.map((a) => a.ad_key)).toEqual(["ad-1", "ad-5"]);
    const { data: last } = await db.from("ad_researcher_ads").select("position").eq("run_id", run.id).order("position", { ascending: false }).limit(1).maybeSingle();
    expect(last).toEqual({ position: 11 });
    const { data: none } = await db.from("ad_researcher_ads").select("id").eq("ad_key", "nope").maybeSingle();
    expect(none).toBeNull();
    const { count, data: head } = await db.from("ad_researcher_ads").select("id", { count: "exact", head: true }).eq("run_id", run.id).eq("status", "pending");
    expect(head).toBeNull();
    expect(count).toBe(12);
    expect(await runCounts(db, run.id)).toEqual({ total: 12, pending: 12, processing: 0, complete: 0, failed: 0 });
    const many = await db.from("ad_researcher_ads").select("id").eq("run_id", run.id).single();
    expect(many.error?.code).toBe("PGRST116");
  });

  it("update moves updated_at on, always forward, and only the matching rows change", async () => {
    const run = await newRun();
    await insertAds(localDb(), run, normalizeMany([{ id: "a", text: "one" }, { id: "b", text: "two" }], { source: "import" }));
    const db = localDb();
    const before = (await db.from("ad_researcher_ads").select("ad_key, updated_at").order("ad_key")).data!;
    const { data: changed } = await db.from("ad_researcher_ads").update({ status: "failed", error: "Broken" }).eq("ad_key", "a").select("ad_key, status");
    expect(changed).toEqual([{ ad_key: "a", status: "failed" }]);
    const { data: after } = await db.from("ad_researcher_ads").select("ad_key, status, error, updated_at").order("ad_key");
    expect(after![0]).toMatchObject({ status: "failed", error: "Broken" });
    expect(Date.parse(after![0].updated_at)).toBeGreaterThan(Date.parse(before[0].updated_at));
    expect(after![1]).toMatchObject({ status: "pending", error: null, updated_at: before[1].updated_at });
    // What changed since a moment: the progress feed's own question.
    const { data: since } = await db.from("ad_researcher_ads").select("ad_key").gt("updated_at", before[1].updated_at);
    expect(since?.map((a) => a.ad_key)).toEqual(["a"]);
  });

  it("or, not, is, like and lt read PostgREST's filters", async () => {
    const run = await newRun();
    await insertAds(localDb(), run, normalizeMany([{ id: "a" , text: "x"}, { id: "b", text: "y" }, { id: "c", text: "z" }], { source: "import" }));
    const db = localDb();
    await db.from("ad_researcher_ads").update({ status: "complete", analysis_version: "jev-vision-v1" }).eq("ad_key", "a");
    await db.from("ad_researcher_ads").update({ status: "complete", analysis_version: "old" }).eq("ad_key", "b");
    await db.from("ad_researcher_ads").update({ status: "complete" }).eq("ad_key", "c");
    const { data: stale } = await db
      .from("ad_researcher_ads")
      .select("ad_key")
      .eq("status", "complete")
      .or("analysis_version.is.null,analysis_version.neq.jev-vision-v1")
      .order("ad_key");
    expect(stale?.map((a) => a.ad_key)).toEqual(["b", "c"]);
    await db.from("ad_researcher_ads").update({ error: "Meta's link expired on 2 Dec" }).eq("ad_key", "c");
    const { count } = await db.from("ad_researcher_ads").select("id", { count: "exact", head: true }).like("error", "Meta's link expired%");
    expect(count).toBe(1);
    await db.from("ad_researcher_runs").update({ job: "analyse", status: "analysing" }).eq("id", run.id);
    const { data: working } = await db.from("ad_researcher_runs").select("id").not("job", "is", null);
    expect(working).toEqual([{ id: run.id }]);
    const { data: idle } = await db.from("ad_researcher_runs").select("id").is("job", null);
    expect(idle).toEqual([]);
    await db.from("ad_researcher_ads").update({ processing_since: "2026-12-01T10:00:00.000Z" }).eq("ad_key", "a");
    const { data: old } = await db.from("ad_researcher_ads").select("ad_key").lt("processing_since", "2026-12-01T11:00:00Z");
    expect(old?.map((a) => a.ad_key)).toEqual(["a"]);
  });

  it("an ad is read with its labels, and labels upsert on (ad, dimension)", async () => {
    const run = await newRun();
    await insertAds(localDb(), run, normalizeMany([{ id: "a", text: "Tired of guessing?" }], { source: "import" }));
    const db = localDb();
    const { data: ad } = await db.from("ad_researcher_ads").select("id").single();
    const label = (dimension: string, value: string, confidence: number) => ({ ad_id: ad!.id, workspace_id: "local", dimension, value, confidence });
    await db.from("ad_researcher_labels").upsert([label("hook", "curiosity", 0.6), label("format", "graphic", 0.9)], { onConflict: "ad_id,dimension" });
    await db.from("ad_researcher_labels").upsert([label("hook", "frustration", 0.8)], { onConflict: "ad_id,dimension" });
    await db.from("ad_researcher_ads").update({ status: "complete" }).eq("id", ad!.id);
    expect(onDisk("ad_researcher_labels")).toHaveLength(2);
    const [read] = await loadRunAds(db, run.id);
    expect(read.ad_researcher_labels).toEqual(
      expect.arrayContaining([
        { dimension: "hook", value: "frustration", confidence: 0.8 },
        { dimension: "format", value: "graphic", confidence: 0.9 },
      ]),
    );
    expect(toLabAd(read).labels).toEqual({ hook: { value: "frustration", confidence: 0.8 }, format: { value: "graphic", confidence: 0.9 } });
  });

  it("deleting a batch deletes its ads, their labels and its briefs, and leaves other batches be", async () => {
    const keep = await newRun("Keep · 2026-12-01");
    const gone = await newRun("Gone · 2026-12-01");
    const db = localDb();
    for (const run of [keep, gone]) await insertAds(db, run, normalizeMany([{ id: "a", text: "x" }], { source: "import" }));
    const { data: ads } = await db.from("ad_researcher_ads").select("id, run_id");
    for (const ad of ads!) await db.from("ad_researcher_labels").insert({ ad_id: ad.id, workspace_id: "local", dimension: "cta", value: "learn", confidence: 0.7 });
    await db.from("ad_researcher_briefs").insert({ run_id: gone.id, workspace_id: "local", title: "T", hook: "H", kind: "outline" });
    const { error } = await db.from("ad_researcher_runs").delete().eq("id", gone.id);
    expect(error).toBeNull();
    expect(onDisk("ad_researcher_runs").map((r) => r.id)).toEqual([keep.id]);
    expect(onDisk("ad_researcher_ads").map((r) => r.run_id)).toEqual([keep.id]);
    expect(onDisk("ad_researcher_labels")).toHaveLength(1);
    expect(onDisk("ad_researcher_briefs")).toEqual([]);
  });
});

describe("the worker's lease (ad_researcher_claim / ad_researcher_release)", () => {
  it("claims only a batch with a job, holds it against another step, and counts the steps", async () => {
    const run = await newRun();
    const db = localDb();
    // No job: nothing to claim.
    expect((await db.rpc("ad_researcher_claim", { p_run: run.id, p_owner: "a", p_seconds: 65 })).data).toBe(false);
    await db.from("ad_researcher_runs").update({ job: "analyse", status: "analysing" }).eq("id", run.id);
    expect((await db.rpc("ad_researcher_claim", { p_run: run.id, p_owner: "a", p_seconds: 65 })).data).toBe(true);
    const { data: held } = await db.from("ad_researcher_runs").select("lease_owner, lease_until, steps").eq("id", run.id).single();
    expect(held!.lease_owner).toBe("a");
    expect(Date.parse(held!.lease_until!) - Date.now()).toBeGreaterThan(60_000);
    expect(held!.steps).toBe(1);
    // Another step is refused while the lease lasts; the holder may claim again.
    expect((await db.rpc("ad_researcher_claim", { p_run: run.id, p_owner: "b", p_seconds: 65 })).data).toBe(false);
    expect((await db.rpc("ad_researcher_claim", { p_run: run.id, p_owner: "a", p_seconds: 65 })).data).toBe(true);
    // Only the holder can let it go.
    await db.rpc("ad_researcher_release", { p_run: run.id, p_owner: "b" });
    expect((await db.from("ad_researcher_runs").select("lease_owner").eq("id", run.id).single()).data!.lease_owner).toBe("a");
    await db.rpc("ad_researcher_release", { p_run: run.id, p_owner: "a" });
    const { data: free } = await db.from("ad_researcher_runs").select("lease_owner, lease_until, steps").eq("id", run.id).single();
    expect(free).toEqual({ lease_owner: null, lease_until: null, steps: 2 });
    expect((await db.rpc("ad_researcher_claim", { p_run: run.id, p_owner: "b", p_seconds: 65 })).data).toBe(true);
  });

  it("a lease that has run out can be taken by the next step; leases last 5 seconds to 15 minutes", async () => {
    const run = await newRun();
    const db = localDb();
    await db.from("ad_researcher_runs").update({ job: "collect", status: "collecting", lease_owner: "dead", lease_until: new Date(Date.now() - 1000).toISOString() }).eq("id", run.id);
    expect((await db.rpc("ad_researcher_claim", { p_run: run.id, p_owner: "next", p_seconds: 1 })).data).toBe(true);
    const { data } = await db.from("ad_researcher_runs").select("lease_until").eq("id", run.id).single();
    const seconds = (Date.parse(data!.lease_until!) - Date.now()) / 1000;
    expect(seconds).toBeGreaterThan(3);
    expect(seconds).toBeLessThanOrEqual(5.1);
  });
});

describe("the file store", () => {
  it("upload, download, signed-url presence and remove, under data/storage, never outside it", async () => {
    const files = localDb().storage.from("ad-researcher");
    const path = "local/run-1/frames/ad-1/0.jpg";
    expect((await files.upload(path, new Uint8Array([0xff, 0xd8, 1, 2]), { contentType: "image/jpeg" })).error).toBeNull();
    expect(readFileSync(join(dir, "data", "storage", "ad-researcher", path))).toEqual(Buffer.from([0xff, 0xd8, 1, 2]));
    // Not over a file that's there, unless asked to.
    expect((await files.upload(path, new Uint8Array([9]))).error?.message).toMatch(/exists/);
    expect((await files.upload(path, new Uint8Array([0xff, 0xd8, 3]), { upsert: true })).error).toBeNull();
    const { data: blob } = await files.download(path);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 3]));
    const { data: signed } = await files.createSignedUrls([path, "local/run-1/frames/ad-1/9.jpg"], 60);
    expect(signed.map((s) => Boolean(s.signedUrl && !s.error))).toEqual([true, false]);
    expect((await files.remove([path])).data).toEqual([{ name: path }]);
    expect((await files.download(path)).data).toBeNull();
    for (const bad of ["../escape.jpg", "/etc/passwd", "local/../../x.jpg", "local//x.jpg"]) {
      expect((await files.upload(bad, new Uint8Array([1]))).error).not.toBeNull();
      expect((await files.download(bad)).data).toBeNull();
    }
    expect(existsSync(join(dir, "escape.jpg"))).toBe(false);
  });
});

describe("the demo batch, beside your own", () => {
  it("is read only: changing it is refused with a sentence that says why", async () => {
    // A demo folder of the test's own: one batch, one ad.
    process.env.AD_RESEARCHER_DEMO_DIR = join(dir, "demo");
    const { writeAtomicSync } = await import("@/lib/local-db/files");
    const runId = "11111111-1111-4111-8111-111111111111";
    writeAtomicSync(join(dir, "demo", "db", "ad_researcher_runs.json"), JSON.stringify([{ id: runId, name: "Northwind Coaching (demo brand)", source: "import", status: "complete", job: null, created_at: "2026-12-01T09:00:00.000Z", updated_at: "2026-12-01T09:00:00.000Z" }]));
    const db = localDb();
    expect((await db.from("ad_researcher_runs").select("id")).data).toEqual([{ id: runId }]);
    const { error } = await db.from("ad_researcher_runs").delete().eq("id", runId);
    expect(error?.message).toBe(DEMO_REFUSED);
    const update = await db.from("ad_researcher_runs").update({ job: "analyse" }).eq("id", runId);
    expect(update.error?.message).toBe(DEMO_REFUSED);
    // Your first batch: the demo steps aside.
    const mine = await newRun();
    expect((await db.from("ad_researcher_runs").select("id")).data).toEqual([{ id: mine.id }]);
    // Under npm run demo it's always there.
    process.env.AD_RESEARCHER_DEMO = "1";
    expect((await db.from("ad_researcher_runs").select("id").order("created_at")).data?.map((r) => r.id).sort()).toEqual([mine.id, runId].sort());
  });
});
