// Ad Researcher · opening a researched account. The page is run as the server runs it, against fake-db.ts: a database
// that stops a request past its limit, as the live one does. In production, opening Brightpage (1,000 ads, 6,608
// labels) ended on "This page couldn't load": the page asked for the whole batch in one request.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { LabAd } from "@/lib/ad-researcher/core";
import { apifyInput } from "@/lib/ad-researcher/data";
import { emptyCollection } from "@/lib/ad-researcher/pages";
import type { LabRun, RunCounts } from "@/lib/ad-researcher/store";
import { ROWS_IN_EIGHT_SECONDS, batch, fakeDb } from "./fake-db";

type Opened = {
  creators: { id: string; name: string; working: boolean; ended?: "quiet" | "failed" }[];
  selected: { run: LabRun; ads: LabAd[]; counts: RunCounts; briefs: unknown[] } | null;
  look: string;
};

const BRIGHTPAGE = "eb4ca1a8-1c4d-4df1-a177-13b4fa9866a0";
const MAPLE = "941ab6d5-bfeb-45a6-bf64-4b9a746174e5";
const database = vi.hoisted(() => ({ now: null as unknown }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
// A redirect leaves the page there and then, as Next's does: by throwing, with where it's going.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/local-db", () => ({ createClient: async () => database.now, builtInKind: () => null }));
// The page hands everything to the view; what it hands over is what's looked at here.
vi.mock("@/app/admin/ad-researcher/ad-researcher-view", () => ({ AdResearcherView: () => null }));

/** Two researched accounts, as production had them: Brightpage's 1,000 ads and Maple Wellness's 50. */
function researched() {
  const big = batch({ id: BRIGHTPAGE, name: "Brightpage · 2026-11-13", ads: 1000 });
  const small = batch({ id: MAPLE, name: "Maple Wellness Official · 2026-11-12", ads: 50 });
  return fakeDb(
    { runs: [{ ...small.run, created_at: "2026-11-12T01:22:40Z" }, big.run], ads: [...small.ads, ...big.ads], labels: [...small.labels, ...big.labels] },
    { rowsPerRequest: ROWS_IN_EIGHT_SECONDS },
  );
}
async function open(run?: string, more: { mode?: string; clean?: string } = {}): Promise<Opened> {
  const { default: AdResearcherPage } = await import("@/app/admin/ad-researcher/page");
  const page = (await AdResearcherPage({ searchParams: Promise.resolve({ ...(run ? { run } : {}), ...more }) })) as ReactElement<Opened>;
  return page.props;
}

describe("opening a researched account", () => {
  let db: ReturnType<typeof researched>;
  beforeEach(() => {
    db = researched();
    database.now = db.db;
  });

  it("an account with a thousand ads opens with every one of them", async () => {
    const { selected, creators } = await open(BRIGHTPAGE);
    expect(selected?.run.id).toBe(BRIGHTPAGE);
    expect(selected?.ads).toHaveLength(1000);
    expect(selected?.ads.map((ad) => ad.adKey)).toEqual(Array.from({ length: 1000 }, (_, n) => `ad-${n}`));
    // What the page shows of it: how many were analysed, and each analysed ad's seven labels.
    expect(selected?.counts).toEqual({ total: 1000, pending: 0, processing: 0, complete: 944, failed: 56 });
    const analysed = selected!.ads.filter((ad) => ad.status === "complete");
    expect(analysed).toHaveLength(944);
    expect(analysed.every((ad) => ad.labels && Object.keys(ad.labels).length === 7)).toBe(true);
    expect(selected!.ads.filter((ad) => ad.status === "failed").every((ad) => ad.labels === null && ad.error)).toBe(true);
    // Both accounts stay in the row above it.
    expect(creators.map((c) => c.name)).toEqual(["Brightpage", "Maple Wellness Official"]);

    // And the database was never asked for more than it will give.
    expect(db.requests.some((r) => r.refused)).toBe(false);
    expect(Math.max(...db.requests.map((r) => r.read))).toBeLessThan(ROWS_IN_EIGHT_SECONDS / 8);
    // The ads are gone through once: the counts come from them, not from a second pass over the table.
    expect(db.requests.filter((r) => r.table === "ad_researcher_ads").reduce((n, r) => n + r.read, 0)).toBe(1 + 1000 + 6608);
  });

  it("a small account opens as it always did", async () => {
    const { selected } = await open(MAPLE);
    expect(selected?.run.name).toBe("Maple Wellness Official · 2026-11-12");
    expect(selected?.ads).toHaveLength(50);
    expect(selected?.counts).toEqual({ total: 50, pending: 0, processing: 0, complete: 47, failed: 3 });
    expect(db.requests.some((r) => r.refused)).toBe(false);
  });

  it("with no account picked it goes to the newest one, at that account's own address, and reads no ads on the way", async () => {
    await expect(open()).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${BRIGHTPAGE}`);
    expect(db.requests.map((r) => r.table)).toEqual(["ad_researcher_runs"]);
  });

  it("an account that isn't there goes to the newest one too, not to an error", async () => {
    await expect(open("11111111-2222-4333-8444-555555555555")).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${BRIGHTPAGE}`);
    await expect(open("not-an-id")).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${BRIGHTPAGE}`);
  });

  it("keeps what else the address asked for: an open panel, the clean view", async () => {
    await expect(open(undefined, { mode: "collect", clean: "1" })).rejects.toThrow(
      `REDIRECT /admin/ad-researcher?run=${BRIGHTPAGE}&mode=collect&clean=1`,
    );
    // Anything it doesn't know is dropped rather than passed on.
    await expect(open(undefined, { mode: "nonsense" })).rejects.toThrow(new RegExp(`run=${BRIGHTPAGE}$`));
  });

  it("the newest account's own address opens it, and goes nowhere else", async () => {
    expect((await open(BRIGHTPAGE)).selected?.run.id).toBe(BRIGHTPAGE);
  });
});

describe("where the page opens when the newest account's collection came back empty", () => {
  const HARBOR = "0f0f2660-079e-431d-b57e-d5f4c6950477";
  /** A collection that failed, newer than the two researched accounts. */
  function withFailed(more: Record<string, unknown> = {}) {
    const big = batch({ id: BRIGHTPAGE, name: "Brightpage · 2026-11-13", ads: 1000 });
    const small = batch({ id: MAPLE, name: "Maple Wellness Official · 2026-11-12", ads: 50 });
    const failed = { ...batch({ id: HARBOR, name: "Harbor Fitness · 2026-11-17", ads: 0 }).run, status: "collection_error", created_at: "2026-11-17T11:52:30Z", error: "Apify's run succeeded, but the one row it returned wasn't an ad.", ...more };
    return fakeDb(
      { runs: [{ ...small.run, created_at: "2026-11-12T01:22:40Z" }, big.run, failed], ads: [...small.ads, ...big.ads], labels: [...small.labels, ...big.labels] },
      { rowsPerRequest: ROWS_IN_EIGHT_SECONDS },
    );
  }

  it("goes to the newest account that has something to read, not to the failed one", async () => {
    database.now = withFailed().db;
    await expect(open()).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${BRIGHTPAGE}`);
  });

  it("still opens the failed one when it's asked for, with every account in the row", async () => {
    database.now = withFailed().db;
    const { selected, creators } = await open(HARBOR);
    expect(selected?.run.id).toBe(HARBOR);
    expect(selected?.ads).toHaveLength(0);
    expect(creators.map((c) => c.name)).toEqual(["Harbor Fitness", "Brightpage", "Maple Wellness Official"]);
    // The row says which one it is, since the page doesn't open on it by itself.
    expect(creators.map((c) => c.ended)).toEqual(["failed", undefined, undefined]);
  });

  it("tells an account with nothing running from one whose collection failed", async () => {
    // The batch as production saved it on 17 November 2026: one row from Apify, and it wasn't an ad.
    const link = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=1234567890123";
    const input = apifyInput([link], 5000, 5000);
    const error = emptyCollection({ status: "SUCCEEDED", runId: "GlnOznG9O9gegk3bC", input, rows: 1, problems: ["Ads not found: ADS_NOT_FOUND"], said: "Scraped all urls" });
    database.now = withFailed({ error, apify_input: input, apify_run_id: "GlnOznG9O9gegk3bC" }).db;
    await expect(open()).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${BRIGHTPAGE}`);
    expect((await open(BRIGHTPAGE)).creators.map((c) => c.ended)).toEqual(["quiet", undefined, undefined]);
  });

  it("opens the newest all the same when every collection has failed", async () => {
    const only = { ...batch({ id: HARBOR, name: "Harbor Fitness · 2026-11-17", ads: 0 }).run, status: "collection_error", created_at: "2026-11-17T11:52:30Z" };
    const older = { ...batch({ id: MAPLE, name: "Maple Wellness Official · 2026-11-12", ads: 0 }).run, status: "collection_error", created_at: "2026-11-12T01:22:40Z" };
    database.now = fakeDb({ runs: [older, only], ads: [], labels: [] }, { rowsPerRequest: ROWS_IN_EIGHT_SECONDS }).db;
    await expect(open()).rejects.toThrow(`REDIRECT /admin/ad-researcher?run=${HARBOR}`);
  });
});

describe("before any account has been researched", () => {
  it("the page opens with nothing on it, and nothing made up in its place", async () => {
    const empty = fakeDb({ runs: [], ads: [], labels: [] }, { rowsPerRequest: ROWS_IN_EIGHT_SECONDS });
    database.now = empty.db;
    const { selected, creators } = await open();
    expect(selected).toBeNull();
    expect(creators).toEqual([]);
    expect(empty.requests.map((r) => r.table)).toEqual(["ad_researcher_runs"]);
    // An address naming an account still opens the empty page, not a loop of redirects.
    expect((await open("11111111-2222-4333-8444-555555555555")).selected).toBeNull();
  });
});
