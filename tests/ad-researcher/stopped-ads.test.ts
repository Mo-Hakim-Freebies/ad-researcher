// Ad Researcher · ads that have stopped. A collection can ask Meta's Ad Library for them as well as the ones running;
// each is saved with its last day and counts by how long it ran. A batch of running ads reads exactly as it did.
import { describe, expect, it } from "vitest";
import { apifyAds, apifyInput, normalize } from "@/lib/ad-researcher/data";
import { ageDays, families, ranDays, summarize, tenseOf, type LabAd } from "@/lib/ad-researcher/core";
import { patternExamples, researchFindings } from "@/lib/ad-researcher/findings";
import { WHICH, WHICH_LABEL, describeLink, nothingRunning, sourceUrl, whichAds, emptyCollection } from "@/lib/ad-researcher/pages";
import { adRows, toLabAd, type AdWithLabels } from "@/lib/ad-researcher/store";
import { runWords } from "@/lib/ad-researcher/words";
import { ageTag, running } from "@/app/admin/ad-researcher/art";

const DAY = 864e5;
const COLLECTED = "2026-11-17T12:00:00.000Z";
const at = (days: number) => new Date(Date.parse(COLLECTED) - days * DAY).toISOString();

/** An analysed ad that was running when collected, `days` after it started. */
const live = (id: string, format: string, days: number, family = id): LabAd => ({
  id,
  family,
  brand: "Brand",
  status: "complete",
  active: true,
  text: "",
  kind: "image",
  url: null,
  source: "apify",
  collectedAt: COLLECTED,
  startDate: at(days),
  labels: { format: { value: format, confidence: 1 }, hook: { value: "curiosity", confidence: 1 }, offer: { value: "workshop", confidence: 1 }, proof: { value: "numbers", confidence: 1 } },
});
/** One that had stopped `ago` days before, after running `ran` days. */
const stopped = (id: string, format: string, ran: number, ago = 30, family = id): LabAd => ({
  ...live(id, format, ago + ran, family),
  active: false,
  endDate: at(ago),
});

describe("a stopped ad, as Meta's Ad Library reports it", () => {
  // Two ads of the page that came back empty on 17 November 2026, as the library's own data has them.
  const row = { ad_archive_id: "9000000000001", page_name: "Harbor Fitness", is_active: false, start_date: 1784530800, end_date: 1787641200, snapshot: { body: { text: "Train like you mean it" } } };

  it("is saved with the day it started and the day it stopped", () => {
    const ad = normalize(row, { source: "apify", now: COLLECTED });
    expect(ad).toMatchObject({ active: false, startDate: "2026-07-20T07:00:00.000Z", endDate: "2026-08-25T07:00:00.000Z", collectedAt: COLLECTED });
    // 20 July to 25 August: the 36 days the library shows it ran.
    expect(ageDays({ ...ad })).toBe(36);
  });

  it("goes into the batch like any other ad, its last day with it", () => {
    const { ads, problems } = apifyAds([row, { ...row, ad_archive_id: "9000000000002" }], COLLECTED);
    expect(problems).toEqual([]);
    const rows = adRows(ads, { id: "run", workspace_id: "ws" });
    expect(rows.map((r) => [r.ad_key, r.active, r.start_date, r.end_date])).toEqual([
      ["9000000000001", false, "2026-07-20T07:00:00.000Z", "2026-08-25T07:00:00.000Z"],
      ["9000000000002", false, "2026-07-20T07:00:00.000Z", "2026-08-25T07:00:00.000Z"],
    ]);
  });

  it("a running ad's end date is the last day it was seen, not a day it stopped: it isn't kept", () => {
    const ad = normalize({ ...row, is_active: true, end_date: 1794873600 }, { source: "apify", now: COLLECTED });
    expect(ad.active).toBe(true);
    expect(ad.endDate).toBeNull();
    expect(adRows([ad], { id: "run", workspace_id: "ws" })[0].end_date).toBeNull();
  });

  it("reads the last day however the source writes it, and keeps none it can't read", () => {
    const end = (more: Record<string, unknown>) => normalize({ id: "x", text: "Hi", active: false, ...more }).endDate;
    expect(end({ endDate: "2026-08-25T07:00:00.000Z" })).toBe("2026-08-25T07:00:00.000Z");
    expect(end({ end_date: 1787641200 })).toBe("2026-08-25T07:00:00.000Z");
    expect(end({ end_date: 1787641200000 })).toBe("2026-08-25T07:00:00.000Z");
    expect(end({ end_date_formatted: "2026-08-25 07:00:00" })).not.toBeNull();
    expect(end({ end_date: "soon" })).toBeNull();
    expect(end({})).toBeNull();
    // An ad that doesn't say whether it's running: nothing is made of an end date.
    expect(normalize({ id: "x", text: "Hi", endDate: "2026-08-25T07:00:00.000Z" }).endDate).toBeNull();
  });

  it("comes back from the database as it went in, and an ad saved before the column has no last day", () => {
    const [saved] = adRows([normalize(row, { source: "apify", now: COLLECTED })], { id: "run", workspace_id: "ws" });
    const base = { id: "ad-1", status: "complete", frames: null, error: null, warning: null, model: null, analysis_version: null, analysis_cost_usd: null, cost_basis: null, input_tokens: null, cached: null, visual_samples: null, ad_researcher_labels: [] };
    const ad = toLabAd({ ...base, ...saved } as unknown as AdWithLabels);
    expect(ad).toMatchObject({ active: false, startDate: "2026-07-20T07:00:00.000Z", endDate: "2026-08-25T07:00:00.000Z" });
    expect(ageDays(ad)).toBe(36);
    const { end_date: _gone, ...before } = saved;
    void _gone;
    expect(toLabAd({ ...base, ...before } as unknown as AdWithLabels).endDate).toBeNull();
  });
});

