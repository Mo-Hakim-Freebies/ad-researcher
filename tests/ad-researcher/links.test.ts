// Ad Researcher · how long Meta's links to a creative last, and what follows from one having run out.
//
// What went wrong on 28 Nov 2026: a batch of 2,500 ads collected on 17 Nov was still being analysed eleven days
// later. Its links had run out on 21 and 22 Nov, so every ad the job took up was refused by Meta's CDN (403) and
// marked "needs attention", one request at a time: 1,214 of them before anyone looked. The links say when they run
// out, so none of that needed asking.
import { describe, expect, it } from "vitest";
import { EXPIRED, GONE_STATUSES, LINK_LIFE, collectionInput, expiredAds, expiredNote, expirySpan, linkExpiry, linkGone, refreshOf, refreshedOf, withRefresh } from "@/lib/ad-researcher/links";
import { stateWord } from "@/lib/ad-researcher/live";
import { againRequest, creatorOf, whichAds } from "@/lib/ad-researcher/pages";
import { MediaGone, download } from "@/lib/ad-researcher/providers";
import { QUIET_MS, stalled, stillStepping } from "@/lib/ad-researcher/kick";
import { toLabAd, type AdWithLabels } from "@/lib/ad-researcher/store";
import { fetchesCreative } from "@/lib/ad-researcher/worker";
import { VISUAL_VERSION } from "@/lib/ad-researcher/evidence";

/** A link as Meta's Ad Library hands one out: signed (`oh`), and good until `oe`, a time written in hex. */
const link = (expires: number, file = "100000001_9000000000003_1000000000000_n.jpg") =>
  `https://scontent-iad3-1.cdninstagram.com/v/t39.35426-6/${file}?stp=dst-jpg_s600x600&_nc_cat=104&ccb=1-7&_nc_sid=c53f8f&oh=00_AfH3xYp&oe=${Math.floor(expires / 1000).toString(16)}`;

const COLLECTED = Date.parse("2026-11-17T15:16:30Z");
const RAN_OUT = Date.parse("2026-11-21T23:16:00Z");
const LOOKED = Date.parse("2026-11-28T17:14:48Z");

describe("when a link runs out", () => {
  it("is read from the link itself, to the second", () => {
    expect(linkExpiry(link(RAN_OUT))).toBe(RAN_OUT);
    // The eight hex digits, upper case or lower.
    expect(linkExpiry("https://video.cdninstagram.com/v/t42.1790-2/a.mp4?oh=00_x&oe=6920F1C0")).toBe(0x6920f1c0 * 1000);
    expect(linkExpiry("https://video.cdninstagram.com/v/t42.1790-2/a.mp4?oe=6920f1c0&oh=00_x")).toBe(0x6920f1c0 * 1000);
  });

  it("is unknown for a link that doesn't say, and for what isn't a link", () => {
    for (const none of [null, undefined, "", "not a link", "https://scontent.cdninstagram.com/v/a.jpg", "https://scontent.cdninstagram.com/v/a.jpg?oe=", "https://scontent.cdninstagram.com/v/a.jpg?oe=zzzzzzzz", "https://scontent.cdninstagram.com/v/a.jpg?oe=12345", "https://scontent.cdninstagram.com/v/a.jpg?oe=00000001"])
      expect(linkExpiry(none)).toBeNull();
  });

  it("a link has gone from the moment it runs out; one that doesn't say is taken to be good", () => {
    expect(linkGone(link(RAN_OUT), RAN_OUT - 1000)).toBe(false);
    expect(linkGone(link(RAN_OUT), RAN_OUT)).toBe(true);
    expect(linkGone(link(RAN_OUT), LOOKED)).toBe(true);
    expect(linkGone("https://scontent.cdninstagram.com/v/a.jpg", LOOKED)).toBe(false);
    expect(linkGone(null, LOOKED)).toBe(false);
  });

  it("the batch that stalled: collected on 17 Nov, its links good for four and a half days, long gone by the 28th", () => {
    const hours = (RAN_OUT - COLLECTED) / 3_600_000;
    expect(hours).toBeGreaterThan(100);
    expect(hours).toBeLessThan(110);
    expect(LINK_LIFE).toBe("about four days");
    expect(linkGone(link(RAN_OUT), COLLECTED + 24 * 3_600_000)).toBe(false);
    expect(linkGone(link(RAN_OUT), LOOKED)).toBe(true);
  });
});

