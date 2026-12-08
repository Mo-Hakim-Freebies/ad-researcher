// Ad Researcher on your own computer: the demo batch as the app loads it, a frame served from the local file store,
// an upload kept there, and the sentence a missing key gets. Real local store, real files; no network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { DIMENSIONS } from "@/lib/ad-researcher/schema";
import { localDb } from "@/lib/local-db";
import { loadRunAds, toLabAd } from "@/lib/ad-researcher/store";
import { researchFindings } from "@/lib/ad-researcher/findings";
import { addKey, labConfig } from "@/lib/ad-researcher/env";
import { JEV_VERSION } from "@/lib/ad-researcher/providers";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (task: () => Promise<void>) => void task() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const REPO = process.cwd();
const DEMO_RUNS = JSON.parse(readFileSync(join(REPO, "demo", "db", "ad_researcher_runs.json"), "utf8")) as { id: string; name: string }[];
const DEMO = DEMO_RUNS[0];

let dir: string;
const env = { ...process.env };
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ad-researcher-app-"));
});
afterAll(() => {
  process.env = { ...env };
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.AD_RESEARCHER_DATA_DIR = join(dir, `data-${Math.random().toString(36).slice(2)}`);
  process.env.AD_RESEARCHER_DEMO_DIR = join(REPO, "demo");
  process.env.AD_RESEARCHER_EXAMPLES_DIR = join(REPO, "examples");
  delete process.env.AD_RESEARCHER_DEMO;
});

