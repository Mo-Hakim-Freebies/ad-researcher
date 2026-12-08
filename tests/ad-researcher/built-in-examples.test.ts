// The two built-in batches the app ships with: the Northwind Coaching demo brand (./demo, fictional) and
// "Example: Alex Hormozi, public Meta ads" (./examples/hormozi, real public ads labelled by Jev). Both load with no keys,
// both are read-only, and the example is one click away in the row of creators. Real local store, real files; no network.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DIMENSIONS } from "@/lib/ad-researcher/schema";
import { DEMO_REFUSED, builtInKind, localDb } from "@/lib/local-db";
import { loadRunAds, toLabAd } from "@/lib/ad-researcher/store";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (task: () => Promise<void>) => void task() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const REPO = process.cwd();
const EXAMPLE_DIR = join(REPO, "examples", "hormozi");
const read = (dir: string, table: string) => JSON.parse(readFileSync(join(dir, "db", `${table}.json`), "utf8")) as Record<string, unknown>[];
const DEMO_ID = read(join(REPO, "demo"), "ad_researcher_runs")[0].id as string;
const EXAMPLE_ID = "4c798557-87bf-4a23-8fe5-394f4075ce03";
const EXAMPLE_NAME = "Example: Alex Hormozi, public Meta ads";
const KEYS = ["TYPESAFE_API_KEY", "APIFY_TOKEN", "ANTHROPIC_API_KEY", "FIREWORKS_API_KEY", "GROQ_API_KEY", "LLM_API_KEY"];

let dir: string;
const env = { ...process.env };
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ad-researcher-examples-"));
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
  for (const key of KEYS) delete process.env[key];
});