describe("what an ad says when its creative could no longer be fetched", () => {
  it("names the day the link ran out, and that it's Meta's doing", () => {
    const note = expiredNote({ at: RAN_OUT });
    expect(note).toBe(
      "Meta's link to this creative has expired: it ran out on 21 Nov 2026, before this ad was analysed. Meta's links last about four days from when a batch is collected.",
    );
    expect(note.startsWith(EXPIRED)).toBe(true);
  });

  it("says what Meta's CDN answered when the link doesn't say when", () => {
    expect(expiredNote({ status: 403 })).toContain("Meta's CDN answered 403");
    expect(expiredNote({ at: null, status: 404 })).toContain("Meta's CDN answered 404");
    expect(expiredNote()).toContain("Meta's CDN no longer serves it");
    for (const note of [expiredNote({ status: 403 }), expiredNote()]) expect(note.startsWith(EXPIRED)).toBe(true);
  });

  it("never the old line, which told nobody what to do", () => {
    for (const note of [expiredNote({ at: RAN_OUT }), expiredNote({ status: 403 })]) {
      expect(note).not.toMatch(/Media unavailable|refresh the source|upload it/i);
      // What to do is the batch's to say, in one place: not two thousand times over.
      expect(note).not.toMatch(/collect again|collect the|press|try again/i);
      expect(note.length).toBeLessThan(2000);
    }
  });
});

describe("fetching a creative Meta no longer serves", () => {
  const answering = (status: number) => (async () => new Response("URL signature expired", { status })) as unknown as typeof fetch;

  it("403, 404 and 410 are the link having gone", async () => {
    expect(GONE_STATUSES).toEqual([403, 404, 410]);
    for (const status of GONE_STATUSES) {
      const refused = await download(link(RAN_OUT), 1024, answering(status)).catch((e) => e);
      expect(refused).toBeInstanceOf(MediaGone);
      expect((refused as MediaGone).status).toBe(status);
    }
  });

  it("anything else is still an ordinary failed fetch", async () => {
    for (const status of [400, 429, 500, 503]) {
      const failed = await download(link(RAN_OUT), 1024, answering(status)).catch((e) => e);
      expect(failed).toBeInstanceOf(Error);
      expect(failed).not.toBeInstanceOf(MediaGone);
      expect((failed as Error).message).toBe(`Media unavailable (${status}); refresh the source or upload it.`);
    }
  });
});

describe("which ads depend on Meta's link", () => {
  const collected = { media_url: link(RAN_OUT), storage_path: null, extracted: false, visual_version: null, frames: [] };
  const prepared = { ...collected, extracted: true, visual_version: VISUAL_VERSION, frames: [{ path: "ws/run/frames/ad/0.jpg", time: null }] };

  it("a collected ad not yet prepared does", () => {
    expect(fetchesCreative(collected)).toBe(true);
  });

  it("one whose frames are already saved doesn't: it can be analysed whatever became of its link", () => {
    expect(fetchesCreative(prepared)).toBe(false);
  });

  it("one prepared the old way is fetched again, so it does", () => {
    expect(fetchesCreative({ ...prepared, visual_version: "creative-jpeg-v1" })).toBe(true);
    expect(fetchesCreative({ ...prepared, frames: [] })).toBe(true);
  });

  it("an upload, and an ad that is only words, don't", () => {
    expect(fetchesCreative({ ...collected, media_url: null, storage_path: "ws/run/uploads/a.png" })).toBe(false);
    expect(fetchesCreative({ ...collected, storage_path: "ws/run/uploads/a.png" })).toBe(false);
    expect(fetchesCreative({ ...collected, media_url: null })).toBe(false);
  });
});

describe("what the page is told of an ad's link", () => {
  const row = (over: Partial<AdWithLabels>): AdWithLabels =>
    ({
      id: "51701f6f-8fd9-4b8f-843f-1f4393fd3ad8",
      ad_key: "9000000000003",
      brand: "Harbor Fitness",
      copy: "",
      headline: "",
      transcript: "",
      ocr: "",
      visual_notes: "",
      start_date: null,
      end_date: null,
      collected_at: new Date(COLLECTED).toISOString(),
      updated_at: new Date(LOOKED).toISOString(),
      active: true,
      url: null,
      image_url: link(RAN_OUT),
      media_url: link(RAN_OUT),
      kind: "image",
      family: "0000000000000000",
      source: "apify",
      status: "pending",
      error: null,
      frames: [],
      storage_path: null,
      warning: null,
      model: null,
      analysis_version: null,
      analysis_cost_usd: null,
      cost_basis: null,
      input_tokens: null,
      cached: null,
      visual_samples: null,
      ad_researcher_labels: null,
      ...over,
    }) as AdWithLabels;

  it("an ad still to be fetched says when its link runs out", () => {
    expect(toLabAd(row({})).linkExpires).toBe(new Date(RAN_OUT).toISOString());
    expect(toLabAd(row({ status: "failed", error: "Media unavailable (403); refresh the source or upload it." })).linkExpires).toBe(new Date(RAN_OUT).toISOString());
  });

  it("an analysed ad, a prepared one and an upload say nothing: the link no longer matters to them", () => {
    expect(toLabAd(row({ status: "complete" })).linkExpires).toBeNull();
    expect(toLabAd(row({ frames: [{ path: "ws/run/frames/ad/0.jpg", time: null }] })).linkExpires).toBeNull();
    expect(toLabAd(row({ storage_path: "ws/run/uploads/a.png" })).linkExpires).toBeNull();
    expect(toLabAd(row({ media_url: null })).linkExpires).toBeNull();
  });
});

