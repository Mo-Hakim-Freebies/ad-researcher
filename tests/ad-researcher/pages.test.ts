// Ad Researcher · finding a brand's page by name: the lookup request, the rows
// each lookup Actor returns, the links a pick stands for, and what a
// collection costs. Recorded shapes only: no network, no real token.
import { describe, expect, it } from "vitest";
import { apifyInput } from "@/lib/ad-researcher/data";
import { labConfig } from "@/lib/ad-researcher/env";
import {
  AD_COUNTS,
  againRequest,
  batchDay,
  batchMoment,
  canCollectAgain,
  collectionCost,
  collectionReason,
  creatorOf,
  describeCollection,
  describeLink,
  dollars,
  emptyCollection,
  linkSource,
  logTime,
  nothingRunning,
  pageMatches,
  pagePictures,
  sameSource,
  sourceLabel,
  sourceUrl,
  spent,
  type Source,
} from "@/lib/ad-researcher/pages";
import { PAGE_SEARCH_ACTOR, PAGE_SEARCH_ACTORS, ProviderError, searchPages } from "@/lib/ad-researcher/providers";

const SECRET = "apify_api_SECRET-do-not-leak-123";

type Call = { url: string; init: RequestInit };
function recorder(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  return { calls, fetchImpl };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// The three lookup Actors' rows for the same page, as each documents them.
const DEFAULT_ROWS = [
  { pageId: "12345678901", name: "Acme", category: "Sporting goods shop", likes: 3456789, verification: "BLUE_VERIFIED", instagramUsername: "acme" },
  { pageId: "22222222222", name: "Acme Running", category: "Product/service", likes: 1200, verification: "NOT_VERIFIED", instagramUsername: null },
];
const IGVIEW_ROWS = [
  { result_type: "keyword", name: "acme shoes", keyword: "acme shoes", page_id: null },
  {
    result_type: "page",
    position: 1,
    name: "Peakform",
    page_id: "33333333333",
    category: "Sporting Goods Store",
    image_uri: "https://scontent.cdninstagram.com/v/t39/avatar.jpg",
    likes: 2400320,
    verification: "blue_verified",
    ig_username: "peakform",
    ig_followers: 6120480,
    page_alias: "Peakform",
    page_is_deleted: false,
  },
  { result_type: "page", name: "Gone", page_id: "99999999", page_is_deleted: true },
  { result_type: "location", name: "Acme, Ohio" },
];
const SCRAPEIFY_ROWS = [
  { adlibrary_url: "12345678901", brand_name: "Acme", category: "Sporting Goods Store", avatar_url: "https://scontent.cdninstagram.com/a.jpg", likes: "3,456,789", verification: "BLUE_VERIFIED", ig_username: "@acme" },
  { error: true, message: "Typeahead failed" },
];

describe("the pages a lookup returns", () => {
  it("reads the default Actor's rows", () => {
    expect(pageMatches(DEFAULT_ROWS)).toEqual([
      { id: "12345678901", name: "Acme", category: "Sporting goods shop", likes: 3456789, verified: true, instagram: "acme", imageUrl: null },
      { id: "22222222222", name: "Acme Running", category: "Product/service", likes: 1200, verified: false, instagram: null, imageUrl: null },
    ]);
  });

  it("reads the other Actors' rows too, and keeps only live pages", () => {
    expect(pageMatches(IGVIEW_ROWS)).toEqual([
      {
        id: "33333333333",
        name: "Peakform",
        category: "Sporting Goods Store",
        likes: 2400320,
        verified: true,
        instagram: "peakform",
        imageUrl: "https://scontent.cdninstagram.com/v/t39/avatar.jpg",
      },
    ]);
    expect(pageMatches(SCRAPEIFY_ROWS)).toEqual([
      { id: "12345678901", name: "Acme", category: "Sporting Goods Store", likes: 3456789, verified: true, instagram: "acme", imageUrl: "https://scontent.cdninstagram.com/a.jpg" },
    ]);
  });

  it("drops repeats, rows without a real page id or name, and anything that isn't a row", () => {
    const rows = [
      DEFAULT_ROWS[0],
      { ...DEFAULT_ROWS[0], name: "Acme again" },
      { pageId: "not-a-number", name: "Bad id" },
      { pageId: "123456789", name: "  " },
      { pageId: "123456789012", name: "No picture over http", image_uri: "http://insecure.example/a.jpg" },
      null,
      "text",
      [],
    ];
    expect(pageMatches(rows).map((p) => [p.id, p.name, p.imageUrl])).toEqual([
      ["12345678901", "Acme", null],
      ["123456789012", "No picture over http", null],
    ]);
    expect(pageMatches(Array.from({ length: 30 }, (_, i) => ({ pageId: String(1000000 + i), name: `Page ${i}` })))).toHaveLength(8);
    expect(pageMatches(null)).toEqual([]);
    expect(pageMatches({ pageId: "1" })).toEqual([]);
  });
});

describe("the lookup request", () => {
  it("runs the default Actor once, capped, with the name it was given", async () => {
    const r = recorder(() => json(DEFAULT_ROWS, 201));
    const rows = await searchPages("Acme", SECRET, { fetchImpl: r.fetchImpl });
    expect(rows).toEqual(DEFAULT_ROWS);
    expect(r.calls).toHaveLength(1);
    const url = new URL(r.calls[0].url);
    expect(url.origin + url.pathname).toBe(`https://api.apify.com/v2/acts/${PAGE_SEARCH_ACTOR}/run-sync-get-dataset-items`);
    expect(PAGE_SEARCH_ACTOR).toBe("thenetaji~meta-ad-library-api-scraper");
    expect(Object.fromEntries(url.searchParams)).toEqual({ timeout: "40", maxTotalChargeUsd: "0.25", clean: "true", limit: "30" });
    expect(new Headers(r.calls[0].init.headers).get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(r.calls[0].url).not.toContain(SECRET);
    expect(r.calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(r.calls[0].init.body))).toEqual({ scraperType: "searchPages", q: "Acme", maxItems: 10 });
  });

  it("gives each known Actor its own input, and refuses one it doesn't know", async () => {
    const inputs: Record<string, unknown> = {
      "igview-owner~facebook-page-search": { query: "Peakform" },
      "scrapeify~facebook-page-id-finder": { brand_name: "Peakform" },
    };
    for (const [actor, input] of Object.entries(inputs)) {
      const r = recorder(() => json([]));
      await searchPages("Peakform", SECRET, { actor, fetchImpl: r.fetchImpl });
      expect(r.calls[0].url).toContain(`/v2/acts/${actor}/run-sync-get-dataset-items`);
      expect(JSON.parse(String(r.calls[0].init.body))).toEqual(input);
    }
    expect(Object.keys(PAGE_SEARCH_ACTORS)).toHaveLength(3);
    const none = recorder(() => json([]));
    for (const actor of ["someone~other-actor", "constructor", "toString"]) {
      const err = await searchPages("Acme", SECRET, { actor, fetchImpl: none.fetchImpl }).catch((e: Error) => e);
      expect(String(err)).toMatch(/APIFY_PAGE_SEARCH_ACTOR isn't one this page can use/);
    }
    expect(none.calls).toHaveLength(0);
  });

  it("says what went wrong in plain words, never with the token, and never retries", async () => {
    const cases: [number, unknown, RegExp][] = [
      [401, { error: { type: "invalid-token", message: `Token ${SECRET} is not valid` } }, /Apify refused APIFY_TOKEN \(HTTP 401\)/],
      [403, { error: { type: "insufficient-permissions" } }, /Apify refused APIFY_TOKEN \(HTTP 403\)/],
      [402, { error: { type: "not-enough-usage-to-run-paid-actor" } }, /no credit left/],
      [404, { error: { type: "record-not-found" } }, /couldn't find the page search Actor/],
      [408, { error: { type: "run-timeout-exceeded" } }, /took too long/],
      [400, { error: { type: "run-timed-out" } }, /took too long/],
      [429, { error: { type: "rate-limit-exceeded" } }, /rate-limiting/],
      [400, { error: { type: "run-failed", message: `Run failed for ${SECRET}` } }, /failed on Apify \(HTTP 400, run-failed\)/],
      [500, "<html>oops</html>", /failed on Apify \(HTTP 500\)/],
      [400, { error: { type: `Injected ${SECRET} <script>` } }, /failed on Apify \(HTTP 400\)\./],
    ];
    for (const [status, body, expected] of cases) {
      const r = recorder(() => (typeof body === "string" ? new Response(body, { status }) : json(body, status)));
      const err = await searchPages("Acme", SECRET, { fetchImpl: r.fetchImpl }).catch((e: Error) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(String(err)).toMatch(expected);
      expect(String(err)).not.toContain(SECRET);
      expect(r.calls).toHaveLength(1);
    }
  });

  it("needs the token, a real answer, and an answer in time", async () => {
    const none = recorder(() => json([]));
    await expect(searchPages("Acme", null, { fetchImpl: none.fetchImpl })).rejects.toThrow(/APIFY_TOKEN is missing/);
    expect(none.calls).toHaveLength(0);
    const odd = recorder(() => json({ data: "not a list" }));
    await expect(searchPages("Acme", SECRET, { fetchImpl: odd.fetchImpl })).rejects.toThrow(/something unexpected/);
    const hang = recorder(
      ({ init }) => new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    await expect(searchPages("Acme", SECRET, { timeoutMs: 40, fetchImpl: hang.fetchImpl })).rejects.toThrow(/didn't answer in time.*paste the page's Facebook link/);
    expect(hang.calls).toHaveLength(1);
  });

  it("reads which Actor to use from APIFY_PAGE_SEARCH_ACTOR, in either spelling", () => {
    expect(labConfig({}).pageSearchActor).toBeNull();
    expect(labConfig({ APIFY_PAGE_SEARCH_ACTOR: " igview-owner/facebook-page-search " }).pageSearchActor).toBe("igview-owner~facebook-page-search");
    expect(labConfig({ APIFY_PAGE_SEARCH_ACTOR: "scrapeify~facebook-page-id-finder" }).pageSearchActor).toBe("scrapeify~facebook-page-id-finder");
  });
});

describe("a page's picture", () => {
  it("is the lookup's own when it gave one, then Facebook's public picture for the page", () => {
    const own = "https://graph.facebook.com/12345678901/picture?type=square&width=160";
    expect(pagePictures({ id: "12345678901", imageUrl: null })).toEqual([own]);
    expect(pagePictures({ id: "12345678901", imageUrl: "https://scontent.cdninstagram.com/p.jpg" })).toEqual(["https://scontent.cdninstagram.com/p.jpg", own]);
    // Only a real page id is ever put in an address.
    expect(pagePictures({ id: "../me", imageUrl: null })).toEqual([]);
    expect(pagePictures({ id: "12", imageUrl: null })).toEqual([]);
  });
});

describe("the creator behind a batch", () => {
  const byPage = (id: string) => `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=${id}`;

  it("is the batch's name without its date, and the page it was collected from", () => {
    expect(creatorOf({ name: "Maple Wellness Official · 2026-11-12", apify_input: { urls: [{ url: byPage("44444444444") }], count: 50 } })).toEqual({
      name: "Maple Wellness Official",
      pageId: "44444444444",
    });
    // Several pages in one batch: the name keeps them all, the picture is the first page's.
    expect(creatorOf({ name: "Acme, Stridewell · 2026-11-12", apify_input: { urls: [{ url: byPage("12345678901") }, { url: byPage("55555555555") }] } })).toEqual({
      name: "Acme, Stridewell",
      pageId: "12345678901",
    });
  });

  it("has no page when the batch was collected by keyword or link, uploaded, or has nothing saved", () => {
    const keyword = { urls: [{ url: "https://www.facebook.com/ads/library/?active_status=active&q=glow&search_type=keyword_unordered" }] };
    expect(creatorOf({ name: "Ads mentioning “glow” · 2026-11-12", apify_input: keyword })).toEqual({ name: "Ads mentioning “glow”", pageId: null });
    expect(creatorOf({ name: "facebook.com/FlowdeskApp · 2026-11-12", apify_input: { urls: [{ url: "https://www.facebook.com/FlowdeskApp" }] } }).pageId).toBeNull();
    expect(creatorOf({ name: "Uploads · 2026-11-12", apify_input: null })).toEqual({ name: "Uploads", pageId: null });
    expect(creatorOf({ name: "Apify run abc12 · 2026-11-12", apify_input: { count: 10000 } })).toEqual({ name: "Apify run abc12", pageId: null });
    expect(creatorOf({ name: "Lumen Skin" })).toEqual({ name: "Lumen Skin", pageId: null });
  });

  it("only takes a real page id, and only a date at the very end", () => {
    for (const bad of [byPage("../x"), byPage("12"), "not a link", byPage("")])
      expect(creatorOf({ name: "X · 2026-11-12", apify_input: { urls: [{ url: bad }] } }).pageId).toBeNull();
    expect(creatorOf({ name: "X", apify_input: { urls: ["oops", 7, null, { url: 9 }] } }).pageId).toBeNull();
    // An older batch saved its links as plain strings.
    expect(creatorOf({ name: "X", apify_input: { urls: [byPage("12345678901")] } }).pageId).toBe("12345678901");
    expect(creatorOf({ name: "2026-11-12 · Launch · 2026-11-12" }).name).toBe("2026-11-12 · Launch");
    expect(creatorOf({ name: " · 2026-11-12" }).name).toBe("Untitled");
  });

  it("writes the day a batch was made the same way everywhere", () => {
    expect(batchDay("2026-11-12T23:59:59.000Z")).toBe("12 Nov 2026");
    expect(batchDay("2026-11-12T00:00:00+14:00")).toBe("11 Nov 2026"); // UTC, whatever the offset
    expect(batchDay("nonsense")).toBe("");
  });
});

describe("what a pick collects", () => {
  const page: Source = { kind: "page", id: "12345678901", name: "Acme" };
  const keyword: Source = { kind: "keyword", text: "collagen & biotin" };

  it("a page or a phrase becomes an Ad Library link for active ads everywhere", () => {
    const p = new URL(sourceUrl(page));
    expect(p.origin + p.pathname).toBe("https://www.facebook.com/ads/library/");
    expect(Object.fromEntries(p.searchParams)).toEqual({
      active_status: "active",
      ad_type: "all",
      country: "ALL",
      media_type: "all",
      search_type: "page",
      view_all_page_id: "12345678901",
    });
    const k = new URL(sourceUrl(keyword));
    expect(k.searchParams.get("q")).toBe("collagen & biotin");
    expect(k.searchParams.get("search_type")).toBe("keyword_unordered");
    // Both are links the collection accepts.
    expect(apifyInput([sourceUrl(page), sourceUrl(keyword)], 100, 50)).toEqual({
      urls: [{ url: sourceUrl(page) }, { url: sourceUrl(keyword) }],
      count: 100,
      limitPerSource: 50,
      scrapeAdDetails: false,
    });
  });

  it("names each pick the way a person would", () => {
    expect(sourceLabel(page)).toBe("Acme");
    expect(sourceLabel(keyword)).toBe("Ads mentioning “collagen & biotin”");
    expect(sourceLabel({ kind: "link", url: "https://www.facebook.com/FlowdeskApp/" })).toBe("facebook.com/FlowdeskApp");
    expect(sourceLabel({ kind: "link", url: "https://www.facebook.com/ads/library/?q=linkedin&search_type=keyword_unordered" })).toBe("Ads mentioning “linkedin”");
    expect(sourceLabel({ kind: "link", url: "https://www.facebook.com/ads/library/?view_all_page_id=123456" })).toBe("Page 123456");
    expect(sourceLabel({ kind: "link", url: "https://www.facebook.com/ads/library/?active_status=all" })).toBe("Ad Library link");
  });

  it("recognises a pasted Facebook link, and nothing else", () => {
    expect(linkSource("https://www.facebook.com/FlowdeskApp")).toEqual({ kind: "link", url: "https://www.facebook.com/FlowdeskApp" });
    expect(linkSource("  facebook.com/peakform  ")).toEqual({ kind: "link", url: "https://www.facebook.com/peakform" });
    expect(linkSource("http://m.facebook.com/ads/library/?q=x")).toEqual({ kind: "link", url: "https://www.facebook.com/ads/library/?q=x" });
    for (const not of ["acme", "facebook", "https://www.facebook.com/", "https://facebook.com.evil.example/acme", "https://evil.example/facebook.com/acme", "https://user:pw@www.facebook.com/acme", "javascript:alert(1)"])
      expect(linkSource(not)).toBeNull();
    // A pasted link passes the collection's own check.
    expect(() => apifyInput([sourceUrl(linkSource("facebook.com/peakform")!)], 50)).not.toThrow();
  });

  it("knows when two picks are the same thing", () => {
    expect(sameSource(page, { kind: "page", id: "12345678901", name: "ACME (renamed)" })).toBe(true);
    expect(sameSource(page, { kind: "page", id: "2", name: "Acme" })).toBe(false);
    expect(sameSource(keyword, { kind: "link", url: sourceUrl(keyword) })).toBe(true);
  });

  it("caps each link's share of a collection", () => {
    expect(() => apifyInput(["https://www.facebook.com/a"], 50, 0)).toThrow(/Ads per page/);
    expect(() => apifyInput(["https://www.facebook.com/a"], 50, 51)).toThrow(/Ads per page/);
    expect(apifyInput(["https://www.facebook.com/a"], 50)).toEqual({ urls: [{ url: "https://www.facebook.com/a" }], count: 50, scrapeAdDetails: false });
  });
});

describe("what a collection costs", () => {
  it("estimates at Apify's price and stops at twice that, within 25 cents and $20", () => {
    expect(collectionCost(50, 1)).toEqual({ ads: 50, estimate: 0.0375, cap: 0.25 });
    expect(collectionCost(500, 1)).toEqual({ ads: 500, estimate: 0.375, cap: 0.75 });
    expect(collectionCost(1000, 2)).toEqual({ ads: 2000, estimate: 1.5, cap: 3 });
    expect(collectionCost(5000, 1).cap).toBe(7.5);
    // A batch never holds more than 10,000 ads, whatever was picked.
    expect(collectionCost(5000, 10)).toEqual({ ads: 10000, estimate: 7.5, cap: 15 });
    for (const n of AD_COUNTS)
      for (const sources of [1, 3, 10]) {
        const { estimate, cap } = collectionCost(n, sources);
        expect(cap).toBeGreaterThanOrEqual(Math.max(0.25, estimate));
        expect(cap).toBeLessThanOrEqual(20);
        expect(Math.round(cap * 100)).toBeCloseTo(cap * 100, 6);
      }
  });

  it("writes dollars the way people do", () => {
    expect([dollars(0.0375), dollars(0.25), dollars(1.5), dollars(15), dollars(12.5)]).toEqual(["$0.04", "$0.25", "$1.50", "$15", "$12.50"]);
  });

  it("says what a batch has cost so far, without a row of zeros", () => {
    expect([spent(0), spent(Number.NaN), spent(-1)]).toEqual(["$0", "$0", "$0"]);
    // Jev on a small batch is fractions of a cent.
    expect([spent(0.0029), spent(0.0049)]).toEqual(["under 1¢", "under 1¢"]);
    expect([spent(0.005), spent(0.4229), spent(3), spent(12.004)]).toEqual(["$0.01", "$0.42", "$3.00", "$12"]);
  });
});

describe("when a collection comes back empty", () => {
  const BRIGHTPAGE = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=9876543210987";

  it("says in words what each kind of link asks the Ad Library for", () => {
    // What picking a page by name builds.
    expect(describeLink(sourceUrl({ kind: "page", id: "9876543210987", name: "Brightpage" }))).toBe(
      "page 9876543210987: active ads only, every country, all ad types, no date filter",
    );
    expect(describeLink(sourceUrl({ kind: "keyword", text: "deep stash" }))).toBe(
      "ads mentioning “deep stash”: active ads only, every country, all ad types, no date filter",
    );
    // A link pasted from someone's own browser carries their country and filters: the usual reason for nothing.
    expect(
      describeLink(
        "https://www.facebook.com/ads/library/?active_status=inactive&ad_type=political_and_issue_ads&country=lb&media_type=video&start_date[min]=2026-10-01&start_date[max]=2026-11-01&view_all_page_id=1",
      ),
    ).toBe("page 1: inactive ads only, LB only, ad type political and issue ads, video only, started from 2026-10-01 to 2026-11-01");
    expect(describeLink("https://www.facebook.com/ads/library/?active_status=all&q=x")).toBe(
      "ads mentioning “x”: active and inactive ads, no country set, all ad types, no date filter",
    );
    expect(describeLink("https://www.facebook.com/ads/library/?view_all_page_id=1")).toBe(
      "page 1: no active-status filter, no country set, all ad types, no date filter",
    );
    expect(describeLink("https://www.facebook.com/brightpage")).toBe("a page's own address: every ad Meta lists for it");
    expect(describeLink("not a link")).toBe("a link that isn't a web address");
  });

  it("shows the input a collection used: the size, each link, and what the link means", () => {
    expect(describeCollection(apifyInput([BRIGHTPAGE], 50, 50))).toBe(
      `It asked for up to 50 ads from ${BRIGHTPAGE} (page 9876543210987: active ads only, every country, all ad types, no date filter).`,
    );
    const two = describeCollection(apifyInput([BRIGHTPAGE, "https://www.facebook.com/brightpage"], 5000, 2500));
    expect(two).toBe(
      `It asked for up to 2,500 ads from each link from ${BRIGHTPAGE} (page 9876543210987: active ads only, every country, all ad types, no date filter); https://www.facebook.com/brightpage (a page's own address: every ad Meta lists for it).`,
    );
    // Every link is followed by a space, so it can be opened or copied whole.
    expect(two.match(/https:\/\/\S+/g)).toEqual([BRIGHTPAGE, "https://www.facebook.com/brightpage"]);
    expect(describeCollection({ urls: [{ url: BRIGHTPAGE }], count: 80 })).toContain("It asked for up to 80 ads from https://");
    // A run loaded by its ID: its input was never ours.
    expect(describeCollection({ count: 1000 })).toBe("");
    expect(describeCollection(null)).toBe("");
  });

  it("a run that succeeded with nothing shows the input, what Apify said, and how to tell a block from an empty page", () => {
    const message = emptyCollection({
      status: "SUCCEEDED",
      runId: "aBcD1234runId",
      input: apifyInput([BRIGHTPAGE], 50, 50),
      rows: 0,
      problems: [],
      said: "Scraped all urls",
    });
    expect(message).toBe(
      "Apify's run succeeded but returned no ads. Apify's note on the run: “Scraped all urls”. " +
        `It asked for up to 50 ads from ${BRIGHTPAGE} (page 9876543210987: active ads only, every country, all ad types, no date filter).` +
        " Open that link in a browser. If Meta shows ads there, the collector was blocked or is having an outage: collect again in an hour. If Meta shows none, pick another page or change the country and filters." +
        " The run is aBcD1234runId in Apify Console → Runs.",
    );
  });

  it("names what the Actor wrote in place of ads, and a run that didn't succeed", () => {
    const base = { runId: "run1", input: apifyInput([BRIGHTPAGE, BRIGHTPAGE + "&x=1"], 100, 50), said: null };
    const errorRows = emptyCollection({ ...base, status: "SUCCEEDED", rows: 2, problems: ["ADS_NOT_FOUND: No ads found for the url", "PAGE_NOT_SUPPORTED"] });
    expect(errorRows).toMatch(/^Apify's run succeeded, but none of the 2 rows it returned were ads\. Apify reported: ADS_NOT_FOUND: No ads found for the url; PAGE_NOT_SUPPORTED\. It asked for up to 50 ads from each link from /);
    expect(errorRows).toContain(" Open the links in a browser. ");
    expect(emptyCollection({ ...base, status: "SUCCEEDED", rows: 1, problems: ["ADS_NOT_FOUND"] })).toMatch(/^Apify's run succeeded, but the one row it returned wasn't an ad\./);
    expect(emptyCollection({ ...base, status: "TIMED-OUT", rows: 0, problems: [] })).toMatch(/^Apify's run ended TIMED-OUT before it returned any ads\. It asked for /);
    // Loaded by its ID: nothing of ours to show, so it points at Apify.
    expect(emptyCollection({ status: "SUCCEEDED", runId: "run9", input: { count: 1000 }, rows: 0, problems: [], said: null })).toBe(
      "Apify's run succeeded but returned no ads. Check the run's input and log in Apify Console. The run is run9 in Apify Console → Runs.",
    );
  });
});

describe("a collection that found nothing because nothing is running", () => {
  // Harbor Fitness's page on 17 November 2026: about 7,300 ads in Meta's library, every one of them stopped.
  const HARBOR = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=1234567890123";
  const input = apifyInput([HARBOR], 5000, 5000);
  const saved = emptyCollection({ status: "SUCCEEDED", runId: "GlnOznG9O9gegk3bC", input, rows: 1, problems: ["Ads not found: ADS_NOT_FOUND"], said: "Scraped all urls" });
  const batch = { status: "collection_error", error: saved, apify_status: "SUCCEEDED", apify_run_id: "GlnOznG9O9gegk3bC", apify_input: input };

  it("is the explanation the batch was saved with, word for word", () => {
    expect(saved).toBe(
      "Apify's run succeeded, but the one row it returned wasn't an ad. Apify reported: Ads not found: ADS_NOT_FOUND. " +
        `It asked for up to 5,000 ads from ${HARBOR} (page 1234567890123: active ads only, every country, all ad types, no date filter).` +
        " Open that link in a browser. If Meta shows ads there, the collector was blocked or is having an outage: collect again in an hour. If Meta shows none, pick another page or change the country and filters." +
        " The run is GlnOznG9O9gegk3bC in Apify Console → Runs.",
    );
  });

  it("reads as an answer: the page, the link that was used, and the same search with stopped ads too", () => {
    const quiet = nothingRunning(batch);
    expect(quiet).toEqual({
      sources: [{ whose: "Page 1234567890123", page: true, running: HARBOR, everything: HARBOR.replace("active_status=active", "active_status=all") }],
      runId: "GlnOznG9O9gegk3bC",
    });
    // The second link differs from the first in that one filter only.
    const [running, everything] = [new URL(quiet!.sources[0].running), new URL(quiet!.sources[0].everything)];
    expect(everything.searchParams.get("active_status")).toBe("all");
    running.searchParams.delete("active_status");
    everything.searchParams.delete("active_status");
    expect(everything.toString()).toBe(running.toString());
  });

  it("covers several pages, and words that were searched for", () => {
    const words = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&q=launch-lost&search_type=keyword_unordered";
    const two = apifyInput([HARBOR, words], 100, 50);
    const error = emptyCollection({ status: "SUCCEEDED", runId: "run2", input: two, rows: 2, problems: ["ADS_NOT_FOUND: No ads found for the url"], said: null });
    const quiet = nothingRunning({ ...batch, error, apify_input: two });
    expect(quiet?.sources.map((s) => s.whose)).toEqual(["Page 1234567890123", "Ads mentioning “launch-lost”"]);
    expect(quiet?.sources.map((s) => s.page)).toEqual([true, false]);
    // The two reports the Actor makes of it both count.
    for (const problems of [["ADS_NOT_FOUND"], ["Ads not found: ADS_NOT_FOUND"], ["ADS_NOT_FOUND: No ads found for the url"], ["ADS_NOT_FOUND", "Ads not found: ADS_NOT_FOUND"]])
      expect(nothingRunning({ ...batch, error: emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: problems.length, problems, said: null }) })).not.toBeNull();
  });

  it("is still an error when anything else went wrong", () => {
    const errors = [
      // The Actor reported something other than "no ads".
      emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: 2, problems: ["ADS_NOT_FOUND", "PAGE_NOT_SUPPORTED"], said: null }),
      emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: 1, problems: ["Page not supported"], said: null }),
      // It returned nothing at all, which a blocked collector does too.
      emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: 0, problems: [], said: "Scraped all urls" }),
      // The run didn't succeed.
      emptyCollection({ status: "TIMED-OUT", runId: "r", input, rows: 0, problems: [], said: null }),
      "Apify finished (SUCCEEDED) with no ads. Check the URLs, country and filters, or attach the run ID if it has data.",
      "Add APIFY_TOKEN to your .env file, then restart (Ctrl+C, then npm start).",
      null,
    ];
    for (const error of errors) expect(nothingRunning({ ...batch, error }), String(error).slice(0, 60)).toBeNull();
    // A run that ended some other way, or a batch that isn't a failed collection at all.
    expect(nothingRunning({ ...batch, apify_status: "TIMED-OUT" })).toBeNull();
    expect(nothingRunning({ ...batch, status: "complete" })).toBeNull();
    // It asked for stopped ads too and still found nothing: that isn't "nothing is running".
    const all = apifyInput([HARBOR.replace("active_status=active", "active_status=all")], 5000, 5000);
    expect(nothingRunning({ ...batch, apify_input: all })).toBeNull();
    // Loaded by its run ID: no links of ours to say what was asked.
    expect(nothingRunning({ ...batch, apify_input: { count: 1000 } })).toBeNull();
    // The explanation keeps three reports. With three in it there may have been a fourth, and that one could be anything.
    const three = ["ADS_NOT_FOUND", "Ads not found: ADS_NOT_FOUND", "ADS_NOT_FOUND: No ads found for the url"];
    expect(nothingRunning({ ...batch, error: emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: 4, problems: [...three, "PAGE_NOT_SUPPORTED"], said: null }) })).toBeNull();
    expect(nothingRunning({ ...batch, error: emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: 3, problems: three, said: null }) })).toBeNull();
  });

  it("is only said of a link that asked for every running ad, in every country", () => {
    const asked = (link: string) => nothingRunning({ ...batch, apify_input: apifyInput([link], 5000, 5000) });
    // Narrowed to a country, an ad type, a kind of media, a platform or dates: "none" then only means none like that.
    const narrowed = [
      HARBOR.replace("country=ALL", "country=DE"),
      HARBOR.replace("&country=ALL", ""),
      HARBOR.replace("ad_type=all", "ad_type=political_and_issue_ads"),
      HARBOR.replace("media_type=all", "media_type=video"),
      `${HARBOR}&publisher_platforms[0]=instagram`,
      `${HARBOR}&start_date[min]=2026-11-01`,
      `${HARBOR}&is_targeted_country=true`,
      // One ad of the page's, by its library ID.
      `${HARBOR}&id=1234567890`,
      // Words looked for inside one page's ads.
      `${HARBOR}&q=launch`,
      // No page and no words: not a search for anyone's ads.
      "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all",
      // A page's own address doesn't say which of its ads were asked for.
      "https://www.facebook.com/harborfitness",
    ];
    for (const link of narrowed) expect(asked(link), link).toBeNull();
    // What a link copied from the Ad Library carries besides: how it's ordered, and where it was opened from.
    const copied = `${HARBOR}&is_targeted_country=false&sort_data[direction]=desc&sort_data[mode]=total_impressions&source=page-transparency-widget`;
    expect(asked(copied)?.sources).toEqual([{ whose: "Page 1234567890123", page: true, running: copied, everything: expect.stringContaining("active_status=all") }]);
    // The links Ad Researcher builds itself always ask for everything running.
    for (const source of [{ kind: "page", id: "1234567890123", name: "Harbor Fitness" }, { kind: "keyword", text: "train like you mean it" }] as const)
      expect(asked(sourceUrl(source)), source.kind).not.toBeNull();
  });

  it("can still be collected again, for when the ads are back on", () => {
    expect(canCollectAgain({ ...batch, source: "apify" })).toBe(true);
    expect(collectionReason(batch)).toBe(saved);
  });
});