describe("both built-in batches", () => {
  it("load with no keys: the app opens on the demo brand, and the example is in the row beside it", async () => {
    const { default: Page } = await import("@/app/admin/ad-researcher/page");
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${DEMO_ID}`);
    type Props = { demo: boolean; example: boolean; selected: { ads: unknown[]; briefs: unknown[] }; creators: { id: string; name: string }[] };
    const demo = (await Page({ searchParams: Promise.resolve({ run: DEMO_ID }) })) as { props: Props };
    expect(demo.props).toMatchObject({ demo: true, example: false });
    const example = (await Page({ searchParams: Promise.resolve({ run: EXAMPLE_ID }) })) as { props: Props };
    expect(example.props).toMatchObject({ demo: false, example: true });
    expect(example.props.selected.ads).toHaveLength(250);
    expect(example.props.selected.briefs).toHaveLength(0);
    // Switching is a click in the row: both are listed there, by their own ids.
    for (const props of [demo.props, example.props])
      expect(props.creators.map((c) => [c.id, c.name]).sort()).toEqual(
        [
          [DEMO_ID, "Northwind Coaching (demo brand)"],
          [EXAMPLE_ID, EXAMPLE_NAME],
        ].sort(),
      );
    expect(builtInKind(DEMO_ID)).toBe("demo");
    expect(builtInKind(EXAMPLE_ID)).toBe("example");
  });

  it("the example's notice says it's an example of public ads, not an endorsement, and never calls it fictional", () => {
    const view = readFileSync(join(REPO, "src/app/admin/ad-researcher/ad-researcher-view.tsx"), "utf8");
    const notice = /data-example-notice=""\>([\s\S]*?)<\/p>/.exec(view)?.[1].replace(/\s+/g, " ") ?? "";
    expect(notice).toContain("Example.");
    expect(notice).toContain("250 ads that were running on 8 Dec 2026");
    expect(notice).toContain("labelled by Jev");
    expect(notice).toContain("not an endorsement or affiliation");
    expect(notice).not.toMatch(/fictional/i);
  });

  it("the variations and studio pages load the example, and don't call it fictional", async () => {
    const { default: Variations } = await import("@/app/admin/ad-researcher/variations/page");
    // Nothing picked: the variations page opens on the demo brand too.
    await expect(Variations({ searchParams: Promise.resolve({}) })).rejects.toThrow(`REDIRECT /admin/ad-researcher/variations?run=${DEMO_ID}`);
    const variations = (await Variations({ searchParams: Promise.resolve({ run: EXAMPLE_ID }) })) as { props: { run: { id: string; name: string }; ads: unknown[] } };
    expect(variations.props.run).toEqual({ id: EXAMPLE_ID, name: EXAMPLE_NAME });
    expect(variations.props.ads).toHaveLength(250);
    expect(JSON.stringify(variations.props)).not.toMatch(/fictional/i);
    const { default: Studio } = await import("@/app/admin/ad-researcher/studio/page");
    const studio = (await Studio({ searchParams: Promise.resolve({ run: EXAMPLE_ID }) })) as { props: { run: { id: string; name: string }; images: string[] } };
    expect(studio.props.run).toEqual({ id: EXAMPLE_ID, name: EXAMPLE_NAME });
    expect(studio.props.images.length).toBeGreaterThan(0);
    expect(JSON.stringify(studio.props)).not.toMatch(/fictional/i);
  });
});

describe("Example: Alex Hormozi, public Meta ads", () => {
  it("has 250 analysed ads (171 video, 79 image) and 1750 labels, Jev's seven dimensions on each ad", async () => {
    const rows = await loadRunAds(localDb(), EXAMPLE_ID);
    expect(rows).toHaveLength(250);
    expect(rows.filter((r) => r.kind === "video")).toHaveLength(171);
    expect(rows.filter((r) => r.kind === "image")).toHaveLength(79);
    const { count } = await localDb()
      .from("ad_researcher_labels")
      .select("ad_id", { count: "exact", head: true })
      .in(
        "ad_id",
        rows.map((r) => r.id),
      );
    expect(count).toBe(1750);
    for (const row of rows) {
      expect(row.status).toBe("complete");
      expect(row.analysis_provider).toBe("jev");
      const ad = toLabAd(row);
      expect(Object.keys(ad.labels ?? {}).sort()).toEqual([...DIMENSIONS].sort());
      expect(ad.frames?.length).toBeGreaterThan(0);
    }
    const { data: run } = await localDb().from("ad_researcher_runs").select("name, status, source, job").eq("id", EXAMPLE_ID).single();
    expect(run).toEqual({ name: EXAMPLE_NAME, status: "complete", source: "apify", job: null });
  });

  it("is what the prepared files say, row for row", async () => {
    for (const table of ["ad_researcher_ads", "ad_researcher_labels"] as const) {
      const { data } = await localDb().from(table).select("*");
      const key = (r: Record<string, unknown>) => JSON.stringify([r.id ?? null, r.ad_id ?? null, r.dimension ?? null]);
      const shown = new Map(((data ?? []) as Record<string, unknown>[]).map((r) => [key(r), r]));
      const prepared = read(EXAMPLE_DIR, table);
      expect(prepared).toHaveLength(table === "ad_researcher_ads" ? 250 : 1750);
      for (const row of prepared) expect(shown.get(key(row))).toEqual(row);
    }
  });

  it("every frame it references is on disk, and the frame route serves it", async () => {
    const ads = read(EXAMPLE_DIR, "ad_researcher_ads") as { id: string; frames: { path: string }[] }[];
    const paths = ads.flatMap((ad) => ad.frames.map((f) => f.path));
    expect(paths).toHaveLength(763);
    for (const path of paths) expect(existsSync(join(EXAMPLE_DIR, "storage", "ad-researcher", path)), path).toBe(true);
    const ad = ads[0];
    const { GET } = await import("@/app/api/ad-researcher/frame/[adId]/[index]/route");
    const res = await GET(new NextRequest(`http://127.0.0.1:3777/api/ad-researcher/frame/${ad.id}/0`), { params: Promise.resolve({ adId: ad.id, index: "0" }) });
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(readFileSync(join(EXAMPLE_DIR, "storage", "ad-researcher", ad.frames[0].path))));
  });

  it("is read-only: delete, update and upsert are refused, and Delete in the app says why", async () => {
    const db = localDb();
    const [ad] = await loadRunAds(db, EXAMPLE_ID);
    expect((await db.from("ad_researcher_runs").delete().eq("id", EXAMPLE_ID)).error?.message).toBe(DEMO_REFUSED);
    expect((await db.from("ad_researcher_ads").update({ copy: "changed" }).eq("id", ad.id)).error?.message).toBe(DEMO_REFUSED);
    expect((await db.from("ad_researcher_labels").delete().eq("ad_id", ad.id)).error?.message).toBe(DEMO_REFUSED);
    expect((await db.from("ad_researcher_ads").upsert({ ...ad, copy: "changed" }, { onConflict: "id" })).error?.message).toBe(DEMO_REFUSED);
    expect(DEMO_REFUSED).not.toMatch(/fictional/i);
    const { deleteRun } = await import("@/app/admin/ad-researcher/actions");
    const deleted = await deleteRun(EXAMPLE_ID);
    expect(!deleted.ok && deleted.error).toContain(DEMO_REFUSED);
    // Nothing of it was written to your own folder.
    expect(existsSync(join(process.env.AD_RESEARCHER_DATA_DIR!, "db", "ad_researcher_ads.json"))).toBe(false);
    expect((await loadRunAds(db, EXAMPLE_ID)).find((r) => r.id === ad.id)?.copy).toBe(ad.copy);
  });

  it("steps aside with the demo once you have a batch of your own, and is always there under npm run demo", async () => {
    const db = localDb();
    const { data: mine } = await db.from("ad_researcher_runs").insert({ name: "Mine", source: "import" }).select("id").single();
    expect((await db.from("ad_researcher_runs").select("id")).data).toEqual([{ id: mine!.id }]);
    expect(builtInKind(EXAMPLE_ID)).toBeNull();
    process.env.AD_RESEARCHER_DEMO = "1";
    expect((await db.from("ad_researcher_runs").select("id")).data?.map((r) => r.id).sort()).toEqual([DEMO_ID, EXAMPLE_ID, mine!.id].sort());
  });
});

