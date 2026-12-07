// Ad Researcher · the research page in motion. The page moves as the recording studio's stage does, but with what a
// batch really did: these hold the arithmetic of that (what the counters read once so many ads have been played, which
// steps are done, how long the work took, when a burst goes), and read the sources to hold that it is the page's own
// panels that move, at the stage's timings, with nothing to play, scrub or record.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { families, summarize, type LabAd } from "@/lib/ad-researcher/core";
import { OLD_DAYS } from "@/lib/ad-researcher/graph";
import {
  BREAK_MS,
  BURST,
  CARD_GAP,
  PLAYED_COOKIE,
  RUSH_SECONDS,
  arrivals,
  burstDue,
  cardBorn,
  clockText,
  figuresAt,
  jobAt,
  lensTurns,
  mergeAds,
  newestChange,
  pipeline,
  playedCookie,
  playedFrom,
  playedInCookies,
  canReplay,
  playsIn,
  progressOf,
  rushShare,
  shareAt,
  shares,
  stateWord,
  stretch,
  tally,
  workSeconds,
} from "@/lib/ad-researcher/live";
import {
  CLOSE,
  DEAL,
  FLIGHTS,
  LANDING,
  LENGTHS,
  LENS,
  LOOKS,
  NOTICED,
  NOTICING,
  ROLL,
  TYPING,
  WRITING,
  curveAt,
  lensSweep,
  noticedAt,
  noticedNudge,
  rnd,
  runTime,
} from "@/lib/ad-researcher/motion";
import { DIMENSIONS, categories, title } from "@/lib/ad-researcher/schema";
import type { RunCounts } from "@/lib/ad-researcher/store";

const ROOT = process.cwd();
const PAGES = "src/app/admin/ad-researcher";
const source = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

const COLLECTED = "2026-10-01T00:00:00Z";
const T0 = Date.parse("2026-10-02T09:00:00Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

/** An ad of a batch: analysed unless told otherwise, with every label, finished `finished` seconds into the morning. */
const ad = (
  id: string,
  o: { days?: number; family?: string; status?: LabAd["status"]; labels?: number; finished?: number; format?: string; active?: boolean | null } = {},
): LabAd => ({
  id,
  family: o.family ?? id,
  brand: "Brand",
  status: o.status ?? "complete",
  active: o.active === undefined ? true : o.active,
  text: "",
  kind: "image",
  url: null,
  source: "apify",
  collectedAt: COLLECTED,
  startDate: new Date(Date.parse(COLLECTED) - (o.days ?? 10) * 864e5).toISOString(),
  updatedAt: o.finished === undefined ? null : at(o.finished),
  labels:
    (o.status ?? "complete") === "complete"
      ? (Object.fromEntries(
          ["format", "hook", "angle", "offer", "proof", "objection", "cta"].slice(0, o.labels ?? 7).map((d) => [d, { value: d === "format" ? (o.format ?? "x") : "x", confidence: 1 }]),
        ) as LabAd["labels"])
      : null,
});
const counts = (c: Partial<RunCounts>): RunCounts => ({ total: 0, pending: 0, processing: 0, complete: 0, failed: 0, ...c });
const line = (seconds: number, message: string) => ({ time: at(seconds), message });

describe("a finished batch is played in at the studio's pace", () => {
  it("over the studio's first clip length, along its run curve, from rest to rest", () => {
    expect(RUSH_SECONDS).toBe(LENGTHS[0]);
    expect(rushShare(0)).toBe(0);
    expect(rushShare(RUSH_SECONDS)).toBe(1);
    expect(rushShare(RUSH_SECONDS + 5)).toBe(1);
    expect(rushShare(-1)).toBe(0);
    // The same curve the stage's counters turn on.
    for (const t of [0.4, 1.2, 5, 10, 17.8, 19.5]) expect(rushShare(t)).toBeCloseTo(runTime(t, RUSH_SECONDS) / runTime(RUSH_SECONDS, RUSH_SECONDS), 12);
    // It only ever goes forward, slowly at each end and evenly between.
    let last = 0;
    for (let t = 0; t <= RUSH_SECONDS; t += 0.05) {
      const now = rushShare(t);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
    expect(rushShare(0.5)).toBeLessThan(0.01);
    expect(rushShare(10) - rushShare(9)).toBeCloseTo(rushShare(6) - rushShare(5), 10);
    expect(rushShare(20) - rushShare(19.5)).toBeLessThan(rushShare(10) - rushShare(9.5));
  });

  it("with counters that read, at every moment, what so many of the batch's ads really add up to", () => {
    // Two creatives of three ads, one of them long-running; an old single; two young singles, one short of a label;
    // and one whose source didn't say whether it was running, so there's no telling how long it ran.
    const batch = [
      ad("a1", { family: "A", days: 80 }),
      ad("b1", { family: "B", days: 5 }),
      ad("a2", { family: "A", days: 90 }),
      ad("c", { days: 61 }),
      ad("b2", { family: "B", days: 9 }),
      ad("d", { days: 3, labels: 5 }),
      ad("a3", { family: "A", days: 100 }),
      ad("b3", { family: "B", days: 12 }),
      ad("e", { days: 59 }),
      ad("f", { days: 200, active: null }),
    ];
    const t = tally(batch);
    expect(t.ads).toBe(10);
    expect([...t.creatives]).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 4, 5, 6]);
    // A creative counts as long-running from its first ad, if it is one in the batch as it stands (A's middle ad ran 90 days).
    expect([...t.long]).toEqual([0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2]);
    // Only a creative whose dates say how long it ran has a place on the graph.
    expect([...t.dated]).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 4, 5, 5]);
    expect([...t.labels]).toEqual([0, 7, 14, 21, 28, 35, 40, 47, 54, 61, 68]);
    // Every counter ends on the figure the page shows at rest.
    const groups = families(batch);
    expect(t.creatives[10]).toBe(groups.length);
    expect(t.long[10]).toBe(groups.filter((g) => g.age !== null && g.age >= OLD_DAYS).length);
    expect(t.dated[10]).toBe(groups.filter((g) => g.age !== null).length);

    expect(figuresAt(t, 0, 1.8)).toEqual({ ads: 0, labels: 0, creatives: 0, long: 0, young: 0, cost: 0 });
    expect(figuresAt(t, 4.99, 2)).toEqual({ ads: 4, labels: 28, creatives: 3, long: 2, young: 1, cost: 0.8 });
    // The graph's two figures add up to the creatives on it: the one with no telling is on neither side.
    expect(figuresAt(t, 10, 1.8)).toEqual({ ads: 10, labels: 68, creatives: 6, long: 2, young: 3, cost: 1.8 });
    // Never past the batch, either way.
    expect(figuresAt(t, 40, 1.8).ads).toBe(10);
    expect(figuresAt(t, -3, 1.8).ads).toBe(0);
    // A batch with nothing analysed: there's nothing to count up, and what it has cost is what it has cost.
    expect(figuresAt(tally([]), 0, 0.4)).toEqual({ ads: 0, labels: 0, creatives: 0, long: 0, young: 0, cost: 0.4 });
  });

  it("with each creative coming onto the map as the first ad that uses it is played", () => {
    const batch = [ad("a1", { family: "A" }), ad("b1", { family: "B" }), ad("a2", { family: "A" }), ad("c", { family: "" }), ad("b2", { family: "B" })];
    const map = arrivals(batch);
    expect([...map.keys()]).toEqual(["A", "B", "c"]);
    expect(map.get("A")).toEqual({ first: 0, ads: ["a1", "a2"] });
    expect(map.get("B")).toEqual({ first: 1, ads: ["b1", "b2"] });
    // An ad with no creative to its name is its own, under its own id: the name the graph gives its mark.
    expect(map.get("c")).toEqual({ first: 3, ads: ["c"] });
    expect(arrivals([]).size).toBe(0);
  });

  it("with the patterns' rows counted as the list counts them, ad by ad, ending on the list's own figures", () => {
    const batch = [
      ad("g1", { format: "graphic", days: 70 }),
      ad("t1", { format: "talking_head", days: 5 }),
      ad("g2", { format: "graphic", days: 10, family: "g1" }),
      ad("g3", { format: "graphic", days: 90 }),
      ad("u1", { format: "graphic", days: 300, active: null }),
      ad("t2", { format: "talking_head", days: 61 }),
      ad("n1", { labels: 0 }),
    ];
    const rows = shares(batch, "format");
    expect([...rows.keys()]).toEqual(["graphic", "talking_head", "unknown"]);
    const graphic = (k: number) => shareAt(rows, "graphic", k);
    expect(graphic(0)).toEqual({ n: 0, creatives: 0, dated: 0, old: 0, share: null });
    expect(graphic(1)).toEqual({ n: 1, creatives: 1, dated: 1, old: 1, share: 1 });
    // A second ad of the same creative, and a young one: more ads, the same creatives, half the share.
    expect(graphic(3)).toEqual({ n: 2, creatives: 1, dated: 2, old: 1, share: 0.5 });
    // An ad that doesn't say whether it was running counts as an ad and a creative, and is left out of the share.
    expect(graphic(5)).toEqual({ n: 4, creatives: 3, dated: 3, old: 2, share: 2 / 3 });
    expect(shareAt(rows, "talking_head", 2)).toEqual({ n: 1, creatives: 1, dated: 1, old: 0, share: 0 });
    expect(shareAt(rows, "nothing of the kind", 7)).toBeNull();
    // Played to the end, each row is the list's own row.
    for (const dimension of ["format", "hook", "offer"]) {
      const played = shares(batch, dimension);
      for (const row of summarize(batch, dimension)) {
        const at = shareAt(played, row.key, batch.length)!;
        expect([at.n, at.creatives, at.dated, at.old, at.share], `${dimension} ${row.key}`).toEqual([row.n, row.families, row.dated, row.old, row.share]);
        expect(shareAt(played, row.key, 999)).toEqual(at);
      }
    }
  });

  it("with each card written in its turn, and the last of them before the run closes", () => {
    // The first once the reading is under way, the next every few seconds after, as the studio's are.
    expect(cardBorn(0, 3)).toBe(1.2);
    expect(cardBorn(1, 3)).toBeCloseTo(4.4, 10);
    expect(cardBorn(2, 3)).toBeCloseTo(7.6, 10);
    // Many of them come closer together, in order, and all begin with room left to be written before the steps tick.
    for (const cards of [1, 3, 6, 9, 14, 30]) {
      let last = -1;
      for (let k = 0; k < cards; k++) {
        const born = cardBorn(k, cards);
        expect(born).toBeGreaterThan(last);
        last = born;
      }
      expect(last).toBeLessThan(RUSH_SECONDS - 4.5);
    }
    // Two never begin together.
    expect(CARD_GAP).toBe(0.5);
  });

  it("with a whole number of creatives read up close, each for as long, the last to the end", () => {
    expect(lensTurns()).toEqual({ turns: 7, each: RUSH_SECONDS / 7 });
    for (const duration of LENGTHS) {
      const { turns, each } = lensTurns(duration);
      expect(Number.isInteger(turns)).toBe(true);
      expect(turns * each).toBeCloseTo(duration, 10);
      expect(Math.abs(each - LENS.each)).toBeLessThan(0.25);
    }
    expect(lensTurns(1)).toEqual({ turns: 1, each: 1 });
    // A creative's seven labels are all written, and how sure of each filled in, before the lens takes the next:
    // whichever value each of them has, of all the ones Jev can give it.
    const { each } = lensTurns();
    DIMENSIONS.forEach((dimension, i) => {
      const longest = Math.max(...Object.keys(categories[dimension]).map((value) => title(value).length));
      expect((LENS.opens + i * LENS.apart) * each + longest / TYPING + LENS.sure, dimension).toBeLessThan(each);
    });
  });

  it("once a visit, which a cookie remembers so the server can draw the page ready for it", () => {
    const A = "0a1b2c3d-1111-4222-8333-444455556666",
      B = "9f8e7d6c-1111-4222-8333-444455556666";
    const first = playedCookie([], A, false);
    expect(first).toBe(`${PLAYED_COOKIE}=0a1b2c3d; path=/admin/ad-researcher; max-age=21600; samesite=lax`);
    expect(playedCookie(playedInCookies(first.split(";")[0]), B, true)).toBe(`${PLAYED_COOKIE}=0a1b2c3d.9f8e7d6c; path=/admin/ad-researcher; max-age=21600; samesite=lax; secure`);
    // Played again, a batch moves to the end and isn't listed twice; only the last two dozen are kept.
    expect(playedCookie(["0a1b2c3d", "9f8e7d6c"], A, false)).toContain("=9f8e7d6c.0a1b2c3d;");
    const many = Array.from({ length: 40 }, (_, i) => i.toString(16).padStart(8, "0"));
    expect(playedFrom(many.join("."))).toEqual(many.slice(-24));
    // Read from wherever it sits among the others, and nothing else is taken for it.
    expect(playedInCookies(`sb-token=abc=def; ${PLAYED_COOKIE}=0a1b2c3d.9f8e7d6c; ad_researcher_look=flow`)).toEqual(["0a1b2c3d", "9f8e7d6c"]);
    expect(playedInCookies(`x_${PLAYED_COOKIE}=0a1b2c3d`)).toEqual([]);
    expect(playedFrom("0a1b2c3d.<script>.ZZZZZZZZ.123.9f8e7d6c")).toEqual(["0a1b2c3d", "9f8e7d6c"]);
    expect(playedFrom(undefined)).toEqual([]);

    const rest = { id: A, job: null };
    expect(playsIn(rest, 12, { clean: false, played: [] })).toBe(true);
    expect(playsIn(rest, 12, { clean: false, played: ["0a1b2c3d"] })).toBe(false);
    expect(playsIn(rest, 12, { clean: false, played: ["9f8e7d6c"] })).toBe(true);
    // The clean view is there to be recorded: it plays every time.
    expect(playsIn(rest, 12, { clean: true, played: ["0a1b2c3d"] })).toBe(true);
    // Nothing analysed, nothing to play; and a batch at work is followed, not played in.
    expect(playsIn(rest, 0, { clean: true, played: [] })).toBe(false);
    expect(playsIn({ id: A, job: "analyse" }, 12, { clean: true, played: [] })).toBe(false);

    // Play again is the same rule without "already played this visit": a batch at rest with analysed ads.
    expect(canReplay(rest, 12)).toBe(true);
    expect(canReplay(rest, 0)).toBe(false);
    const working = { id: A, job: "analyse" };
    expect(canReplay(working, 12)).toBe(false);
    expect(canReplay(null, 12)).toBe(false);
    expect(canReplay(undefined, 1)).toBe(false);
  });
});