describe("a batch whose collection failed", () => {
  const BRIGHTPAGE = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=9876543210987";
  const input = apifyInput([BRIGHTPAGE], 50, 50);
  const OLD_LINE = "Apify finished (SUCCEEDED) with no ads. Check the URLs, country and filters, or the run's log in Apify Console.";
  const failed = { status: "collection_error", source: "apify", apify_status: "SUCCEEDED", apify_run_id: "aBcD1234runId", apify_input: input as unknown };

  it("one saved with the old one-line reason shows the full explanation, from what the batch kept", () => {
    const shown = collectionReason({ ...failed, error: OLD_LINE });
    expect(shown).toBe(
      "Apify's run succeeded but returned no ads. " +
        `It asked for up to 50 ads from ${BRIGHTPAGE} (page 9876543210987: active ads only, every country, all ad types, no date filter).` +
        " Open that link in a browser. If Meta shows ads there, the collector was blocked or is having an outage: collect again in an hour. If Meta shows none, pick another page or change the country and filters." +
        " The run is aBcD1234runId in Apify Console → Runs.",
    );
    expect(shown).not.toContain("Check the URLs, country and filters");
    // How the run ended comes from the batch, or from the old line when the batch didn't keep it.
    expect(collectionReason({ ...failed, apify_status: null, error: OLD_LINE.replace("SUCCEEDED", "TIMED-OUT") })).toMatch(/^Apify's run ended TIMED-OUT before it returned any ads\./);
    // Loaded by its ID: no links of ours to show.
    expect(collectionReason({ ...failed, apify_input: { count: 1000 }, error: OLD_LINE })).toBe(
      "Apify's run succeeded but returned no ads. Check the run's input and log in Apify Console. The run is aBcD1234runId in Apify Console → Runs.",
    );
  });

  it("any other reason is shown as it was saved, and no reason is none", () => {
    const today = emptyCollection({ status: "SUCCEEDED", runId: "run1", input, rows: 0, problems: [], said: "Scraped all urls" });
    for (const error of [today, "Apify refused APIFY_TOKEN (HTTP 401): the key is wrong, or Apify has reset it.", "Stopped. Apify may still be collecting.", "It said: Apify finished (SUCCEEDED) with no ads."])
      expect(collectionReason({ ...failed, error })).toBe(error);
    expect(collectionReason({ ...failed, error: null })).toBeNull();
  });

  it("is collected again with the request it made: the same links, the same size", () => {
    expect(againRequest(input)).toEqual({ urls: [BRIGHTPAGE], perSource: 50 });
    const two = apifyInput([BRIGHTPAGE, "https://www.facebook.com/brightpage"], 5000, 2500);
    expect(againRequest(two)).toEqual({ urls: [BRIGHTPAGE, "https://www.facebook.com/brightpage"], perSource: 2500 });
    // What it gives back makes the same request again.
    for (const saved of [input, two]) {
      const again = againRequest(saved)!;
      const { ads } = collectionCost(again.perSource, again.urls.length);
      expect(apifyInput(again.urls, ads, again.perSource)).toEqual(saved);
    }
    // Saved without a size per link: the nearest size on offer that doesn't ask for more.
    expect(againRequest({ urls: [{ url: BRIGHTPAGE }], count: 80 })).toEqual({ urls: [BRIGHTPAGE], perSource: 50 });
    expect(againRequest({ urls: [{ url: BRIGHTPAGE }, { url: BRIGHTPAGE + "&x=1" }], count: 1000 })?.perSource).toBe(500);
    expect(againRequest({ urls: [{ url: BRIGHTPAGE }], count: 7 })?.perSource).toBe(50);
    // Loaded by its ID, or nothing saved: there is nothing to ask for again.
    for (const none of [{ count: 1000 }, null, undefined, { urls: [] }, { urls: Array.from({ length: 11 }, () => ({ url: BRIGHTPAGE })) }]) expect(againRequest(none)).toBeNull();
  });

  it("can be collected again when the attempt left nothing in Apify to load", () => {
    const empty = emptyCollection({ status: "SUCCEEDED", runId: "run1", input, rows: 0, problems: [], said: null });
    const errorRows = emptyCollection({ status: "SUCCEEDED", runId: "run1", input, rows: 1, problems: ["ADS_NOT_FOUND"], said: null });
    const timedOut = emptyCollection({ status: "TIMED-OUT", runId: "run1", input, rows: 0, problems: [], said: null });
    // It finished, and its results were read to the end with no ads in them.
    for (const error of [OLD_LINE, empty, errorRows, timedOut, "Apify returned no dataset."]) expect(canCollectAgain({ ...failed, error })).toBe(true);
    // It never started: a missing or refused key, no credit, a missing Actor.
    for (const error of [
      "Add APIFY_TOKEN to your .env file, then restart (Ctrl+C, then npm start).",
      "Apify refused APIFY_TOKEN (HTTP 401): the key is wrong, or Apify has reset it. Copy the current token from Apify Console → Settings → API & Integrations into your .env file, then restart (Ctrl+C, then npm start).",
      "Your Apify account has no credit left for this collection (HTTP 402). Top it up in Apify Console → Billing, then collect again.",
      null,
    ])
      expect(canCollectAgain({ ...failed, apify_run_id: null, error })).toBe(true);
  });

  it("is not offered when a run may still be in Apify: that one is loaded by its ID, not paid for twice", () => {
    // The launch's answer was lost: a run may be out there.
    for (const error of [
      "The collection may have started. Apify may have started it without the reply reaching us. Check Apify Console → Runs: if it's there, load it by its run ID, under “Already have a collection in Apify?”, instead of collecting again.",
      "Apify connection failed. Apify may have started it without the reply reaching us. Check Apify Console → Runs.",
      // Stopped while it was being launched: the same doubt.
      "Stopped. Apify may still be collecting: load it later by its run ID, under “Already have a collection in Apify?”, to read the results without paying again.",
    ])
      expect(canCollectAgain({ ...failed, apify_run_id: null, error })).toBe(false);
    // The run exists and wasn't read to its end: stopped, still going, or the key failed while reading it.
    for (const error of [
      "Stopped. Apify may still be collecting: load it later by its run ID, under “Already have a collection in Apify?”, to read the results without paying again.",
      "Collection still running. Resume with the existing run ID.",
      "Apify refused APIFY_TOKEN (HTTP 401): the key is wrong, or Apify has reset it. The run itself is safe in Apify: once that's sorted, load run run1 under “Already have a collection in Apify?” instead of collecting again.",
      "Apify couldn't find the run's results (HTTP 404). Apify keeps a run's dataset for a limited time, so they may have expired.",
      null,
    ])
      expect(canCollectAgain({ ...failed, error })).toBe(false);
    // Not a failed collection at all, or one with no links of ours.
    const empty = emptyCollection({ status: "SUCCEEDED", runId: "run1", input, rows: 0, problems: [], said: null });
    expect(canCollectAgain({ ...failed, status: "ready", error: null })).toBe(false);
    expect(canCollectAgain({ ...failed, status: "collecting", error: empty })).toBe(false);
    expect(canCollectAgain({ ...failed, source: "import", error: empty })).toBe(false);
    expect(canCollectAgain({ ...failed, apify_input: { count: 1000 }, error: empty })).toBe(false);
  });
});

describe("when a batch was made, in the reader's own time", () => {
  // 11:26:34 UTC on 13 Nov 2026: 13:26 in Beirut, 06:26 in New York.
  const MOMENT = "2026-11-13T11:26:34.512+00:00";

  it("says the day and the time where it's being read", () => {
    expect(batchMoment(MOMENT, "UTC")).toBe("13 Nov 2026 at 11:26");
    expect(batchMoment(MOMENT, "Asia/Beirut")).toBe("13 Nov 2026 at 13:26");
    expect(batchMoment(MOMENT, "America/New_York")).toBe("13 Nov 2026 at 06:26");
    // Late in the UTC day it's already tomorrow further east, and the day says so.
    expect(batchMoment("2026-11-13T23:30:00Z", "Asia/Beirut")).toBe("14 Nov 2026 at 01:30");
    expect(batchMoment("2026-11-13T00:05:00Z", "UTC")).toBe("13 Nov 2026 at 00:05");
    expect(batchMoment("not a date", "UTC")).toBe("");
    // The day alone stays in UTC, for the row of creators, which the server draws.
    expect(batchDay(MOMENT)).toBe("13 Nov 2026");
  });

  it("the activity log's times are local too, with the day in front when it isn't today", () => {
    const sameDay = new Date("2026-11-13T15:00:00Z");
    expect(logTime(MOMENT, "UTC", sameDay)).toBe("11:26:34");
    expect(logTime(MOMENT, "Asia/Beirut", sameDay)).toBe("13:26:34");
    expect(logTime(MOMENT, "America/New_York", sameDay)).toBe("06:26:34");
    // Read the day after, or from where it's already the next day.
    expect(logTime(MOMENT, "Asia/Beirut", new Date("2026-11-14T08:00:00Z"))).toBe("13 Nov 13:26:34");
    expect(logTime("2026-11-13T23:30:00Z", "Asia/Beirut", new Date("2026-11-13T22:30:00Z"))).toBe("01:30:00");
    expect(logTime("2026-11-13T23:30:00Z", "UTC", new Date("2026-11-14T00:30:00Z"))).toBe("13 Nov 23:30:00");
    // Midnight is 00, never 24.
    expect(logTime("2026-11-13T22:00:05Z", "Asia/Beirut", new Date("2026-11-13T22:30:00Z"))).toBe("00:00:05");
    for (const none of [null, undefined, "", "nonsense"]) expect(logTime(none, "UTC", sameDay)).toBe("");
  });
});