describe("the built-in data", () => {
  const files = ["demo", "examples"].flatMap((root) =>
    readdirSync(join(REPO, root), { recursive: true, encoding: "utf8" })
      .map((p) => join(REPO, root, p))
      .filter((p) => p.endsWith(".json")),
  );

  it("has no Meta CDN links and no ids from anywhere but this app", () => {
    expect(files.length).toBe(9);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/fbcdn|scontent[.-]/i);
      const rows = JSON.parse(text) as Record<string, unknown>[];
      for (const row of rows) {
        if ("workspace_id" in row) expect(row.workspace_id, file).toBe("local");
        if ("created_by" in row) expect(row.created_by, file).toBeNull();
        if ("image_url" in row) expect(row.image_url === null || String(row.image_url).startsWith("/"), file).toBe(true);
        if ("media_url" in row) expect(row.media_url === null || String(row.media_url).startsWith("/"), file).toBe(true);
      }
    }
    // Every frame lives under this app's own workspace folder.
    for (const ad of read(EXAMPLE_DIR, "ad_researcher_ads") as { frames: { path: string }[] }[])
      for (const f of ad.frames) expect(f.path.startsWith(`local/${EXAMPLE_ID}/frames/`)).toBe(true);
  });
});

// The list of names that must not appear in this repo lives beside it (../scrub-terms.txt), outside the repo itself;
// without it, this is skipped.
const TERMS = join(REPO, "..", "scrub-terms.txt");
describe.skipIf(!existsSync(TERMS))("the scrub list", () => {
  it("matches nothing in the repo's files (what git tracks or would: not node_modules, .next, data or build files)", () => {
    const terms = readFileSync(TERMS, "utf8")
      .split("\n")
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => new RegExp(t, "i"));
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: REPO, encoding: "utf8" }).split("\0").filter(Boolean);
    expect(files.length).toBeGreaterThan(900);
    const hits: string[] = [];
    for (const file of files) {
      if (!existsSync(join(REPO, file))) continue;
      const bytes = readFileSync(join(REPO, file));
      // As grep -I: a picture or a font is bytes, not words, and any three letters turn up in them by chance.
      const text = bytes.includes(0) ? "" : bytes.toString("utf8");
      for (const term of terms) if (term.test(file) || term.test(text)) hits.push(`${file}: ${term.source}`);
    }
    expect(hits).toEqual([]);
  });
});