describe("a batch at work is played in bursts", () => {
  it("held back until there's a burst's worth, or a while has passed, or the job has ended", () => {
    expect(BURST).toEqual({ ads: 8, seconds: 20, rate: 14 });
    expect(burstDue(0, 999, true)).toBe(false);
    expect(burstDue(1, 0, false)).toBe(false);
    expect(burstDue(7, 19.9, false)).toBe(false);
    expect(burstDue(8, 0, false)).toBe(true);
    expect(burstDue(1, 20, false)).toBe(true);
    // The job is over: what's left is played now.
    expect(burstDue(1, 0, true)).toBe(true);
  });

  it("from the ads the feed hands over, each in its own place", () => {
    const held = [ad("a", { status: "pending" }), ad("b", { status: "pending" }), ad("c", { status: "pending" })];
    const b = ad("b", { finished: 30 }),
      d = ad("d", { status: "pending" });
    const next = mergeAds(held, [b, d]);
    expect(next.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
    expect(next[1]).toBe(b);
    expect(next[0]).toBe(held[0]);
    // Nothing changed: the same list, so nothing that hangs on it is worked out again.
    expect(mergeAds(held, [])).toBe(held);
  });

  it("with the archive on the page the job is on", () => {
    const ads = [ad("a"), ad("b", { status: "failed" }), ad("c", { status: "processing" }), ad("d", { status: "pending" }), ad("e")];
    // An analysis is at the first ad it hasn't finished: it reads them in order.
    expect(jobAt("analyse", ads)).toBe(2);
    expect(jobAt("analyse", [ad("a"), ad("b", { status: "failed" })])).toBeNull();
    // A collection is at the newest ad it has brought.
    expect(jobAt("collect", ads)).toBe(4);
    expect(jobAt("collect", [])).toBeNull();
    // Briefs don't work through the ads, and nor does no job.
    expect(jobAt("briefs", ads)).toBeNull();
    expect(jobAt(null, ads)).toBeNull();

    const view = source(`${PAGES}/ad-researcher-view.tsx`);
    const live = source(`${PAGES}/live-stage.tsx`);
    // The page follows it there until the reader turns the archive, picks an ad or filters; then it's theirs.
    expect(view).toContain("const jobPage = jobKey !== null && !theirs && !filtered && reading !== null ? archivePage(reading) : null;");
    // It stays theirs while the last of that job is played out, and until another job starts.
    expect(view).toContain("if (stint.job !== jobKey) setStint({ job: jobKey, n: jobKey ? stint.n + 1 : stint.n });");
    expect(view).toContain("const theirs = stint.n > 0 && leftAlone === stint.n;");
    expect(view).toMatch(/const leave = useCallback\(\(\) => \{\s*setLeftAlone\(stint\.n\);/);
    expect(view.match(/\bleave\(\);/g)!.length).toBeGreaterThanOrEqual(6);
    // It turns a moment after the job has moved on, and what the job finished last on a page is played before it does.
    expect(view).toMatch(/setWallOffset\(jobPage\);\s*\},\s*first \? 0 : TURN_MS,/);
    expect(live).toContain("burstDue(queue.length, (now - lastBurst) / 1000, !p.job) || pageRead()");
  });

  it("asked for from the newest change the page already has", () => {
    const made = "2026-10-02T08:00:00+00:00";
    expect(newestChange([], made)).toBe(made);
    expect(newestChange([ad("a"), ad("b", { status: "pending" })], made)).toBe(made);
    // The database's own writing of the time is handed back, to the microsecond: nothing is asked for twice.
    const fine = "2026-10-02T09:00:07.123456+00:00";
    expect(newestChange([{ updatedAt: at(3) }, { updatedAt: fine }, { updatedAt: at(5) }, { updatedAt: "not a time" }], made)).toBe(fine);
    expect(newestChange([{ updatedAt: "2026-10-01T00:00:00Z" }], made)).toBe(made);
  });
});

describe("the strip over a batch", () => {
  const upload = { source: "upload", status: "ready", job: null };
  const meta = { source: "apify", status: "ready", job: null };
  const names = (steps: { name: string }[]) => steps.map((s) => s.name);
  const marks = (steps: { done: boolean; active: boolean }[]) => steps.map((s) => (s.done ? "done" : s.active ? "active" : "-")).join(" ");

  it("names the four things that happen to a batch, and ticks each when the batch says it's done", () => {
    expect(names(pipeline(meta, counts({}), { patterns: 0, briefs: 0 }))).toEqual(["Collect", "Read and label", "Find patterns", "Write briefs"]);
    expect(names(pipeline(upload, counts({}), { patterns: 0, briefs: 0 }))[0]).toBe("Upload");

    const none = { patterns: 0, briefs: 0 };
    // Being collected: nothing is done, though ads are already saved.
    expect(marks(pipeline({ ...meta, job: "collect" }, counts({ total: 40, pending: 40 }), none))).toBe("active - - -");
    // Collected, waiting to be analysed.
    expect(marks(pipeline(meta, counts({ total: 40, pending: 40 }), none))).toBe("done - - -");
    // Being read: the patterns build as the ads are, so the two are under way together once one is read.
    expect(marks(pipeline({ ...meta, job: "analyse" }, counts({ total: 40, pending: 39, processing: 1 }), none))).toBe("done active - -");
    expect(marks(pipeline({ ...meta, job: "analyse" }, counts({ total: 40, pending: 20, processing: 2, complete: 18 }), { patterns: 3, briefs: 0 }))).toBe("done active active -");
    // Stopped part-way: the reading isn't done, so neither are the patterns it has so far.
    expect(marks(pipeline(meta, counts({ total: 40, pending: 20, complete: 20 }), { patterns: 3, briefs: 0 }))).toBe("done - - -");
    // Every ad read (some given up on): both are done.
    expect(marks(pipeline(meta, counts({ total: 40, complete: 38, failed: 2 }), { patterns: 4, briefs: 0 }))).toBe("done done done -");
    // Briefs being written, and written.
    expect(marks(pipeline({ ...meta, job: "briefs" }, counts({ total: 40, complete: 40 }), { patterns: 4, briefs: 2 }))).toBe("done done done active");
    expect(marks(pipeline(meta, counts({ total: 40, complete: 40 }), { patterns: 4, briefs: 6 }))).toBe("done done done done");
    // Nothing could be analysed: nothing was read.
    expect(marks(pipeline(meta, counts({ total: 3, failed: 3 }), none))).toBe("done - - -");
    // An empty batch.
    expect(marks(pipeline(meta, counts({}), none))).toBe("- - - -");
  });

  it("says what the batch is doing in a word", () => {
    expect(stateWord({ job: "collect", status: "collecting" }, counts({}))).toBe("COLLECTING");
    expect(stateWord({ job: "analyse", status: "analysing" }, counts({ total: 9, pending: 9 }))).toBe("ANALYSING");
    expect(stateWord({ job: "briefs", status: "complete" }, counts({ total: 9, complete: 9 }))).toBe("WRITING BRIEFS");
    expect(stateWord({ job: null, status: "complete" }, counts({}))).toBe("NO ADS YET");
    expect(stateWord({ job: null, status: "ready" }, counts({ total: 9, pending: 9 }))).toBe("WAITING");
    expect(stateWord({ job: null, status: "partial" }, counts({ total: 9, pending: 4, complete: 5 }))).toBe("WAITING");
    expect(stateWord({ job: null, status: "complete" }, counts({ total: 9, complete: 8, failed: 1 }))).toBe("ANALYSED");
    expect(stateWord({ job: null, status: "partial" }, counts({ total: 3, failed: 3 }))).toBe("NOT ANALYSED");
  });

  it("draws its line at how far the job really is", () => {
    // How many ads a page has isn't known until they're all collected.
    expect(progressOf({ job: "collect", brief_cursor: 0 }, counts({ total: 120, pending: 120 }), 0)).toBeNull();
    expect(progressOf({ job: "analyse", brief_cursor: 0 }, counts({ total: 200, pending: 148, processing: 2, complete: 45, failed: 5 }), 30)).toBe(0.25);
    expect(progressOf({ job: "analyse", brief_cursor: 0 }, counts({}), 0)).toBe(0);
    // A brief for each of the first six creatives; fewer, in a batch with fewer.
    expect(progressOf({ job: "briefs", brief_cursor: 3 }, counts({ total: 50, complete: 50 }), 40)).toBe(0.5);
    expect(progressOf({ job: "briefs", brief_cursor: 2 }, counts({ total: 4, complete: 4 }), 4)).toBe(0.5);
    expect(progressOf({ job: "briefs", brief_cursor: 9 }, counts({ total: 50, complete: 50 }), 40)).toBe(1);
    // At rest it's how much of the batch has been read: all of it, part of it, or none yet.
    expect(progressOf({ job: null, brief_cursor: 6 }, counts({ total: 50, complete: 50 }), 40)).toBe(1);
    expect(progressOf({ job: null, brief_cursor: 0 }, counts({ total: 50, pending: 30, complete: 18, failed: 2 }), 12)).toBe(0.4);
    expect(progressOf({ job: null, brief_cursor: 0 }, counts({ total: 50, pending: 50 }), 0)).toBe(0);
    expect(progressOf({ job: null, brief_cursor: 0 }, counts({}), 0)).toBe(0);
  });

  it("reads how long the ads took from the ads themselves, leaving the breaks out", () => {
    // Two sittings: nine seconds apart for a while, an hour's break, then again. A failed ad was finished too.
    const read = [
      ad("a", { finished: 0 }),
      ad("b", { finished: 9 }),
      ad("c", { finished: 18, status: "failed" }),
      ad("d", { finished: 3600 + 30 }),
      ad("e", { finished: 3600 + 42 }),
      ad("waiting", { status: "pending", finished: 9999 }),
      ad("in hand", { status: "processing", finished: 9999 }),
    ];
    expect(workSeconds(read)).toBe(18 + 12);
    // In whatever order the batch holds them.
    expect(workSeconds([...read].reverse())).toBe(30);
    // A gap just short of a break counts; a break doesn't.
    expect(workSeconds([ad("a", { finished: 0 }), ad("b", { finished: BREAK_MS / 1000 - 1 })])).toBe(BREAK_MS / 1000 - 1);
    expect(workSeconds([ad("a", { finished: 0 }), ad("b", { finished: BREAK_MS / 1000 })])).toBeNull();
    // Nothing to go on: one ad, none, or ads that don't say when.
    expect(workSeconds([ad("a", { finished: 4 })])).toBeNull();
    expect(workSeconds([])).toBeNull();
    expect(workSeconds([ad("a"), ad("b")])).toBeNull();
  });

  it("starts a job's clock where this stretch of its work began", () => {
    const made = at(-600);
    // A collection is the batch's first job: it began when the batch did.
    expect(stretch({ job: "collect", log: [], created_at: made }, [])).toEqual({ from: T0 - 600_000, newest: T0 - 600_000 });
    expect(stretch({ job: null, log: [], created_at: made }, [ad("a", { finished: 5 })])).toBeNull();

    // Just started: the log says when, and nothing has been finished since.
    const log = [line(-500, "Collected 40 ads."), line(100, "Processing imported evidence.")];
    expect(stretch({ job: "analyse", log, created_at: made }, [])).toEqual({ from: T0 + 100_000, newest: T0 + 100_000 });
    // Under way: from the start in the log to the newest ad finished. What an earlier run of it finished isn't in it.
    const ads = [ad("old", { finished: 20 }), ad("a", { finished: 109 }), ad("b", { finished: 118 }), ad("c", { finished: 131 })];
    expect(stretch({ job: "analyse", log, created_at: made }, ads)).toEqual({ from: T0 + 100_000, newest: T0 + 131_000 });
    // It's the last start that counts.
    const twice = [...log, line(400, "Stopped: by you."), line(900, "Processing imported evidence.")];
    expect(stretch({ job: "analyse", log: twice, created_at: made }, [...ads, ad("d", { finished: 910 })])).toEqual({ from: T0 + 900_000, newest: T0 + 910_000 });

    // A long job: its start has left the log's eighty lines. The stretch is read back from the ads to the last break.
    const long = [ad("x", { finished: 0 }), ad("y", { finished: 8 }), ad("p", { finished: 5000 }), ad("q", { finished: 5010 }), ad("r", { finished: 5021 })];
    expect(stretch({ job: "analyse", log: [line(5015, "Analysed 4 ads.")], created_at: made }, long)).toEqual({ from: T0 + 5_000_000, newest: T0 + 5_021_000 });
    // It stalled after the start and was started again: the stretch begins at the first ad finished since.
    const stalled = [line(100, "Processing imported evidence.")];
    expect(stretch({ job: "analyse", log: stalled, created_at: made }, [ad("a", { finished: 110 }), ad("b", { finished: 2000 }), ad("c", { finished: 2009 })])).toEqual({
      from: T0 + 2_000_000,
      newest: T0 + 2_009_000,
    });
    // Neither says: no clock.
    expect(stretch({ job: "analyse", log: [], created_at: made }, [])).toBeNull();
    expect(stretch({ job: "analyse", log: "nonsense", created_at: made }, [ad("a")])).toBeNull();

    // Briefs: the log's start; the ads have nothing to say about it.
    expect(stretch({ job: "briefs", log: [...log, line(700, "Writing briefs.")], created_at: made }, ads)).toEqual({ from: T0 + 700_000, newest: T0 + 700_000 });
  });

  it("writes a length of time as the stage's clock does, then as a clock", () => {
    expect(clockText(0)).toBe("00.0s");
    expect(clockText(7.44)).toBe("07.4s");
    expect(clockText(59.94)).toBe("59.9s");
    expect(clockText(60)).toBe("01:00");
    expect(clockText(727.9)).toBe("12:07");
    expect(clockText(3599)).toBe("59:59");
    expect(clockText(3727)).toBe("1:02:07");
    expect(clockText(-5)).toBe("00.0s");
  });
});

describe("the research page moves by itself", () => {
  const view = source(`${PAGES}/ad-researcher-view.tsx`);
  const live = source(`${PAGES}/live-stage.tsx`);
  const wall = source(`${PAGES}/wall.tsx`);
  const feed = source(`${PAGES}/use-run-feed.ts`);
  const actions = source(`${PAGES}/actions.ts`);
  const engine = source("src/lib/ad-researcher/motion.ts");
  const css = source("src/app/globals.css");
  const motion = css.slice(css.indexOf("Ad Researcher — the page in motion")).replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...motion.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2].trim()] as const);

  it("with its own panels: a strip, its counters and its archive, and nothing to play, scrub or record", () => {
    expect(view).toMatch(/const \{ batch: selected, worker \} = useRunFeed\(saved\);/);
    expect(view).toContain("useLiveStage(stage, play, speed);");
    expect(view.match(/<StageStrip\b/g)).toHaveLength(1);
    expect(view).toContain("<Figure name={SUMMARY[i]} value={value} />");
    expect(view).toContain('const SUMMARY = ["ads", "creatives", "long", "cost"];');
    // The strip sits over the batch's research, and is part of the page in the clean view too.
    expect(view.indexOf("<StageStrip")).toBeLessThan(view.indexOf('aria-label="Research summary"'));
    expect(view.match(/<StageStrip[\s\S]*?\/>/)![0]).not.toContain("clean");
    // The tiles say what they are, and the conductor marks them.
    for (const hook of ["data-ad-tile=", "data-ad-id={a.id}", 'data-ad-band=""', 'data-ad-chip=""', 'data-ad-tick=""']) expect(wall).toContain(hook);
    for (const mark of ['"data-ad-play"', "dataset.play", '"data-wait"', '"--ad-played"']) expect(live).toContain(mark);
    // No control of any kind, and no stage: it is the page's own elements that move. The one canvas is where what's
    // in the air is drawn, laid over the window, and the engine's stage is never painted on it.
    for (const file of [live, feed]) expect(file).not.toMatch(/<button|<input|type="range"|onClick|\bpaint\(|MediaRecorder|captureStream|StagePlayer/);
    expect(live.match(/<canvas\b/g)).toHaveLength(1);
    expect(live).toContain('return <canvas className="ad-flights" data-ad-flights="" aria-hidden />;');
    expect(feed + view).not.toMatch(/<canvas\b/);
    expect(view.match(/<Flights \/>/g)).toHaveLength(1);
    // It never arranges anything by the look: how a mark looks in each is the stylesheet's.
    expect(live).not.toMatch(/data-ad-look|\blook\b\s*===|useLook|LOOKS/);
  });

  it("writes only where React doesn't, so the page at rest is the page as it's drawn", () => {
    // A figure, and the clock: the conductor's span is empty in what React draws, and the figure itself sits beside it.
    expect(live).toMatch(/<span className="ad-roll" data-ad-roll="" aria-hidden \/>\s*<span data-ad-rest="">\{value\}<\/span>/);
    expect(live).toMatch(/<span data-ad-roll="" aria-hidden \/>\s*<span data-ad-rest="">\{clock \?\? ""\}<\/span>/);
    expect(motion).toContain("[data-ad-roll]:not(:empty) + [data-ad-rest]");
    // A figure with words in it ("18 of 119") keeps its spaces while it turns.
    expect(motion).toMatch(/\.ad-cell \{[^}]*white-space: pre;/);
    // The line is moved through a property of its own, not the one React sets.
    expect(live).toContain('style={{ "--ad-at": at } as CSSProperties}');
    expect(motion).toContain("transform: scaleX(var(--ad-played, var(--ad-at, 1)));");
    // And when it stops, every mark comes off.
    // A bar likewise: its length is a property React sets, and the conductor grows it through another.
    expect(view).toContain('style={{ "--ad-share": p.share ?? 0 } as CSSProperties}');
    expect(motion).toContain("width: calc(var(--ad-grown, var(--ad-share, 0)) * 100%);");
    // And when it stops, every mark comes off, and nothing is left in the air.
    const rest = live.slice(live.indexOf("const rest = () => {"), live.indexOf("/** A click anywhere"));
    for (const undone of [
      'removeAttribute("data-ad-play")',
      'removeAttribute("data-play")',
      'removeAttribute("data-wait")',
      'removeProperty("--ad-played")',
      'removeProperty("--ad-grown")',
      'removeProperty("--ad-written")',
      'removeAttribute("data-writing")',
      "written.clear();",
      "letGo();",
      "flights.clear();",
      "landed.clear();",
      "sky(0);",
      "wipe(el)",
      "cancelAnimationFrame(frame)",
    ])
      expect(rest).toContain(undone);
  });

  it("at the stage's own timings", () => {
    expect([DEAL, CLOSE, ROLL]).toEqual([{ after: 0.05, within: 0.5, takes: 0.5 }, { last: 1.5, apart: 0.22, takes: 0.45 }, 0.22]);
    // The stage draws by the same three.
    expect(engine).toContain("ease(span(t, duration - CLOSE.last + order * CLOSE.apart, CLOSE.takes))");
    expect(engine).toContain("ease(span(t, DEAL.after + rnd(n + 3) * DEAL.within, DEAL.takes))");
    expect(engine).toMatch(/\.map\(\(part\) => whole\(part \* ROLL\)\)/);
    // A tile waits its own while before it's dealt, and is dealt over the stage's half second.
    expect(wall).toContain("(DEAL.after + rnd(i + 3) * DEAL.within).toFixed(2)");
    expect(motion).toMatch(/\[data-ad-play\] \[data-ad-tile\] \{\s*animation: ad-deal calc\(0\.5s \/ var\(--ad-speed, 1\)\) [^;]+ backwards;\s*animation-delay: calc\(var\(--deal, 0\) \* 1s \/ var\(--ad-speed, 1\)\);/);
    // Steps are ticked in turn as the run closes, each tick drawn over the stage's 0.45 seconds.
    expect(live).toContain("t >= RUSH_SECONDS - CLOSE.last + i * CLOSE.apart");
    expect(motion).toMatch(/\.ad-tick path \{[^}]*transition: stroke-dashoffset 0\.45s/);
    // A digit rolls over the stage's fifth of a second, and one that changes faster simply changes.
    expect(live).toContain("const ROLL_MS = ROLL * 1000;");
    expect(live).toContain("now - cell.at > ROLL_MS");
    // The playhead is the studio's run curve; a burst plays at the pace live.ts gives.
    expect(live).toContain("const share = mode === \"in\" ? rushShare(t) : 1;");
    expect(live).toContain("due += BURST.rate * dt;");
  });

  it("flies each creative to the map with the stage's own curve and trail, as each look's stage does", () => {
    const graph = source(`${PAGES}/creative-graph.tsx`);
    // Every mark on the graph says whose it is: the two kinds, and the one drawn again on top.
    expect(graph.match(/data-ad-mark=\{p\.key\}/g)).toHaveLength(4);
    // It waits until the first ad that uses it is played (or, with a job, any of its ads), flies, and lands.
    expect(live).toContain("if (mode === \"in\") here = played >= arrival.first + 1;");
    expect(live).toContain("entry.here = arrival.ads.some((id) => known.has(id));");
    for (const state of ['mark.dataset.play = entry.state = "waiting"', 'mark.dataset.play = entry.state = "flying"', 'mark.dataset.play = entry.state = "landed"']) expect(live).toContain(state);
    expect(motion).toMatch(/\[data-ad-play\] \[data-ad-mark\]:is\(\[data-play="waiting"\], \[data-play="flying"\]\) \{\s*visibility: hidden;/);
    // The flight is the engine's: its curve, its trail, its times in the air, and its ring.
    expect([FLIGHTS, LANDING]).toEqual([{ spark: 0.8, picture: 1.15, light: 0.7 }, { ring: 0.7, pop: 0.45 }]);
    expect(curveAt([0, 0], [5, 10], [10, 0], 0.5)).toEqual([5, 5]);
    for (const shared of ["curveAt(from, via, to, u)", "drawTrail(ctx, from, via, to, u,", "takes: FLIGHTS[kind]", "age >= LANDING.ring"]) expect(live).toContain(shared);
    for (const drawn of ["flight = thumbs ? FLIGHTS.picture : FLIGHTS.spark", "const FLIGHT = FLIGHTS.light", "ease(landed / LANDING.ring)", "easeOutBack(landed / LANDING.pop)", "const curve = curveAt;", "drawTrail(ctx, a, via, b, u, color, strength, back)"])
      expect(engine).toContain(drawn);
    expect(motion).toMatch(/\[data-ad-play\] \[data-ad-mark\]\[data-play="landed"\] \{\s*animation: ad-land calc\(0\.45s \/ var\(--ad-speed, 1\)\)/);
    // What flies, and where it leaves from, is each look's, said in the stylesheet: the conductor reads the two.
    const said = (look: string) => Object.fromEntries([...(motion.match(new RegExp(`\\[data-ad-look${look}\\] \\{([^}]*)\\}`))?.[1] ?? "").matchAll(/(--ad-flight[\w-]*): (\w+);/g)].map((m) => [m[1], m[2]]));
    expect(said("")).toEqual({ "--ad-flight": "spark", "--ad-flight-from": "line" });
    expect(said('="reference"')).toEqual({ "--ad-flight": "light", "--ad-flight-from": "edge" });
    expect(said('="flow"')).toEqual({ "--ad-flight": "picture" });
    expect(said('="scanner"')).toEqual({ "--ad-flight": "picture", "--ad-flight-from": "lens" });
    // Under the lens it leaves from the foot of the creative that's up close, once one is; until then, from the lit frame.
    expect(live).toContain('const picture = leaves === "lens" && lens?.seen ? part(\'[data-ad-area="ad"] [data-ad-picture]\') : null;');
    expect(live).toContain('flies: v("--ad-flight"),');
    expect(live).toContain('leaves: v("--ad-flight-from"),');
    // A creative's picture is asked for as soon as its mark is waiting, so it's there to fly, and to land with.
    expect(live).toMatch(/mark\.dataset\.play = entry\.state = "waiting";\s*\/\/[^\n]*\n\s*picture\(mark\);/);
    expect(live).toContain('ahead.referrerPolicy = "no-referrer";');
    // The colours in the air are the look's own, read from the page as it's worn.
    for (const token of ["--forest", "--forest-deep", "--ink", "--paper"]) expect(live).toContain(`v("${token}")`);
    expect(live).not.toMatch(/#[0-9a-f]{6}\b|rgb\(/i);
  });

  it("counts the map's and the patterns' figures only while they are the whole batch's", () => {
    const graph = source(`${PAGES}/creative-graph.tsx`);
    expect(view).toContain("const whole = !filtered;");
    expect(view).toContain("const counter = (name: string, value: string) => (whole ? <Figure name={name} value={value} /> : value);");
    expect(view).toContain("data-ad-bar={whole ? `row:${p.key}` : undefined}");
    expect(view).toContain("counted={whole}");
    expect(graph).toContain('{counted ? <Figure name="old" value={fmt(layout.old)} /> : fmt(layout.old)}');
    expect(graph).toContain('{counted ? <Figure name="young" value={fmt(young)} /> : fmt(young)}');
    // Each counter is asked for by its name, and one the page has nothing to say of is left as it's drawn.
    expect(live).toContain('const text = p.figure(count.dataset.adCount ?? "", played),');
    expect(live).toContain("box = text === null ? null : count.querySelector<HTMLElement>(\"[data-ad-roll]\");");
  });

  it("played in once, ended by a click or Esc, and never where less motion is asked for", () => {
    expect(live).toContain('const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;');
    expect(live).toMatch(/playIn\.current = !calm && playsIn\(/);
    expect(live).toContain('if (!calm) el.setAttribute("data-ad-play", next);');
    expect(live).toContain('window.addEventListener("click", skip, true);');
    expect(live).toContain('if (e.key === "Escape") skip();');
    // Remembered as soon as it's shown, whether it was played in or its job was watched.
    expect(live.slice(live.indexOf("const begin = "), live.indexOf("/** Where the reading has got to"))).toContain("remember();");
    // The server draws a batch that's about to be played in held back, by the same rule, until the browser wakes.
    const page = source(`${PAGES}/page.tsx`);
    expect(page).toMatch(/armed=\{\s*selected\s*\? playsIn\(selected\.run, selected\.counts\.complete, \{ clean: params\.clean === "1", played: playedFrom\(jar\.get\(PLAYED_COOKIE\)\?\.value\) \}\)\s*: false\s*\}/);
    expect(view).toContain('data-ad-armed={armed && !awake ? "" : undefined}');
    // If the browser never wakes, what was held back is let through: it's a wait, not a state. And nothing is held
    // back where less motion is asked for, since nothing will be played there.
    expect(motion).toMatch(
      /@media \(prefers-reduced-motion: no-preference\) \{\s*\[data-ad-armed\] :is\(\[data-ad-tile\], \[data-ad-count\], \[data-ad-bar\], \[data-ad-clock\], \[data-ad-track\] > i, \.ad-tick, \[data-ad-card\]\) \{\s*animation: ad-armed 0\.4s 5s backwards;\s*\}\s*\[data-ad-armed\]\[data-ad-look="scanner"\] \[data-ad-twoup\] \{\s*animation: ad-armed 0\.4s 5s backwards;\s*\}\s*\}/,
    );
    expect(motion.match(/\[data-ad-armed\]/g)).toHaveLength(2);
    // Everything stills under the app's own rule for less motion: nothing here puts a duration past it.
    expect(motion).not.toContain("!important");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{\s*animation-duration: 0\.01ms !important;/);
  });

  it("plays a finished analysis again from the start, and never starts a job", () => {
    // The same animation as the first play-in; a job that's running is followed, not replayed.
    expect(view).toContain("Play again");
    expect(view).toContain("data-ad-replay");
    expect(view).toContain("replay();");
    expect(view).toContain("const { replay, pause, status } = useLiveStage(stage, play, speed);");
    expect(view).toContain('if (e.key.toLowerCase() === "r") replay();');
    expect(view).toContain("disabled={!canReplay(run, completeAds.length)}");
    expect(view).toContain("The ads aren't collected or labelled again.");
    expect(live).toContain("again.current = () => {");
    expect(live).toContain('if (calm || !p || p.job || !p.analysed.length) return;');
    expect(live).toContain('begin("in")');
    expect(live).toContain('e.target.closest("[data-ad-replay]")');
    expect(live).toContain("return { replay, pause, status };");
    // No new collection, labelling or spend is kicked off from the button or the key.
    const research = source(`${PAGES}/ad-researcher-view.tsx`);
    const start = research.indexOf("data-ad-replay");
    const button = research.slice(start, start + 900);
    expect(button).toContain("Play again");
    for (const action of ["startRun", "refreshLinks", "collectAds", "analyzeRun", "runOffer"]) expect(button).not.toContain(action);
  });

  it("shows where the reading has got to as each look's stage does, by the stylesheet alone", () => {
    // Every look answers for the band: a line across the feeds, the edge in Light, the lit frame under the lens.
    const band = rules.filter(([selector]) => selector.includes("[data-ad-band]") || selector.includes('[data-play="reading"]'));
    for (const l of LOOKS) expect(band.some(([selector]) => selector.includes(`[data-ad-look="${l.key}"]`)), l.key).toBe(true);
    expect(motion).toContain('[data-ad-play]:not([data-ad-look="scanner"]) [data-ad-band][data-on]');
    // The marks only restyle a tile; none of them moves a panel or takes one away.
    for (const [selector, body] of rules) {
      expect(body, selector).not.toMatch(/grid-template|grid-area/);
      if (/display:\s*none/.test(body)) expect(["[data-ad-chip]", "[data-ad-band]", ".ad-flights"]).toContain(selector);
    }
    // Colours are the tokens, or the lime written out where it has to be see-through.
    for (const [selector, body] of rules) {
      expect(body, selector).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      for (const colour of body.match(/rgb\([^)]*\)/g) ?? []) expect(colour, selector).toMatch(/^rgb\(127 255 0 \/ 0(\.\d+)?\)$/);
    }
  });

  it("writes each card out in its turn, at the pace its look's stage writes", () => {
    const panel = source(`${PAGES}/findings-panel.tsx`);
    // A card says what it is, and its headline is a line the conductor can write: the patterns found, and the briefs.
    expect(panel).toContain("data-ad-card={`finding:${f.dimension}`}");
    expect(panel).toContain("data-ad-card={`brief:${b.key}`}");
    expect(panel.match(/data-ad-headline=""/g)).toHaveLength(2);
    expect(panel).toContain("<Typed text={f.heading} block />");
    expect(panel).toContain("<Typed text={`“${b.hook}”`} block />");
    expect(view).toContain("const cardNames = useMemo(() => [...findings.map((f) => `finding:${f.dimension}`), ...allBriefs.map((b) => `brief:${b.key}`)], [findings, allBriefs]);");
    expect(view).toContain("cards: cardNames,");
    // A line is the page's own text, with a span beside it that only the conductor writes in.
    expect(live).toMatch(/<span data-ad-typed=\{block \? "block" : ""\}>\s*<span data-ad-roll="" aria-hidden \/>\s*<span data-ad-rest="">\{text\}<\/span>\s*<\/span>/);
    // One that may run over several lines keeps its room while it's written, so nothing under it moves.
    expect(motion).toMatch(/\[data-ad-typed="block"\] > \[data-ad-roll\]:not\(:empty\) \+ \[data-ad-rest\] \{[^}]*position: static;[^}]*opacity: 0;/);
    expect(motion).toMatch(/\[data-ad-typed="block"\] > \[data-ad-roll\] \{\s*position: absolute;\s*inset: 0;[^}]*pointer-events: none;/);

    // The stage's own pace: the dark stages write at one, the light stage at another, and the stage draws by both.
    expect([TYPING, WRITING]).toEqual([
      34,
      { stage: { rises: 0.45, waits: 0.25, typing: 34, fills: 0.5, apart: 0.12 }, light: { rises: 0.4, waits: 0.15, typing: 60, fills: 0.6, apart: 0.12 } },
    ]);
    for (const drawn of [
      "const arrived = ease(age / WRITING.stage.rises);",
      "written = clamp((age - WRITING.stage.waits) * WRITING.stage.typing, 0, hook.length),",
      "ease((scored - j * WRITING.stage.apart) / WRITING.stage.fills)",
      "arrived = ease(age / WRITING.light.rises),",
      "letters = clamp((age - WRITING.light.waits) * WRITING.light.typing, 0, copy[k].length),",
      "ease((age - 0.3 - j * WRITING.light.apart) / WRITING.light.fills)",
    ])
      expect(engine).toContain(drawn);
    // Which of the two is each look's, said in the stylesheet; the conductor reads it.
    const said = (look: string) => Object.fromEntries([...motion.matchAll(new RegExp(`\\[data-ad-look${look}\\] \\{([^}]*)\\}`, "g"))].flatMap((m) => [...m[1].matchAll(/(--ad-(?:writing|caret|lens)): ([^;]+);/g)].map((p) => [p[1], p[2]])));
    expect(said("")).toEqual({ "--ad-writing": "stage", "--ad-caret": "var(--forest)" });
    expect(said('="reference"')).toEqual({ "--ad-writing": "light", "--ad-caret": "var(--ink)" });
    expect(live).toContain('const pace = WRITING[says().light ? "light" : "stage"];');
    expect(live).toContain('light: v("--ad-writing") === "light",');
    expect(live).toContain("typed = Math.max(0, Math.min(letters.length, Math.floor((age - pace.waits) * pace.typing)));");
    // It waits, rises, is written, and then it's written: the stylesheet's times and distances are the stage's.
    for (const state of ['card.dataset.play = "waiting"', 'card.dataset.play = "writing"', 'card.dataset.play = "written"']) expect(live).toContain(state);
    expect(motion).toMatch(/\[data-ad-play\] \[data-ad-card\] \{\s*transition:\s*opacity 0\.45s [^,]+\([^)]*\),\s*transform 0\.45s /);
    expect(motion).toMatch(/\[data-ad-look="reference"\]\[data-ad-play\] \[data-ad-card\] \{\s*transition-duration: 0\.4s;/);
    expect(motion).toMatch(/\[data-ad-play\] \[data-ad-card\]\[data-play="waiting"\] \{\s*opacity: 0;\s*transform: translateY\(18px\);/);
    expect(motion).toMatch(/\[data-ad-look="reference"\]\[data-ad-play\] \[data-ad-card\]\[data-play="waiting"\] \{\s*transform: translateY\(22px\);/);
    expect(engine).toContain("(1 - arrived) * 18,");
    expect(engine).toContain("(1 - arrived) * 22,");
    // Its scores fill once it's written, each a moment after the one before (on the light stage, as it arrives).
    expect(panel).toContain('style={{ width: `${Math.max(0, Math.min(100, v))}%`, "--i": j } as CSSProperties}');
    expect(motion).toMatch(/\[data-ad-play\] \[data-ad-card\]\[data-play="written"\] \[data-ad-score\] \{\s*animation: ad-fill 0\.5s [^;]+ backwards;\s*animation-delay: calc\(var\(--i, 0\) \* 0\.12s\);/);
    expect(motion).toMatch(/\[data-ad-look="reference"\]\[data-ad-play\] \[data-ad-card\]:is\(\[data-play="writing"\], \[data-play="written"\]\) \[data-ad-score\] \{\s*animation: ad-fill 0\.6s [^;]+ backwards;\s*animation-delay: calc\(0\.3s \+ var\(--i, 0\) \* 0\.12s\);/);
    // The caret is the stage's: on and off 3.2 times a second.
    expect(engine).toContain("if (Math.floor(t * 3.2) % 2 === 0)");
    expect(motion).toMatch(/\[data-ad-typed\]\[data-writing\] > \[data-ad-roll\]::after \{[^}]*animation: ad-caret 0\.625s steps\(1\) infinite;/);
    expect(2 / 3.2).toBe(0.625);

    // Played in, the cards on screen as the run opens each have their moment in it, and one further down the page
    // is written when the reader gets to it; with a job, only a card the job brings is written.
    expect(live).toContain('if (mode === "in" && !slots) slots = all.filter(onScreen).map((card) => card.dataset.adCard ?? "");');
    expect(live).toContain('const due = mode === "in" ? t >= (slot < 0 ? cardBorn(0, 1) : cardBorn(slot, slots!.length)) : p.cards.includes(key) && !had.has(key);');
    // A card is the page's own if the page has held it with no job running; any other was brought by a job, even
    // one that got there before the page saw the job.
    expect(live).toContain("had = new Set(first.cards),");
    expect(live).toContain("if (!latest.current?.job) had = new Set(latest.current?.cards);");
    expect(live).toContain('if (mode === "rest" && p && !p.job) for (const key of p.cards) had.add(key);');
    expect(live).toMatch(/useLayoutEffect\(\(\) => \{\s*latest\.current = play;\s*conductor\.current\?\.note\(\);\s*\}\);/);
    // It waits until it's on screen, so it's seen being written, and for the one before it to have begun.
    expect(live).toContain("return top < window.innerHeight - 24 && top + b.h > 0;");
    expect(live).toContain('if (!seen || card.dataset.play !== "waiting" || now - lastCard < CARD_GAP * 1000) {');
    // A job that has ended isn't let go of while a card is still being written, a creative is in the air, or the
    // lens has only just taken one.
    expect(live).toContain("const settling = flights.size > 0 || landed.size > 0 || writing || (lens !== null && now - lens.at < lens.each * 1000);");
    expect(live).toContain("return busy || now - lastWritten < SETTLES_MS;");
    expect(live).toContain('if (mode === "live" && !p.job && !queue.length && !settling) return rest();');
    // A batch about to be played in is drawn by the server with its cards held back, like the rest.
    expect(motion).toContain(".ad-tick, [data-ad-card]) {");
  });

  it("reads a creative up close under the lens: its labels written one after another, with the stage's boxes on it for show", () => {
    const detail = source(`${PAGES}/ad-detail.tsx`);
    // Only Under the lens has a lens, and that is said in the stylesheet: the conductor asks, and never names a look.
    expect([...motion.matchAll(/--ad-lens: on;/g)]).toHaveLength(1);
    expect(motion).toMatch(/\[data-ad-look="scanner"\] \{\s*--ad-lens: on;\s*\}/);
    expect(live).toContain("if (!says().lens) {");
    expect(live).toContain('lens: v("--ad-lens") === "on",');
    // The page shows the ad the lens asks for in its own panel, as it would one the reader picked; not once the
    // reader has taken the page over. When the lens lets go, the ad it had stays picked, so nothing jumps.
    expect(view).toContain("(lensId && !theirs ? subset.find((a) => a.id === lensId) : undefined) ??");
    expect(view).toContain("if (theirs || filtered) return false;");
    expect(view).toContain("if (lensAd.current && !theirs) setSelectedId(lensAd.current);");
    expect(detail).toContain('<div className={twoUp} data-ad-twoup="" data-ad-shown={ad.id}>');
    expect(live).toContain("if (!panel || !p.show(id)) return letGo();");
    expect(live).toContain("if (!shown || shown.dataset.adShown !== taken.id) {");
    // Played in, a whole number of creatives are read up close, each the one being read as its turn starts; with a
    // job, the last creative of each burst is.
    expect(live).toContain("const { turns, each } = lensTurns(),");
    expect(live).toContain("if (id && id !== lens?.id) take(p, id, started + on * each * 1000, each, reading);");
    expect(live).toContain("justRead = lastPlayed;");
    // Its labels: each a line the conductor writes, with how sure Jev is of it, and a blank where one is to come.
    expect(detail).toContain("data-ad-label={k}");
    // (The blanks are the stage's own seven lengths.)
    expect(detail).toContain(`const BLANKS = [${[0, 1, 2, 3, 4, 5, 6].map((i) => Math.round(54 + rnd(i) * 40)).join(", ")}];`);
    expect(detail).toContain("<Typed text={title(v?.value)} />");
    expect(detail).toContain('style={{ "--ad-share": sure !== null ? sure / 100 : 0 } as CSSProperties}');
    expect(motion).toMatch(/\.ad-sure \{\s*transform: scaleX\(var\(--ad-share, 0\)\);/);
    expect(motion).toMatch(/\[data-ad-lens\] \.ad-sure \{\s*transform: scaleX\(calc\(var\(--ad-share, 0\) \* var\(--ad-sure, 0\)\)\);/);
    expect(motion).toMatch(/\[data-ad-lens\] \[data-ad-label\]:not\(\[data-play\]\) \[data-ad-typed\] \{\s*visibility: hidden;/);
    // Written at the stage's timings: when each starts, how fast, and how long its sureness takes to fill.
    expect(LENS).toEqual({ each: 2.8, opens: 0.14, apart: 0.085, sure: 0.45, drops: 0.3, reads: 0.1, sweeps: 0.62 });
    expect(live).toContain("age = since - (LENS.opens + i * LENS.apart) * taken.each;");
    expect(live).toContain("const typed = Math.min(letters.length, Math.floor(age * TYPING));");
    expect(live).toContain("const sure = ease((age - letters.length / TYPING) / LENS.sure);");
    for (const drawn of [
      "const count = Math.max(1, Math.round(duration / LENS.each)),",
      "since = (q - LENS.opens - i * LENS.apart) * every,",
      "sure = ease((since - value.length / TYPING) / LENS.sure),",
      "const drop = 1 - span(q, 0.02, LENS.drops);",
      "const sweep = lensSweep(q),",
    ])
      expect(engine).toContain(drawn);
    // The frame it took drops into the lens, and the line reads down the creative, as long as on the stage.
    expect(live).toContain("lens?.seen && lens.tile?.isConnected ? 1 - clamp(((now - lens.at) / 1000 / lens.each - 0.02) / LENS.drops) : 0;");
    // The line starts a moment into the turn, and has read the whole creative well before the turn is over. The
    // lens's line is its own, moved by the conductor as the stage's moves, with the stage's wash on what it has just
    // passed; the look's own line (it reads down an ad once whenever one is picked) stands aside meanwhile.
    expect([lensSweep(0), lensSweep(LENS.reads), lensSweep(LENS.reads + LENS.sweeps), lensSweep(1)]).toEqual([0, 0, 1, 1]);
    expect(lensSweep(LENS.reads + LENS.sweeps / 2)).toBeCloseTo(0.5, 10);
    expect(live).toContain("const q = clamp(since / taken.each),");
    expect(live).toContain('put(beam, "--ad-beam", sweep.toFixed(4));');
    expect(live).toContain('put(beam, "--ad-beaming", q > LENS.reads && sweep < 1 ? "1" : "0");');
    expect(engine).toContain("beaming = q > LENS.reads && sweep < 1;");
    expect(motion).toMatch(/\[data-ad-lens\] \[data-ad-picture="picked"\]::after \{\s*visibility: hidden;\s*\}/);
    expect(motion).toMatch(
      new RegExp(
        `\\[data-ad-beam\\] \\{[^}]*top: calc\\(var\\(--ad-beam, 0\\) \\* 100% - ${NOTICING.wash + 1}px\\);\\s*height: ${NOTICING.wash + 2}px;\\s*background: linear-gradient\\(to bottom, rgb\\(127 255 0 \\/ 0\\), rgb\\(127 255 0 \\/ 0\\.22\\) ${NOTICING.wash}px, var\\(--forest\\) ${NOTICING.wash}px\\);\\s*opacity: var\\(--ad-beaming, 0\\);`,
      ),
    );
    expect(engine).toContain("wash.addColorStop(1, withAlpha(D.accent, 0.22));");
    expect(engine).toContain("rect(heroX, sy - NOTICING.wash, heroW, NOTICING.wash, wash);");

    // The boxes: what the lens "notices" as its line passes. They are the stage's own three places, drawn where and
    // when the stage draws them, and they're for show: the same three on every creative.
    expect(NOTICED).toEqual([
      { name: "HOOK", x: 0.08, y: 0.07, w: 0.6, h: 0.2 },
      { name: "SUBJECT", x: 0.2, y: 0.36, w: 0.62, h: 0.34 },
      { name: "CTA", x: 0.1, y: 0.79, w: 0.5, h: 0.13 },
    ]);
    expect(NOTICING).toEqual({ nudge: 0.08, comes: 0.1, goes: 0.93, over: 0.07, arm: 11, from: 8, wash: 70 });
    // The stage draws by the same places and the same sums, and has no list of its own any more.
    for (const drawn of ["const jitter = noticedNudge(picked, i),", "seen = noticedAt(region, q);", "const c = NOTICING.arm,", "g = (1 - seen) * NOTICING.from;"]) expect(engine).toContain(drawn);
    expect(engine.match(/const NOTICED = /g)).toHaveLength(1);
    // A place isn't there until the line passes its middle, and is whole a tenth of the sweep later. They come up
    // in order down the creative, stay while it's read, and go together as the turn ends.
    const moments = Array.from({ length: 1001 }, (_, i) => i / 1000);
    const first = NOTICED.map((place) => moments.find((q) => noticedAt(place, q) > 0)!);
    NOTICED.forEach((place, i) => {
      expect(lensSweep(first[i])).toBeGreaterThan(place.y + place.h / 2);
      expect(lensSweep(first[i] - 0.001)).toBeLessThanOrEqual(place.y + place.h / 2);
      expect(noticedAt(place, moments.find((q) => lensSweep(q) >= place.y + place.h / 2 + NOTICING.comes)!)).toBe(1);
      expect([noticedAt(place, LENS.reads / 2), noticedAt(place, 0.9)]).toEqual([0, 1]);
      expect(noticedAt(place, 1)).toBeCloseTo(0, 10);
      expect(noticedAt(place, NOTICING.goes + NOTICING.over / 2)).toBeCloseTo(0.5, 10);
      // …and it stays inside the picture however it's nudged.
      expect(place.x - NOTICING.nudge / 2).toBeGreaterThan(0);
      expect(place.x + place.w + NOTICING.nudge / 2).toBeLessThan(1);
      expect(place.y + place.h).toBeLessThan(1);
    });
    expect(first).toEqual([...first].sort((a, b) => a - b));
    expect(new Set(first).size).toBe(3);
    for (let creative = 0; creative < 200; creative++) for (let i = 0; i < 3; i++) expect(Math.abs(noticedNudge(creative, i))).toBeLessThanOrEqual(NOTICING.nudge / 2);
    expect(noticedNudge(3, 0)).not.toBe(noticedNudge(4, 0));
    expect(noticedNudge(3, 0)).toBe((rnd(3 * 7) - 0.5) * 0.08);

    // On the page they're the page's own elements over the creative (not drawn on the canvas over the window), the
    // stage's places and names as they are. Nothing of the ad goes into them: they take no ad and no label, and
    // they're kept from screen readers, since they say nothing about the creative.
    expect(detail).toMatch(/<div key=\{ad\.id\} className=\{picture\} data-ad-picture="picked">\s*<Art ad=\{ad\} \/>\s*\{\/\*[^*]*\*\/\}\s*<LensMarks \/>\s*<\/div>/);
    const marks = live.slice(live.indexOf("export function LensMarks() {"), live.indexOf("export function Flights() {"));
    expect(marks).toContain('<i data-ad-beam="" aria-hidden />');
    expect(marks).toMatch(
      /\{NOTICED\.map\(\(place\) => \(\s*<i\s+key=\{place\.name\}\s+data-ad-noticed=\{place\.name\}\s+aria-hidden\s+style=\{\{ "--x": place\.x, "--y": place\.y, "--w": place\.w, "--h": place\.h \} as CSSProperties\}\s*>\s*<b className="bg-forest text-ink">\{place\.name\}<\/b>/,
    );
    expect(marks).toMatch(/^export function LensMarks\(\) \{/);
    expect(marks.slice(0, marks.indexOf("/**"))).not.toMatch(/\bad\.|\{ad\b|labels?\b|props/);
    expect(live.match(/strokeRect/g)).toHaveLength(1);
    // Each shows as much as the stage shows it at that moment, nudged as the stage nudges it for that creative.
    expect(live).toContain('put(place, "--ad-seen", noticedAt(NOTICED[i % NOTICED.length], q).toFixed(3));');
    expect(live).toContain('put(place, "--ad-nudge", noticedNudge(taken.number, i).toFixed(4));');
    expect(live).toContain("number: Math.max(0, p.analysed.indexOf(id)) };");
    // Drawn as the stage draws it: where it is as shares of the picture, four corners closing in, its name on a
    // lime tag at its corner. Out of sight unless the conductor shows it.
    expect(motion).toMatch(
      /\[data-ad-noticed\] \{\s*position: absolute;\s*left: calc\(\(var\(--x\) \+ var\(--ad-nudge, 0\)\) \* 100%\);\s*top: calc\(var\(--y\) \* 100%\);\s*width: calc\(var\(--w\) \* 100%\);\s*height: calc\(var\(--h\) \* 100%\);\s*opacity: var\(--ad-seen, 0\);/,
    );
    // …and not there at all unless the lens is on: its name isn't to be found on the page at rest, or copied off it.
    expect(motion).toMatch(/\[data-ad-noticed\] \{[^}]*visibility: hidden;\s*user-select: none;\s*\}\s*\[data-ad-lens\] \[data-ad-noticed\] \{\s*visibility: visible;\s*\}/);
    expect(motion).toMatch(new RegExp(`\\[data-ad-noticed\\]::before \\{[^}]*inset: calc\\(\\(1 - var\\(--ad-seen, 0\\)\\) \\* -${NOTICING.from}px - 0\\.75px\\);[^}]*top left \\/ ${NOTICING.arm}px 1\\.5px no-repeat`));
    expect(motion.match(new RegExp(`\\/ (?:${NOTICING.arm}px 1\\.5px|1\\.5px ${NOTICING.arm}px) no-repeat`, "g"))).toHaveLength(8);
    expect(engine).toContain("ctx.lineWidth = 1.5;");
    expect(motion).toMatch(/\[data-ad-noticed\] > b \{[^}]*top: -9px;[^}]*height: 17px;[^}]*padding: 0 6px;[^}]*border-radius: 4px;[^}]*font: 600 9px\/17px/);
    expect(engine).toContain("box(bx, byy - 9, tag, 17, 4, D.accent);");
    expect(engine).toContain("text(region.name, bx + 6, byy + 3, 9, theme.ink, 600, true);");
    // The lens lets go when the page stops, and what it wrote comes off with it.
    const gone = live.slice(live.indexOf("const letGo = () => {"), live.indexOf("/** The lens takes a creative"));
    for (const undone of ['removeAttribute("data-ad-lens")', "blank(panel);", "latest.current?.show(null);", "lens = null;"]) expect(gone).toContain(undone);
    const blank = live.slice(live.indexOf("const blank = ("), live.indexOf("/** The lens lets go"));
    for (const undone of ['removeAttribute("data-play")', 'removeProperty("--ad-sure")', 'removeAttribute("data-done")', '["--ad-beam", "--ad-beaming", "--ad-seen", "--ad-nudge"]', "mark.style.removeProperty(property);"])
      expect(blank).toContain(undone);
  });

  it("follows a job through one question, asked every couple of seconds while it runs", () => {
    expect(feed).toContain("const out = await runFeed(saved.run.id, cursor).catch(() => null);");
    // Asking that keeps failing is spaced out, up to half a minute, and never given up.
    expect(feed).toContain("timer = setTimeout(ask, Math.min(SLOWEST_MS, EVERY_MS * 2 ** Math.min(missed, 6)));");
    expect(feed).toContain("if (!saved || !job) return;");
    expect(feed).toContain("cursor = newestChange(saved.ads, saved.run.created_at)");
    // When the job ends, the page is drawn again from the database.
    expect(feed).toMatch(/if \(!out\.run\.job\) \{\s*router\.refresh\(\);\s*return;/);
    // The question takes nothing but a time for one, and reads. (Locally there's no sign-in: one person, one computer.)
    const asked = actions.slice(actions.indexOf("export async function runFeed("), actions.indexOf("export async function stopRun("));
    expect(asked).toMatch(/^export async function runFeed\(runId: string, since: string\): Promise<LabResult<RunFeed>> \{\s*const db = await createClient\(\);/);
    expect(asked).toContain("const from = STAMP.test(since) ? since : new Date(0).toISOString();");
    expect(asked).not.toMatch(/\.(insert|update|delete|upsert)\(/);
    expect(asked).toContain('.gt("updated_at", from)');
    // Nothing else on the page asks after a job any more.
    expect(source(`${PAGES}/workflow.tsx`)).not.toMatch(/runProgress|runFeed|setInterval|setTimeout\(ask/);
    expect(actions).not.toContain("runProgress");
  });
});