describe("how long an ad ran", () => {
  it("a running ad: from its first day to the day it was collected", () => {
    expect(ageDays(live("a", "graphic", 12))).toBe(12);
    expect(ranDays(live("a", "graphic", 12))).toBe(12);
  });

  it("a stopped ad: from its first day to its last, however long ago that was", () => {
    expect(ageDays(stopped("a", "graphic", 36, 84))).toBe(36);
    expect(ageDays(stopped("a", "graphic", 36, 400))).toBe(36);
    expect(ranDays(stopped("a", "graphic", 0))).toBe(0);
  });

  it("a stopped ad with no last day: unknown, not the days since it started", () => {
    const ad = { ...stopped("a", "graphic", 36), endDate: null };
    expect(ageDays(ad)).toBeNull();
    expect(ranDays(ad)).toBeNull();
    // Nor one whose last day is before its first.
    expect(ageDays({ ...stopped("a", "graphic", 36), endDate: at(500) })).toBeNull();
  });

  it("an ad that doesn't say whether it's running is shown its days and left out of the figures", () => {
    const ad = { ...live("a", "graphic", 12), active: null };
    expect(ageDays(ad)).toBe(12);
    expect(ranDays(ad)).toBeNull();
    // As before for anything handed in without a status at all.
    expect(ageDays({ startDate: at(5), collectedAt: COLLECTED })).toBe(5);
    expect(ageDays({ startDate: null, collectedAt: COLLECTED })).toBeNull();
  });

  it("is what every panel says of the ad", () => {
    expect(running(live("a", "graphic", 12))).toBe("Running 12 days");
    expect(running(live("a", "graphic", 1))).toBe("Running 1 day");
    expect(running(stopped("a", "graphic", 36, 84))).toBe("Stopped 25 Aug 2026 · ran 36 days");
    expect(running(stopped("a", "graphic", 1, 84))).toBe("Stopped 25 Aug 2026 · ran 1 day");
    // Stopped, and its source didn't say when: what's known is how long before the collection it started.
    expect(running({ ...stopped("a", "graphic", 36, 59), endDate: null })).toBe("Not running · started 95 days before");
    expect(running({ ...live("a", "graphic", 12), startDate: null })).toBe("No start date");
    expect(running({ ...stopped("a", "graphic", 36), startDate: null })).toBe("No start date");
    // The corner of a thumbnail: the days it ran, or nothing when they can't be told.
    expect(ageTag(stopped("a", "graphic", 36, 84))).toBe("36d");
    expect(ageTag(live("a", "graphic", 1200))).toBe("1,200d");
    expect(ageTag({ ...stopped("a", "graphic", 36), endDate: null })).toBeNull();
  });
});