describe("the ads of a batch that can't be analysed as they stand", () => {
  const at = (ms: number) => new Date(ms).toISOString();
  const ads = [
    { id: "a", status: "complete", linkExpires: null, error: null },
    { id: "b", status: "pending", linkExpires: at(RAN_OUT), error: null },
    // The old line, saved before this was told apart: the link still says it has run out.
    { id: "c", status: "failed", linkExpires: at(RAN_OUT + 3_600_000), error: "Media unavailable (403); refresh the source or upload it." },
    // Failed for something else, with a link that has since run out too: it can't be fetched either.
    { id: "d", status: "failed", linkExpires: at(RAN_OUT), error: "The operation was aborted due to timeout" },
    // A link that doesn't say, refused by Meta: told by its note.
    { id: "e", status: "failed", linkExpires: null, error: expiredNote({ status: 403 }) },
    // Failed for a reason trying again might mend, with a link still good.
    { id: "f", status: "failed", linkExpires: at(LOOKED + 86_400_000), error: "Provider HTTP 500. Check credentials, model access, billing and rate limits." },
    { id: "g", status: "pending", linkExpires: at(LOOKED + 86_400_000), error: null },
    { id: "h", status: "processing", linkExpires: at(RAN_OUT), error: null },
    { id: "i", status: "pending", linkExpires: null, error: null },
  ];

  it("are the waiting and failed ones whose link has run out, however their failure was worded", () => {
    expect(expiredAds(ads, LOOKED).map((ad) => ad.id)).toEqual(["b", "c", "d", "e"]);
  });

  it("before the links run out, none are (but the one Meta already refused)", () => {
    expect(expiredAds(ads, COLLECTED).map((ad) => ad.id)).toEqual(["e"]);
  });

  it("the span of their links: when the first and the last ran out", () => {
    expect(expirySpan(expiredAds(ads, LOOKED))).toEqual({ first: RAN_OUT, last: RAN_OUT + 3_600_000 });
    expect(expirySpan([{ linkExpires: null }, {}])).toBeNull();
    expect(expirySpan([])).toBeNull();
  });
});

describe("a job whose chain of steps has stopped", () => {
  const now = Date.parse("2026-11-28T17:28:49Z");
  const quiet = new Date(now - 14 * 60_000).toISOString();

  it("is one no step holds, that has been quiet for twenty seconds: as the batch that stalled was, for fourteen minutes", () => {
    expect(QUIET_MS).toBe(20_000);
    expect(stalled({ lease_until: null, updated_at: quiet }, now)).toBe(true);
    // A lease that has run out holds nothing.
    expect(stalled({ lease_until: new Date(now - 1000).toISOString(), updated_at: quiet }, now)).toBe(true);
  });

  it("isn't one a step still holds, or one that moved a moment ago", () => {
    const held = { lease_until: new Date(now + 30_000).toISOString(), updated_at: quiet };
    expect(stillStepping(held, now)).toBe(true);
    expect(stalled(held, now)).toBe(false);
    // Between two steps of a live chain: started again here, there would be two chains.
    expect(stalled({ lease_until: null, updated_at: new Date(now - 5_000).toISOString() }, now)).toBe(false);
    expect(stalled({ lease_until: null, updated_at: new Date(now - QUIET_MS - 1).toISOString() }, now)).toBe(true);
  });
});