describe("the demo batch", () => {
  it("is one fictional brand, marked as demo, with 36 analysed ads and Jev's seven labels on each", async () => {
    expect(DEMO_RUNS).toHaveLength(1);
    expect(DEMO.name).toBe("Northwind Coaching (demo brand)");
    const rows = await loadRunAds(localDb(), DEMO.id);
    expect(rows).toHaveLength(36);
    for (const row of rows) {
      expect(row.status).toBe("complete");
      expect(row.brand).toBe("Northwind Coaching (demo brand)");
      expect(row.analysis_provider).toBe("jev");
      // The current version of the request: Analyse leaves the demo be.
      expect(row.analysis_version).toBe(JEV_VERSION);
      expect(row.model).toMatch(/demo/i);
      expect(row.warning).toMatch(/^Demo data: this fictional/);
      expect(Number(row.analysis_cost_usd)).toBe(0);
      expect(row.url).toBeNull();
      const ad = toLabAd(row);
      expect(Object.keys(ad.labels ?? {}).sort()).toEqual([...DIMENSIONS].sort());
      expect(ad.frames?.length).toBeGreaterThan(0);
      expect(ad.imageUrl).toMatch(/^\/api\/ad-researcher\/frame\//);
    }
    // Enough dated ads, running and stopped, for the findings to have something to say.
    const findings = researchFindings(rows.map(toLabAd));
    expect(findings.map((f) => f.dimension)).toEqual(["format", "hook", "offer"]);
  });

  it("opens on the research page with no keys set and no batch of your own, and says it's the demo", async () => {
    for (const key of ["TYPESAFE_API_KEY", "APIFY_TOKEN", "ANTHROPIC_API_KEY", "FIREWORKS_API_KEY", "GROQ_API_KEY", "LLM_API_KEY"]) delete process.env[key];
    const { default: Page } = await import("@/app/admin/ad-researcher/page");
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${DEMO.id}`);
    const page = (await Page({ searchParams: Promise.resolve({ run: DEMO.id }) })) as { props: Record<string, unknown> };
    const props = page.props as { demo: boolean; selected: { ads: unknown[]; briefs: unknown[] }; creators: { name: string }[]; connections: { jev: boolean; apify: boolean } };
    expect(props.demo).toBe(true);
    expect((page.props as { example: boolean }).example).toBe(false);
    expect(props.selected.ads).toHaveLength(36);
    expect(props.selected.briefs).toHaveLength(3);
    // Both built-in batches are in the row of creators, the example a click away.
    expect(props.creators.map((c) => c.name).sort()).toEqual(["Example: Alex Hormozi, public Meta ads", "Northwind Coaching (demo brand)"]);
    expect(props.connections).toMatchObject({ jev: false, apify: false });
  });

  it("can't be changed from the app: Analyse and Delete say why", async () => {
    process.env.TYPESAFE_API_KEY = "test-key-not-real";
    const { deleteRun, startAnalysis } = await import("@/app/admin/ad-researcher/actions");
    const analysed = await startAnalysis(DEMO.id);
    expect(analysed).toEqual({ ok: false, error: "Every ad is already analysed." });
    const deleted = await deleteRun(DEMO.id);
    expect(deleted.ok).toBe(false);
    expect(!deleted.ok && deleted.error).toContain("This is a built-in example batch, so it can't be changed.");
    delete process.env.TYPESAFE_API_KEY;
  });
});

describe("a frame, from the local file store", () => {
  it("is served as the JPEG on disk, and its small copy is made once and kept in ./data", async () => {
    const [row] = await loadRunAds(localDb(), DEMO.id);
    const { GET } = await import("@/app/api/ad-researcher/frame/[adId]/[index]/route");
    const ask = (q = "") => GET(new NextRequest(`http://127.0.0.1:3777/api/ad-researcher/frame/${row.id}/0${q}`), { params: Promise.resolve({ adId: row.id, index: "0" }) });
    const whole = await ask();
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("image/jpeg");
    const bytes = new Uint8Array(await whole.arrayBuffer());
    const path = (row.frames as { path: string }[])[0].path;
    expect(bytes).toEqual(new Uint8Array(readFileSync(join(REPO, "demo", "storage", "ad-researcher", path))));
    const small = await ask("?thumb=1");
    expect(small.status).toBe(200);
    const meta = await sharp(Buffer.from(await small.arrayBuffer())).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(128);
    // Kept beside the frame, in your own data folder (the demo's folder is never written to).
    const kept = join(process.env.AD_RESEARCHER_DATA_DIR!, "storage", "ad-researcher", path.replace(/\/frames\/([^/]+)\/(\d+)\.jpg$/, "/thumbs/$1/$2-128.jpg"));
    await vi.waitFor(() => expect(readFileSync(kept).length).toBeGreaterThan(100));
  });

  it("an ad that isn't there gets a 404", async () => {
    const { GET } = await import("@/app/api/ad-researcher/frame/[adId]/[index]/route");
    const id = "22222222-2222-4222-8222-222222222222";
    const res = await GET(new NextRequest(`http://127.0.0.1:3777/api/ad-researcher/frame/${id}/0`), { params: Promise.resolve({ adId: id, index: "0" }) });
    expect(res.status).toBe(404);
  });
});

describe("an upload, from the browser to ./data", () => {
  it("is kept where startUploads said, becomes an ad with finishUploads, and is refused anywhere else", async () => {
    const { startUploads, finishUploads } = await import("@/app/admin/ad-researcher/actions");
    const png = await sharp({ create: { width: 40, height: 50, channels: 3, background: "#336699" } }).png().toBuffer();
    const plan = await startUploads({ files: [{ name: "spring-sale.png", type: "image/png", size: png.length }] });
    if (!plan.ok) throw new Error(plan.error);
    const [u] = plan.uploads;
    expect(u.path).toMatch(new RegExp(`^local/${plan.runId}/uploads/[0-9a-f-]{36}\\.png$`));
    const { PUT } = await import("@/app/api/ad-researcher/upload/route");
    const put = (path: string, type = "image/png") =>
      PUT(new NextRequest(`http://127.0.0.1:3777/api/ad-researcher/upload?path=${encodeURIComponent(path)}`, { method: "PUT", headers: { "content-type": type }, body: new Uint8Array(png) }));
    expect((await put(u.path)).status).toBe(201);
    // Not twice, not as another type, not outside a batch's uploads folder.
    expect((await put(u.path)).status).toBe(409);
    expect((await put(u.path.replace(/\.png$/, ".jpg"), "image/png")).status).toBe(415);
    expect((await put("../../etc/passwd")).status).toBe(400);
    expect((await put(`local/${"3".repeat(8)}-3333-4333-8333-${"3".repeat(12)}/uploads/${"4".repeat(8)}-4444-4444-8444-${"4".repeat(12)}.png`)).status).toBe(404);
    const stored = readFileSync(join(process.env.AD_RESEARCHER_DATA_DIR!, "storage", "ad-researcher", u.path));
    expect(stored.equals(png)).toBe(true);
    const done = await finishUploads({ runId: plan.runId, uploads: [u] });
    expect(done).toEqual({ ok: true, added: 1 });
    const [ad] = await loadRunAds(localDb(), plan.runId);
    expect(ad).toMatchObject({ brand: "spring-sale", kind: "image", source: "upload", storage_path: u.path, status: "pending" });
  });
});

describe("a missing key", () => {
  it("is asked for in the .env file, with how to restart, everywhere it's named", async () => {
    expect(addKey("APIFY_TOKEN")).toBe("Add APIFY_TOKEN to your .env file, then restart (Ctrl+C, then npm start).");
    for (const key of ["TYPESAFE_API_KEY", "APIFY_TOKEN"]) delete process.env[key];
    expect(labConfig()).toMatchObject({ jev: false, apify: false });
    const { startCollection, startAnalysis } = await import("@/app/admin/ad-researcher/actions");
    const collect = await startCollection({ urls: ["https://www.facebook.com/ads/library/?q=acme"], perSource: 100 });
    expect(collect).toEqual({ ok: false, error: "Apify key missing. Add APIFY_TOKEN to your .env file, then restart (Ctrl+C, then npm start)." });
    const analyse = await startAnalysis("55555555-5555-4555-8555-555555555555");
    expect(analyse).toEqual({ ok: false, error: "Add TYPESAFE_API_KEY to your .env file, then restart (Ctrl+C, then npm start)." });
    // The page's own setup note says the same.
    const workflow = readFileSync(join(REPO, "src/app/admin/ad-researcher/workflow.tsx"), "utf8");
    expect(workflow).toContain("const addKey = (name: string) => `Add ${name} to your .env file, then restart (Ctrl+C, then npm start).`;");
    expect(workflow).not.toMatch(/redeploy|Environment Variables/);
  });
});

describe("a batch analysed in the background, in the app's own process", () => {
  it("uploads, Analyse, and the worker's steps run by themselves until every ad has Jev's seven labels (Jev stood in for)", async () => {
    process.env.TYPESAFE_API_KEY = "test-key-not-real";
    process.env.TRANSCRIPTION_PROVIDER = "none";
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
      asked.push(String(url));
      if (String(url) !== "https://api.typesafe.ai/v1/systemone") throw new Error(`unexpected call to ${url}`);
      const body = init.body instanceof FormData ? await (init.body.get("request") as Blob).text() : String(init.body);
      const { questions } = JSON.parse(body) as { questions: Record<string, { criteria: Record<string, string> }> };
      const answers = Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, { type: "choice", choice: Object.keys(q.criteria)[0], confidence: 0.9 }]));
      return Response.json({ model: "jev-test", usage: { input_tokens: 1000 }, answers });
    });
    try {
      const { startUploads, finishUploads, startAnalysis, runFeed } = await import("@/app/admin/ad-researcher/actions");
      const { PUT } = await import("@/app/api/ad-researcher/upload/route");
      const pictures = await Promise.all(["#aa3322", "#2233aa"].map((c) => sharp({ create: { width: 300, height: 400, channels: 3, background: c } }).png().toBuffer()));
      const plan = await startUploads({ files: pictures.map((p, i) => ({ name: `creative-${i}.png`, type: "image/png", size: p.length })) });
      if (!plan.ok) throw new Error(plan.error);
      for (const [i, u] of plan.uploads.entries())
        await PUT(new NextRequest(`http://127.0.0.1:3777/api/ad-researcher/upload?path=${encodeURIComponent(u.path)}`, { method: "PUT", headers: { "content-type": "image/png" }, body: new Uint8Array(pictures[i]) }));
      expect(await finishUploads({ runId: plan.runId, uploads: plan.uploads })).toEqual({ ok: true, added: 2 });

      const started = await startAnalysis(plan.runId);
      expect(started).toEqual({ ok: true, queued: 2, warning: null });
      // Nobody calls the worker: the chain runs by itself, and the page's progress feed sees it finish.
      await vi.waitFor(
        async () => {
          const feed = await runFeed(plan.runId, new Date(0).toISOString());
          if (!feed.ok) throw new Error(feed.error);
          expect(feed.run.job).toBeNull();
          expect(feed.counts).toMatchObject({ total: 2, complete: 2 });
        },
        { timeout: 20_000, interval: 100 },
      );
      const ads = (await loadRunAds(localDb(), plan.runId)).map(toLabAd);
      for (const ad of ads) {
        expect(Object.keys(ad.labels ?? {}).sort()).toEqual([...DIMENSIONS].sort());
        expect(ad.frames?.length).toBe(1);
      }
      const { data: run } = await localDb().from("ad_researcher_runs").select("status, log, lease_owner").eq("id", plan.runId).single();
      expect(run).toMatchObject({ status: "complete", lease_owner: null });
      expect(JSON.stringify(run!.log)).toContain("Analysis finished.");
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.every((u) => u === "https://api.typesafe.ai/v1/systemone")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.TYPESAFE_API_KEY;
      delete process.env.TRANSCRIPTION_PROVIDER;
    }
  }, 30_000);
});