describe("the figures, once a batch holds stopped ads", () => {
  // Thirty talking heads that stopped, twelve of them after 70 days; eighty graphics, four of them long-runners.
  const history = [
    ...Array.from({ length: 30 }, (_, i) => stopped(`head-${i}`, "talking_head", i < 12 ? 70 : 10)),
    ...Array.from({ length: 80 }, (_, i) => stopped(`graphic-${i}`, "graphic", i < 4 ? 65 : 5)),
  ];

  it("a stopped ad counts by how long it ran", () => {
    const [head, graphic] = summarize(history, "format");
    expect(head).toMatchObject({ key: "talking_head", n: 30, dated: 30, live: 0, old: 12, share: 0.4, medianAge: 10 });
    expect(graphic).toMatchObject({ key: "graphic", n: 80, dated: 80, live: 0, old: 4, share: 0.05 });
  });

  it("a batch of nothing but stopped ads has its patterns, where it would have had none", () => {
    const findings = researchFindings(history);
    expect(findings.map((f) => f.dimension)).toEqual(["format", "hook", "offer"]);
    const format = findings[0];
    expect(format).toMatchObject({ key: "talking_head", share: 0.4, baseline: 16 / 110 });
    expect(format.heading).toBe("Talking head is the format that ran the longest");
    expect(format.observation).toBe("12 of its 30 dated ads ran 60 days or more. The typical one ran 10 days.");
    // Every one of its examples is an ad that stopped.
    expect(format.exampleIds).toHaveLength(4);
    // Told as it used to be told, the same ads said nothing: none of them was running.
    expect(researchFindings(history.map((a) => ({ ...a, endDate: null })))).toEqual([]);
  });

  it("running and stopped ads are counted together, and the batch says how many are still running", () => {
    const mixed = [...history, ...Array.from({ length: 10 }, (_, i) => live(`live-${i}`, "talking_head", i < 5 ? 90 : 3))];
    const head = summarize(mixed, "format").find((r) => r.key === "talking_head")!;
    expect(head).toMatchObject({ n: 40, dated: 40, live: 10, old: 17, share: 17 / 40 });
    const format = researchFindings(mixed)[0];
    expect(format.heading).toBe("Talking head is the format that ran the longest");
    expect(format.observation).toBe("17 of its 40 dated ads ran 60 days or more (10 of the 40 are still running). The typical one ran 10 days.");
  });

  it("a stopped ad with no last day stays out of the figures, as it always has", () => {
    const lost = history.map((a) => ({ ...a, endDate: null }));
    expect(summarize(lost, "format").map((r) => [r.dated, r.old, r.share])).toEqual([[0, 0, null], [0, 0, null]]);
    expect(tenseOf(lost)).toBe("running");
  });

  it("a creative's days are its middle dated ad's, stopped or running", () => {
    const ads = [stopped("a", "graphic", 5, 30, "same"), stopped("b", "graphic", 40, 30, "same"), live("c", "graphic", 100, "same"), stopped("d", "graphic", 80, 30, "other"), { ...stopped("e", "graphic", 80, 30, "lost"), endDate: null }];
    const groups = families(ads);
    expect(groups.map((g) => [g.ad.id, g.n, g.age])).toEqual([
      ["b", 3, 40],
      ["d", 1, 80],
      ["e", 1, null],
    ]);
  });

  it("the ads behind a pattern: longest-run first, and the box that keeps the long-runners", () => {
    const ads = [stopped("short", "graphic", 5), stopped("long", "graphic", 200), live("live", "graphic", 61), { ...stopped("lost", "graphic", 500), endDate: null }];
    expect(patternExamples(ads, "format", "graphic").map((a) => a.id)).toEqual(["long", "live", "short", "lost"]);
    expect(patternExamples(ads, "format", "graphic", { olderOnly: true }).map((a) => a.id)).toEqual(["long", "live"]);
  });
});

describe("a batch of running ads reads as it did", () => {
  const archive = [
    ...Array.from({ length: 30 }, (_, i) => live(`head-${i}`, "talking_head", i < 12 ? 70 : 10)),
    ...Array.from({ length: 80 }, (_, i) => live(`graphic-${i}`, "graphic", i < 4 ? 65 : 5)),
  ];

  it("in the present: what's running, what stays live", () => {
    expect(tenseOf(archive)).toBe("running");
    const format = researchFindings(archive)[0];
    expect(format.heading).toBe("Talking head is the format that stays live the longest");
    expect(format.observation).toBe("12 of its 30 running ads started 60 or more days ago. The typical one has run 10 days.");
    expect(summarize(archive, "format")[0]).toMatchObject({ dated: 30, live: 30, old: 12, share: 0.4 });
  });

  it("with the words the page has always had", () => {
    expect(runWords("running")).toMatchObject({
      tile: ["Running 60+ days", "Creatives still live 60 days or more after they started."],
      graphTitle: "What stays live",
      share: "Share running 60+ days",
      legendOld: "Running 60+ days",
      axis: "Days running →",
      findingsIntro: "The format, hook and offer that stay live the longest in these ads.",
      findingsStat: "still running after 60 days",
      noFindings: "Patterns show up once at least five running ads with start dates share a format, hook or offer.",
      olderOnly: "Only ads running 60+ days",
      noneOlder: "None of these have run 60 days yet. Untick the box to see them all.",
    });
    expect(runWords("running").ranked(5)).toBe("Only groups with at least 5 running, dated ads are ranked. ");
    expect(runWords("running").unplotted(1200)).toBe(" 1,200 without a live start date aren't plotted.");
  });

  it("and in the past once one of its ads has stopped: no panel then says 'running' of them all", () => {
    expect(tenseOf([...archive, stopped("gone", "graphic", 3)])).toBe("ran");
    const [now, then] = [runWords("running"), runWords("ran")];
    for (const key of ["graphTitle", "share", "legendOld", "axis", "by", "findingsIntro", "findingsStat", "noFindings", "olderOnly", "noneOlder"] as const) {
      expect(then[key], key).not.toBe(now[key]);
      expect(then[key], key).not.toMatch(/running|stays? live|yet/i);
    }
    expect(then.tile[0]).toBe("Ran 60+ days");
    expect(then.ranked(5)).toBe("Only groups with at least 5 dated ads are ranked. ");
  });
});