describe("a batch's request for fresh links, kept beside what it asked Apify for", () => {
  const request = {
    urls: [{ url: "https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=1234567890123" }],
    count: 2500,
    limitPerSource: 2500,
    scrapeAdDetails: false,
  };
  const asked = "2026-11-28T19:02:11.000Z";

  it("a batch that never asked has none", () => {
    for (const input of [null, undefined, "x", [], request, { ...request, refresh: null }, { ...request, refresh: "yes" }, { ...request, refresh: {} }, { ...request, refresh: { at: "yesterday" } }])
      expect(refreshOf(input)).toBeNull();
    expect(refreshedOf(request)).toBeNull();
    expect(refreshedOf({ ...request, refreshed: { at: asked } })).toBeNull();
  });

  it("is read back as it was kept, and nothing that isn't its own is taken for it", () => {
    expect(refreshOf({ ...request, refresh: { at: asked } })).toEqual({ at: asked });
    const under = { at: asked, launching: false, runId: "aBcDeFgHiJkLmNoP1", since: asked, datasetId: "dS_1-x", read: 500, found: 431 };
    expect(refreshOf({ ...request, refresh: under })).toEqual({ at: asked, runId: "aBcDeFgHiJkLmNoP1", since: asked, datasetId: "dS_1-x", read: 500, found: 431 });
    expect(refreshOf({ ...request, refresh: { at: asked, launching: true } })).toEqual({ at: asked, launching: true });
    // An id that isn't one, a count that isn't one: left out, never passed on.
    expect(refreshOf({ ...request, refresh: { at: asked, runId: "../../etc", datasetId: 7, read: -1, found: "many", since: "soon" } })).toEqual({ at: asked });
    expect(refreshedOf({ ...request, refreshed: { at: asked, found: 2093 } })).toEqual({ at: asked, found: 2093 });
  });

  it("Apify is asked the batch's own request, without what's kept beside it", () => {
    const kept = { ...request, refresh: { at: asked, runId: "aBcDeFgHiJkLmNoP1" }, refreshed: { at: asked, found: 3 } };
    expect(collectionInput(kept)).toEqual(request);
    expect(collectionInput(request)).toEqual(request);
    expect(collectionInput(null)).toEqual({});
    // The batch's own record is not changed by asking.
    expect(kept.refresh.runId).toBe("aBcDeFgHiJkLmNoP1");
  });

  it("starting one, moving it on and ending it each change that note alone", () => {
    const started = withRefresh(request, { refresh: { at: asked } });
    expect(started).toEqual({ ...request, refresh: { at: asked } });
    const moved = withRefresh(started, { refresh: { at: asked, runId: "aBcDeFgHiJkLmNoP1", read: 250, found: 240 } });
    expect(refreshOf(moved)).toEqual({ at: asked, runId: "aBcDeFgHiJkLmNoP1", read: 250, found: 240 });
    const ended = withRefresh(moved, { refresh: null, refreshed: { at: "2026-11-28T19:05:40.000Z", found: 2093 } });
    expect(ended).toEqual({ ...request, refreshed: { at: "2026-11-28T19:05:40.000Z", found: 2093 } });
    expect(refreshOf(ended)).toBeNull();
    // Given up on: the note goes, and how an earlier one ended stays.
    expect(withRefresh({ ...ended, refresh: { at: asked } }, { refresh: null })).toEqual(ended);
    // Asked for again later: the earlier ending is still there until this one ends.
    expect(withRefresh(ended, { refresh: { at: asked } })).toEqual({ ...ended, refresh: { at: asked } });
    expect(collectionInput(withRefresh(ended, { refresh: { at: asked } }))).toEqual(request);
  });

  it("what a batch remembers it asked for reads the same with the note beside it", () => {
    const kept = withRefresh(request, { refresh: { at: asked, runId: "aBcDeFgHiJkLmNoP1" }, refreshed: { at: asked, found: 1 } });
    expect(againRequest(kept)).toEqual(againRequest(request));
    expect(whichAds(kept)).toBe("all");
    expect(creatorOf({ name: "Harbor Fitness · 2026-11-17", apify_input: kept })).toEqual({ name: "Harbor Fitness", pageId: "1234567890123" });
  });
});

describe("what the strip says of an analysis that begins by getting fresh links", () => {
  const none = { total: 2500, pending: 0, processing: 0, complete: 407, failed: 2093 };
  // As the database hands a batch's request back: plain JSON.
  const kept = (input: unknown) => input as never;
  it("says so until it has them, then that it's analysing", () => {
    const request = { urls: [{ url: "https://www.facebook.com/ads/library/?view_all_page_id=1234567890123" }], count: 2500 };
    expect(stateWord({ job: "analyse", status: "analysing", apify_input: kept(withRefresh(request, { refresh: { at: "2026-11-28T19:02:11.000Z" } })) }, none)).toBe("GETTING FRESH LINKS");
    expect(stateWord({ job: "analyse", status: "analysing", apify_input: kept(withRefresh(request, { refresh: null, refreshed: { at: "2026-11-28T19:05:40.000Z", found: 2093 } })) }, none)).toBe("ANALYSING");
    expect(stateWord({ job: "analyse", status: "analysing", apify_input: kept(request) }, none)).toBe("ANALYSING");
    // A note left behind by a job that was stopped says nothing once the batch is at rest.
    expect(stateWord({ job: null, status: "partial", apify_input: kept(withRefresh(request, { refresh: { at: "2026-11-28T19:02:11.000Z" } })) }, none)).toBe("ANALYSED");
  });
});
