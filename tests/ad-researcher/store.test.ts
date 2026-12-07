// Ad Researcher · reading a batch's ads back. The batch that wouldn't open in production (Brightpage: 1,000 ads and
// their 6,608 labels) asked the database for everything in one request, which ran past the database's eight seconds.
// No database here: fake-db.ts stands in for one, limit included.
import { describe, expect, it } from "vitest";
import { ADS_PER_REQUEST, REQUESTS_AT_ONCE, countAds, loadRunAds, runCounts } from "@/lib/ad-researcher/store";
import { ROWS_IN_EIGHT_SECONDS, TIMED_OUT, batch, fakeDb } from "./fake-db";

const BRIGHTPAGE = "eb4ca1a8-1c4d-4df1-a177-13b4fa9866a0";
const brightpage = () => batch({ id: BRIGHTPAGE, name: "Brightpage", ads: 1000 });

describe("loading a batch's ads", () => {
  it("a batch as big as the one that wouldn't open is more than one request may read", async () => {
    const { ads, labels } = brightpage();
    expect([ads.length, labels.length]).toEqual([1000, 6608]);
    expect(ads.length + labels.length).toBeGreaterThan(ROWS_IN_EIGHT_SECONDS);
    // The request the page used to make: every ad with its labels, a thousand at a time.
    const { db } = fakeDb({ ads, labels }, { rowsPerRequest: ROWS_IN_EIGHT_SECONDS });
    const { data, error } = await db
      .from("ad_researcher_ads")
      .select("*, ad_researcher_labels(dimension, value, confidence)")
      .eq("run_id", BRIGHTPAGE)
      .order("position", { ascending: true })
      .range(0, 999);
    expect(data).toBeNull();
    expect(error?.message).toBe(TIMED_OUT);
  });

  it("loads it whole and in order, with no request reading anywhere near the limit", async () => {
    const { ads, labels } = brightpage();
    const { db, requests } = fakeDb({ ads, labels }, { rowsPerRequest: ROWS_IN_EIGHT_SECONDS });
    const loaded = await loadRunAds(db, BRIGHTPAGE);
    expect(loaded.map((ad) => ad.ad_key)).toEqual(ads.map((ad) => ad.ad_key));
    expect(loaded.filter((ad) => ad.status === "complete").every((ad) => ad.ad_researcher_labels?.length === 7)).toBe(true);
    expect(loaded.reduce((n, ad) => n + (ad.ad_researcher_labels?.length ?? 0), 0)).toBe(6608);
    // One row to find where the positions end, then a hundred ads a request.
    expect(requests).toHaveLength(1 + 1000 / ADS_PER_REQUEST);
    expect(requests.some((r) => r.refused)).toBe(false);
    // An ad and its seven labels are eight rows: a request reads a tenth of what would stop it.
    expect(Math.max(...requests.map((r) => r.read))).toBeLessThanOrEqual(ADS_PER_REQUEST * 8);
    expect(Math.max(...requests.map((r) => r.read))).toBeLessThan(ROWS_IN_EIGHT_SECONDS / 8);
  });

  it("reads a few slices side by side, never more than four", async () => {
    const { ads, labels } = brightpage();
    const { db, mostAtOnce } = fakeDb({ ads, labels });
    await loadRunAds(db, BRIGHTPAGE);
    expect(REQUESTS_AT_ONCE).toBe(4);
    expect(mostAtOnce()).toBe(REQUESTS_AT_ONCE);
  });

  it("only that batch's ads, whatever else the table holds", async () => {
    const other = batch({ id: "941ab6d5-bfeb-45a6-bf64-4b9a746174e5", name: "Maple Wellness Official", ads: 50 });
    const big = brightpage();
    const { db } = fakeDb({ ads: [...other.ads, ...big.ads], labels: [...big.labels, ...other.labels] });
    expect((await loadRunAds(db, other.run.id)).map((ad) => ad.id)).toEqual(other.ads.map((ad) => ad.id));
    expect(await loadRunAds(db, BRIGHTPAGE)).toHaveLength(1000);
  });

  it("gaps in the positions, and two ads on one position, lose nothing", async () => {
    // Ads met twice in a collection leave gaps; nothing in the table forbids two ads sharing a position.
    const positions = [0, 1, 1, 7, 99, 100, 101, 250, 250, 999, 1000, 4321];
    const { ads, labels } = batch({ id: BRIGHTPAGE, name: "Brightpage", ads: positions.length, positions });
    const { db, requests } = fakeDb({ ads: [...ads].reverse(), labels });
    const loaded = await loadRunAds(db, BRIGHTPAGE);
    expect(loaded.map((ad) => ad.position)).toEqual(positions);
    // The two that share a position come in the order of their ids, the same every time.
    expect(loaded.map((ad) => ad.ad_key)).toEqual(ads.map((ad) => ad.ad_key));
    // Empty stretches cost a request that reads nothing.
    expect(requests.filter((r) => r.table === "ad_researcher_ads" && r.read === 0).length).toBeGreaterThan(30);
  });

  it("a slice that holds more than a thousand ads is read to its end", async () => {
    // Can't come from a collection, where positions count up. It still mustn't be cut short.
    const positions = Array.from({ length: 2300 }, (_, n) => n % 50);
    const { ads, labels } = batch({ id: BRIGHTPAGE, name: "Brightpage", ads: positions.length, positions });
    const { db } = fakeDb({ ads, labels });
    const loaded = await loadRunAds(db, BRIGHTPAGE);
    expect(loaded).toHaveLength(2300);
    expect(new Set(loaded.map((ad) => ad.id)).size).toBe(2300);
    expect(loaded.every((ad, n) => n === 0 || loaded[n - 1].position <= ad.position)).toBe(true);
  });

  it("a batch with no ads is an empty list, for one request", async () => {
    const { db, requests } = fakeDb({ ads: batch({ id: "941ab6d5-bfeb-45a6-bf64-4b9a746174e5", name: "Other", ads: 5 }).ads });
    expect(await loadRunAds(db, BRIGHTPAGE)).toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it("a refused request is made once more; refused twice, the reason is given", async () => {
    const { ads, labels } = brightpage();
    // A busy moment: the fourth request is refused, and its second go is answered.
    const once = fakeDb({ ads, labels }, { refuse: [4] });
    expect(await loadRunAds(once.db, BRIGHTPAGE)).toHaveLength(1000);
    expect(once.requests.filter((r) => r.refused)).toHaveLength(1);
    expect(once.requests).toHaveLength(12);

    // Refused whenever it's asked: the page is told why, in the words production logged.
    const never = fakeDb({ ads, labels }, { rowsPerRequest: 50 });
    await expect(loadRunAds(never.db, BRIGHTPAGE)).rejects.toThrow("Couldn't load the run's ads: canceling statement due to statement timeout");
    // The first request, which finds where the positions end, is treated the same.
    const first = fakeDb({ ads, labels }, { refuse: [1] });
    expect(await loadRunAds(first.db, BRIGHTPAGE)).toHaveLength(1000);
    const firstTwice = fakeDb({ ads, labels }, { refuse: [1, 2] });
    await expect(loadRunAds(firstTwice.db, BRIGHTPAGE)).rejects.toThrow("Couldn't load the run's ads: canceling statement due to statement timeout");
    expect(firstTwice.requests).toHaveLength(2);
  });
});

describe("counting a batch's ads", () => {
  it("the ads in hand count the same as the database counts them", async () => {
    const { ads, labels } = brightpage();
    const { db } = fakeDb({ ads, labels });
    const counted = countAds(await loadRunAds(db, BRIGHTPAGE));
    expect(counted).toEqual({ total: 1000, pending: 0, processing: 0, complete: 944, failed: 56 });
    expect(counted).toEqual(await runCounts(db, BRIGHTPAGE));
    expect(countAds([{ status: "pending" }, { status: "processing" }, { status: "pending" }, { status: "complete" }])).toEqual({ total: 4, pending: 2, processing: 1, complete: 1, failed: 0 });
    expect(countAds([])).toEqual({ total: 0, pending: 0, processing: 0, complete: 0, failed: 0 });
  });

  it("a count the database refuses is an error, never a count of none", async () => {
    // "No ads" is what lets a failed batch be collected again, or a collection be called empty.
    const { ads, labels } = brightpage();
    const { db } = fakeDb({ ads, labels }, { rowsPerRequest: 500 });
    await expect(runCounts(db, BRIGHTPAGE)).rejects.toThrow("Couldn't count the run's ads: canceling statement due to statement timeout");
  });
});