describe("asking the Ad Library for stopped ads", () => {
  const page = { kind: "page", id: "1234567890123", name: "Harbor Fitness" } as const;
  const words = { kind: "keyword", text: "train like you mean it" } as const;
  const RUNNING = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=1234567890123";

  it("running ads, unless said otherwise: the link a page has always had", () => {
    expect(sourceUrl(page)).toBe(RUNNING);
    expect(sourceUrl(page, "active")).toBe(RUNNING);
    // Handed to map() as it is, the index must never be taken for the choice.
    expect([page, page].map((s) => sourceUrl(s))).toEqual([RUNNING, RUNNING]);
  });

  it("stopped ads, or both: the same link with the library's own word for it, and nothing else changed", () => {
    expect(sourceUrl(page, "inactive")).toBe(RUNNING.replace("active_status=active", "active_status=inactive"));
    expect(sourceUrl(page, "all")).toBe(RUNNING.replace("active_status=active", "active_status=all"));
    expect(sourceUrl(words, "all")).toBe("https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=ALL&media_type=all&q=train%20like%20you%20mean%20it&search_type=keyword_unordered");
    expect(describeLink(sourceUrl(page, "all"))).toBe("page 1234567890123: active and inactive ads, every country, all ad types, no date filter");
    expect(describeLink(sourceUrl(page, "inactive"))).toBe("page 1234567890123: inactive ads only, every country, all ad types, no date filter");
    // A pasted link is used as it is, whatever is chosen.
    const pasted = { kind: "link", url: RUNNING } as const;
    expect(sourceUrl(pasted, "all")).toBe(RUNNING);
    expect(WHICH.map((w) => WHICH_LABEL[w])).toEqual(["Running now", "Stopped", "Running and stopped"]);
  });

  it("the collector takes the links, and the batch remembers which ads it asked for", () => {
    for (const which of WHICH) {
      const input = apifyInput([sourceUrl(page, which), sourceUrl(words, which)], 500, 250);
      expect(input.urls).toHaveLength(2);
      expect(whichAds(input)).toBe(which);
    }
    // Links that ask for different things, a page's own address, or a run loaded by its ID: no single answer.
    expect(whichAds(apifyInput([sourceUrl(page, "all"), sourceUrl(words, "active")], 500, 250))).toBeNull();
    expect(whichAds(apifyInput(["https://www.facebook.com/harborfitness"], 50, 50))).toBeNull();
    expect(whichAds({ count: 1000 })).toBeNull();
    expect(whichAds(null)).toBeNull();
  });

  it("a collection that asked for stopped ads too and found none isn't 'nothing running': it stays an error", () => {
    for (const which of ["inactive", "all"] as const) {
      const input = apifyInput([sourceUrl(page, which)], 2500, 2500);
      const error = emptyCollection({ status: "SUCCEEDED", runId: "r", input, rows: 1, problems: ["Ads not found: ADS_NOT_FOUND"], said: null });
      expect(nothingRunning({ status: "collection_error", error, apify_status: "SUCCEEDED", apify_run_id: "r", apify_input: input }), which).toBeNull();
    }
  });

  it("from a batch with nothing running, the same pages are asked for everything they have run", () => {
    const input = apifyInput([sourceUrl(page), sourceUrl(words)], 5000, 2500);
    const error = emptyCollection({ status: "SUCCEEDED", runId: "D4dek3ZtxlUcsYWQQ", input, rows: 2, problems: ["Ads not found: ADS_NOT_FOUND"], said: null });
    const quiet = nothingRunning({ status: "collection_error", error, apify_status: "SUCCEEDED", apify_run_id: "D4dek3ZtxlUcsYWQQ", apify_input: input });
    const wider = quiet!.sources.map((s) => s.everything);
    expect(wider).toEqual([sourceUrl(page, "all"), sourceUrl(words, "all")]);
    // The request the new attempt makes: the same size, both kinds of ad.
    const again = apifyInput(wider, 5000, 2500);
    expect(whichAds(again)).toBe("all");
    expect(again).toMatchObject({ count: 5000, limitPerSource: 2500, scrapeAdDetails: false });
  });
});
