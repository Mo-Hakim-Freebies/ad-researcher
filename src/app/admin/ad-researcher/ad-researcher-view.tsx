"use client";

/**
 * Ad Researcher's page. Pick a creator's batch of ads, bring more in, and read
 * what stays live: the ads, the graph of how long each creative has run, the
 * patterns worth testing, the examples behind them and the briefs. Everything
 * on it is the batch's own: before there is one, the page says how to start.
 *
 * It has no player: the recording studio's stage, with its play, scrub and
 * record controls, is the studio's alone. What moves here is the page itself
 * (live-stage.tsx): a batch is played in as it's opened, and a job is followed
 * as it works, on the page's own strip, counters, archive, map and cards.
 * Play again, and the R key, play that finished animation from the start; they
 * never collect, label or spend. Light and Dark, next to Export, wear the Light
 * look or the last dark look, without replacing the look picker above.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ageDays, families, summarize, tenseOf, title, type LabAd } from "@/lib/ad-researcher/core";
import { researchFindings } from "@/lib/ad-researcher/findings";
import { OLD_DAYS } from "@/lib/ad-researcher/graph";
import { expiredAds, expirySpan } from "@/lib/ad-researcher/links";
import { arrivals, canReplay, clockText, figuresAt, jobAt, pipeline, progressOf, shareAt, shares, stateWord, stretch, tally, workSeconds } from "@/lib/ad-researcher/live";
import { STAGE_PICTURES, type Look } from "@/lib/ad-researcher/motion";
import { runOffer } from "@/lib/ad-researcher/offer";
import { batchMoment, canCollectAgain, spent, whichAds } from "@/lib/ad-researcher/pages";
import { runWords } from "@/lib/ad-researcher/words";
import { Button, CardTitle, Chip, MicroLabel } from "@/components/ui";
import { deleteRun } from "./actions";
import { Detail, Inspector } from "./ad-detail";
import { dayOf, fmt, label, panelCls, quietButton, thumbUrl, useAwake } from "./art";
import { CreativeGraph } from "./creative-graph";
import { CreatorPicture, Creators, type LabCreator } from "./creators";
import { Briefs, Examples, Findings, type ExampleState, type ShownBrief } from "./findings-panel";
import { Figure, Flights, StageStrip, useLiveStage, type Play } from "./live-stage";
import { LightDark } from "./light-dark";
import { SpeedControl, useSpeed } from "./speed-control";
import { LookPicker } from "./look-picker";
import { useLook } from "./use-look";
import { useRunFeed, type Batch } from "./use-run-feed";
import { Wall, archivePage } from "./wall";
import { AnalyzeButton, BriefForm, CollectAgain, CollectPanel, ExpiredLinks, ImportPanel, RunStatus, Setup, type LabConnections } from "./workflow";
import { cn } from "@/lib/utils";

export type { LabConnections } from "./workflow";

const selectCls = "rounded-field border border-line bg-paper px-2.5 py-1.5 text-[13px] text-ink";
const NO_EXAMPLES: ExampleState = { dimension: "format", key: null, offset: 0, adId: null, olderOnly: false };
/** The summary's four counters, by the names the page's conductor knows them by, in the order they're shown. */
const SUMMARY = ["ads", "creatives", "long", "cost"];
/**
 * How long the archive waits before it turns to the page a job has moved on to: long enough for the ads the job
 * finished last on this one to be read (live-stage.tsx plays them at once when a page is done).
 */
const TURN_MS = 2600;

export function AdResearcherView({
  creators,
  selected: saved,
  connections,
  look: renderedLook,
  initialPanel,
  initialClean = false,
  armed = false,
  now,
  demo = false,
  example = false,
}: {
  /** Every batch, newest first, as the creator it belongs to. */
  creators: LabCreator[];
  /** The batch on the page, as the database had it when the page was drawn. None only when there are no batches at all. */
  selected: Batch | null;
  connections: LabConnections;
  /** The remembered look, as the server found it: picked with the look picker, here or in the recording studio. */
  look: Look;
  initialPanel: "import" | "collect" | null;
  /** ?clean=1: open with the controls hidden, ready to record. */
  initialClean?: boolean;
  /**
   * The batch is about to be played in (live.ts, `playsIn`), so the server drew what will be played held back: nothing
   * of the finished page shows first, to be taken away again when the browser wakes.
   */
  armed?: boolean;
  /** The time the page was drawn at, in milliseconds: what "has this link run out" is asked against, here and on the server alike. */
  now: number;
  /** The batch on the page is the built-in demo: a fictional brand, its ads and labels made up. */
  demo?: boolean;
  /** The batch on the page is a built-in example of real public ads (Alex Hormozi's), shown as an example only. */
  example?: boolean;
}) {
  const router = useRouter();
  const look = useLook(renderedLook);
  // The batch's own time of day is the reader's, so it waits for the browser.
  const awake = useAwake();
  // The batch as it stands: while a job runs, what it has done since the page was drawn is put into it.
  const { batch: selected, worker } = useRunFeed(saved);
  const run = selected?.run ?? null;
  const runAds = useMemo(() => selected?.ads ?? [], [selected]);
  const completeAds = useMemo(() => runAds.filter((a) => a.status === "complete"), [runAds]);
  const busy = Boolean(run?.job);

  const [panel, setPanel] = useState<"import" | "collect" | null>(initialPanel);
  // C hides the controls for a screen recording; ?clean=1 opens that way.
  const [clean, setClean] = useState(initialClean);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((m: string) => {
    setToast(m);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 7000);
  }, []);

  const creator = run ? (creators.find((c) => c.id === run.id) ?? null) : null;

  // One picture for each prepared ad, in the batch's order: what the look picker paints its previews from.
  const stagePictures = useMemo(
    () => runAds.flatMap((a) => (a.imageUrl?.startsWith("/api/ad-researcher/frame/") ? [a.imageUrl] : [])).slice(0, STAGE_PICTURES),
    [runAds],
  );

  const [filters, setFilters] = useState({ format: "", hook: "", dimension: "format", pattern: null as string | null });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Under the lens, the page's conductor asks for the ad being read to be the one that's up close (live-stage.tsx).
  const [lensId, setLensId] = useState<string | null>(null);
  const lensAd = useRef<string | null>(null);
  const [wallOffset, setWallOffset] = useState(0);
  // The archive follows a job, showing the page it's on, until the reader turns it, picks an ad or filters: from then
  // on the page is theirs. It stays theirs while the last of that job is played out, and until another job starts.
  // (`stint` counts the jobs this page has seen start; `leftAlone` is the one the reader took the page over in.)
  const jobKey = run?.job ? `${run.id}:${run.job}` : null;
  const [stint, setStint] = useState({ job: jobKey, n: jobKey ? 1 : 0 });
  if (stint.job !== jobKey) setStint({ job: jobKey, n: jobKey ? stint.n + 1 : stint.n });
  const [leftAlone, setLeftAlone] = useState<number | null>(null);
  const theirs = stint.n > 0 && leftAlone === stint.n;
  const leave = useCallback(() => {
    setLeftAlone(stint.n);
    // The ad the lens had up close stays the one that's picked, so the panel doesn't jump as the reader takes over.
    if (lensAd.current) setSelectedId(lensAd.current);
  }, [stint.n]);
  const [examples, setExamplesState] = useState<ExampleState>(NO_EXAMPLES);
  const setExamples = useCallback((next: Partial<ExampleState>) => setExamplesState((s) => ({ ...s, ...next })), []);
  const [detailId, setDetailId] = useState<string | null>(null);

  /* the clean view: kept in the address, and the app's own bar hides too */
  useEffect(() => {
    document.documentElement.toggleAttribute("data-clean-view", clean);
    const url = new URL(window.location.href);
    if (clean) url.searchParams.set("clean", "1");
    else url.searchParams.delete("clean");
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    return () => document.documentElement.removeAttribute("data-clean-view");
  }, [clean]);

  /* ————— what's on screen ————— */
  const shown = completeAds;
  const allAds = runAds;

  const toolbarSelected = useCallback(
    (ads: LabAd[]) =>
      ads.filter((a) => (!filters.format || label(a, "format") === filters.format) && (!filters.hook || label(a, "hook") === filters.hook)),
    [filters.format, filters.hook],
  );
  const select = useCallback(
    (ads: LabAd[]) => toolbarSelected(ads).filter((a) => !filters.pattern || label(a, filters.dimension) === filters.pattern),
    [toolbarSelected, filters.pattern, filters.dimension],
  );
  const subset = useMemo(() => select(shown), [select, shown]);
  const toolbar = useMemo(() => toolbarSelected(shown), [toolbarSelected, shown]);
  const wallAll = useMemo(() => select(allAds), [select, allAds]);
  const filtered = Boolean(filters.format || filters.hook || filters.pattern);

  const filterValues = useMemo(() => {
    const complete = allAds.filter((a) => a.status === "complete");
    return Object.fromEntries(
      ["format", "hook"].map((k) => [k, [...new Set(complete.map((a) => label(a, k)))].sort()]),
    ) as Record<"format" | "hook", string[]>;
  }, [allAds]);

  // How the batch is spoken of: in the past once it holds stopped ads, which count by how long they ran. It's the
  // whole batch's, so every panel says the same whatever the filters leave.
  const tense = useMemo(() => tenseOf(runAds), [runAds]);
  const words = runWords(tense);
  const findings = useMemo(() => researchFindings(shown, tense), [shown, tense]);
  const patterns = useMemo(() => summarize(toolbar, filters.dimension).slice(0, 6), [toolbar, filters.dimension]);
  const groups = useMemo(() => families(shown), [shown]);
  const longRunning = useMemo(() => groups.filter((g) => g.age !== null && g.age >= OLD_DAYS).length, [groups]);

  const savedBriefs = selected?.briefs;
  const allBriefs: ShownBrief[] = useMemo(() => (savedBriefs ?? []).map((b) => ({ ...b, key: b.id })), [savedBriefs]);
  const briefs = useMemo(() => {
    const ids = new Set(subset.map((a) => a.id));
    return allBriefs.filter((b) => b.sourceIds.some((id) => ids.has(id)));
  }, [allBriefs, subset]);

  /** The lens asks for an ad to be up close, or (null) lets go of the one it had. Not once the reader has the page. */
  const show = useCallback(
    (id: string | null) => {
      if (id === null) {
        // The ad it had stays picked, so nothing jumps; unless the reader has picked since.
        if (lensAd.current && !theirs) setSelectedId(lensAd.current);
        lensAd.current = null;
        setLensId(null);
        return true;
      }
      if (theirs || filtered) return false;
      lensAd.current = id;
      setLensId(id);
      return true;
    },
    [theirs, filtered],
  );

  const inspected = useMemo(() => {
    return (
      (lensId && !theirs ? subset.find((a) => a.id === lensId) : undefined) ??
      subset.find((a) => a.id === selectedId) ??
      subset.find((a) => label(a, "format") === "comparison" && (ageDays(a) ?? 0) >= OLD_DAYS) ??
      subset[0] ??
      null
    );
  }, [subset, selectedId, lensId, theirs]);

  const clearFilters = () => {
    setFilters((f) => ({ ...f, format: "", hook: "", pattern: null }));
    setSelectedId(null);
    setWallOffset(0);
    setExamplesState(NO_EXAMPLES);
  };

  const explore = (dimension: string, key: string, adId?: string) => {
    leave();
    setExamplesState({ ...NO_EXAMPLES, dimension, key, adId: adId ?? null });
    setFilters({ format: "", hook: "", dimension, pattern: key || null });
    setSelectedId(adId ?? null);
    // The archive is about to show only this pattern: open it on the page the picked ad will be on.
    const at = adId ? allAds.filter((a) => !key || label(a, dimension) === key).findIndex((a) => a.id === adId) : -1;
    setWallOffset(at >= 0 ? archivePage(at) : 0);
    requestAnimationFrame(() => document.getElementById("pattern-examples")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  // While a batch is being opened, the row of creators already shows the one that was clicked.
  const [opening, startNav] = useTransition();
  const open = (id: string) => startNav(() => router.push(`/admin/ad-researcher?run=${id}`));
  /** Pick an ad from somewhere other than the archive, and turn the archive to the page it's on. */
  const pick = (id: string) => {
    leave();
    setSelectedId(id);
    const at = wallAll.findIndex((a) => a.id === id);
    if (at >= 0) setWallOffset(archivePage(at));
  };

  // The two ways a panel picks an ad or opens a pattern, as one function each that never changes, so the panels that
  // are given them aren't drawn again when the page is (findings-panel.tsx).
  const actions = useRef({ explore, pick });
  useLayoutEffect(() => {
    actions.current = { explore, pick };
  });
  const onExplore = useCallback((dimension: string, key: string, adId?: string) => actions.current.explore(dimension, key, adId), []);
  const onPick = useCallback((id: string) => actions.current.pick(id), []);

  /* ————— following a job: the archive shows the page the job is on ————— */
  const reading = useMemo(() => jobAt(run?.job ?? null, runAds), [run?.job, runAds]);
  const jobPage = jobKey !== null && !theirs && !filtered && reading !== null ? archivePage(reading) : null;
  const turnedFor = useRef<string | null>(null);
  useEffect(() => {
    if (jobPage === null) return;
    // It goes to the job's page at once when a job starts or the page is opened on one. After that it turns a
    // moment after the job has moved on, so the ads it finished last are seen being read.
    const first = turnedFor.current !== jobKey;
    if (jobPage === archivePage(wallOffset)) {
      turnedFor.current = jobKey;
      return;
    }
    const timer = setTimeout(
      () => {
        turnedFor.current = jobKey;
        setWallOffset(jobPage);
      },
      first ? 0 : TURN_MS,
    );
    return () => clearTimeout(timer);
  }, [jobPage, jobKey, wallOffset]);

  const remove = () => {
    if (!run) return;
    if (!window.confirm(`Delete "${run.name}" and everything in it: its ads, labels, briefs and uploads? This can't be undone.`)) return;
    startNav(async () => {
      const out = await deleteRun(run.id);
      if (!out.ok) return say(out.error);
      say("Deleted.");
      router.push("/admin/ad-researcher");
    });
  };

  const detail = detailId ? (allAds.find((a) => a.id === detailId) ?? runAds.find((a) => a.id === detailId) ?? null) : null;
  const waiting = selected?.counts.pending ?? 0;
  const failed = selected?.counts.failed ?? 0;
  // The ads that can't be analysed as they stand: Meta's links to their creatives have run out (links.ts). They're
  // told apart from the ads that are ready, and from the ones that failed for a reason trying again might mend.
  const gone = useMemo(() => expiredAds(runAds, now), [runAds, now]);
  const goneWaiting = useMemo(() => gone.reduce((n, ad) => n + (ad.status === "pending" ? 1 : 0), 0), [gone]);
  // The run button: on every batch at rest with ads not yet analysed, Partial ones included (offer.ts).
  const offer = runOffer({ busy, waiting, failed, gone: gone.length, goneWaiting });
  const ready = offer?.ready ?? 0;
  // Until when the ads still waiting can be fetched: the first of their links to run out.
  const lasting = useMemo(() => {
    const out = new Set(gone.map((ad) => ad.id));
    return expirySpan(runAds.filter((ad) => ad.status === "pending" && !out.has(ad.id)));
  }, [runAds, gone]);
  // Which ads the collection asked for, when that's more than the ones running.
  const asked = run?.source === "apify" ? whichAds(run.apify_input) : null;
  const cost = Number(run?.jev_cost_usd ?? 0) + Number(run?.apify_cost_usd ?? 0);
  // In the order of SUMMARY: ads, creatives, long-running, cost.
  const tiles: [value: string, text: string, hint: string][] = [
    [fmt(shown.length), "Ads analysed", "Ads that have been read and labelled."],
    [fmt(groups.length), "Unique creatives", "Ads that share the same picture and words count as one creative."],
    [fmt(longRunning), ...words.tile],
    [
      spent(cost),
      run?.unknown_cost_requests ? "Estimated cost, partly unknown" : "Estimated cost",
      "What Apify and Jev have charged for this batch, as far as they reported it. The split is in the activity log.",
    ],
  ];

  /* ————— the page in motion: the strip over the research, and what the conductor plays ————— */
  const counts = selected?.counts ?? null;
  const steps = useMemo(
    () => (run && counts ? pipeline(run, counts, { patterns: summarize(completeAds, "format").length, briefs: allBriefs.length }) : []),
    [run, counts, completeAds, allBriefs.length],
  );
  const took = useMemo(() => workSeconds(runAds), [runAds]);
  const counted = useMemo(() => tally(completeAds), [completeAds]);
  const rows = useMemo(() => shares(completeAds, filters.dimension), [completeAds, filters.dimension]);
  const landing = useMemo(() => arrivals(completeAds), [completeAds]);
  // The page's cards, each by the name it carries: the patterns found, then every brief the batch has.
  const cardNames = useMemo(() => [...findings.map((f) => `finding:${f.dimension}`), ...allBriefs.map((b) => `brief:${b.key}`)], [findings, allBriefs]);
  /** What a counter reads with so many of the batch's analysed ads played, written as the page writes it at rest. */
  const figure = useCallback(
    (name: string, played: number): string | null => {
      // A pattern's row: "row:<its value>:<which figure>".
      const row = /^row:(.*):(ads|creatives|share|of)$/.exec(name);
      if (row) {
        const at = shareAt(rows, row[1], played);
        if (!at) return null;
        if (row[2] === "ads") return `${fmt(at.n)} ${at.n === 1 ? "ad" : "ads"}`;
        if (row[2] === "creatives") return `${fmt(at.creatives)} ${at.creatives === 1 ? "creative" : "creatives"}`;
        if (row[2] === "share") return at.share === null ? "—" : `${Math.round(at.share * 100)}%`;
        return at.dated ? `${fmt(at.old)} of ${fmt(at.dated)}` : "no dates";
      }
      const f = figuresAt(counted, played, cost);
      if (name === "ads") return fmt(f.ads);
      if (name === "creatives") return fmt(f.creatives);
      if (name === "long" || name === "old") return fmt(f.long);
      if (name === "young") return fmt(f.young);
      // Steady while it turns: the page's own way of writing a cost drops the cents from a whole number of dollars.
      if (name === "cost") return f.cost > 0 ? `$${f.cost.toFixed(2)}` : spent(f.cost);
      return null;
    },
    [rows, counted, cost],
  );
  /** How far a pattern's bar has grown by then: "row:<its value>". */
  const bar = useCallback(
    (name: string, played: number) => {
      const row = /^row:(.*)$/.exec(name);
      const at = row ? shareAt(rows, row[1], played) : null;
      return at ? (at.share ?? 0) : null;
    },
    [rows],
  );
  const play = useMemo<Play | null>(
    () =>
      run
        ? {
            runId: run.id,
            analysed: completeAds.map((a) => a.id),
            figure,
            bar,
            arrivals: landing,
            cards: cardNames,
            show,
            job: run.job,
            stretch: stretch(run, runAds),
            took,
            done: steps.filter((s) => s.done).map((s) => s.key),
            clean: initialClean,
          }
        : null,
    [run, completeAds, runAds, figure, bar, landing, cardNames, show, took, steps, initialClean],
  );
  // The figures of the map and of the patterns' rows are the whole batch's only while nothing is filtered: with a
  // filter on, they're the filter's, and they're left as they're drawn.
  const whole = !filtered;
  const counter = (name: string, value: string) => (whole ? <Figure name={name} value={value} /> : value);
  const stage = useRef<HTMLDivElement>(null);
  const [speed, setSpeed] = useSpeed();
  const { replay, pause, status } = useLiveStage(stage, play, speed);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.closest("input,textarea,select,dialog[open]")) return;
      if (e.key.toLowerCase() === "c") setClean((c) => !c);
      if (e.key.toLowerCase() === "r") replay();
      if (e.key === "Escape") setClean(false);
      // Space holds what's being played (and lets it go). With nothing playing, or on a button, it's the page's own.
      if (e.code === "Space" && status.get().playing && !t.closest("button,[role=button],a,summary,[contenteditable]")) {
        e.preventDefault();
        pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [replay, pause, status]);


  // The look picker's previews are painted from this batch's own creatives: the small copies the graph loads too.
  const previewPictures = useMemo(() => stagePictures.map((picture) => thumbUrl(picture)!), [stagePictures]);

  return (
    <div ref={stage} className="space-y-5 pb-16" data-ad-look={look} data-ad-armed={armed && !awake ? "" : undefined}>
      {/* ————— header ————— */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <MicroLabel>Ad Researcher</MicroLabel>
          <h1 className="mt-1 font-display text-3xl font-medium tracking-tight text-ink">
            See what <em className="text-ink">stays live</em>
          </h1>
          <p className={cn("mt-2 max-w-2xl text-[13px] text-ink-soft", clean && "hidden")}>
            Collect a brand&apos;s ads from Meta, see which creatives keep running, and turn the patterns into briefs. It runs on
            your own computer: your batches stay in its data folder.
          </p>
        </div>
        <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]", clean && "hidden")}>
          <Link
            href="/admin/ad-researcher/studio"
            title="Animated clips of the research. The look you pick there is this page's look too."
            className="text-ink-soft hover:text-ink"
          >
            Recording studio ↗
          </Link>
          <Link
            href={run ? `/admin/ad-researcher/variations?run=${run.id}` : "/admin/ad-researcher/variations"}
            title="Pick how this batch plays: the four motion studies, or the replay of the run, on its own results."
            className="text-ink-soft hover:text-ink"
            data-variations-link=""
          >
            Variations ↗
          </Link>
          <button type="button" onClick={() => setClean(true)} title="Hide the controls, for a screen recording (C). Esc brings them back." className="text-ink-soft hover:text-ink">
            Clean view ↗
          </button>
        </div>
      </div>

      {demo ? (
        <p className="rounded-field bg-ochre-tint px-3 py-2 text-[13px] text-ochre" data-demo-notice="">
          <strong className="font-semibold">Demo batch.</strong> Northwind Coaching is a fictional brand: these ads, their pictures, dates
          and Jev labels are made up so you can try Ad Researcher without any keys. Nothing here was collected or analysed. It steps
          aside once you collect or upload a batch of your own.
        </p>
      ) : example ? (
        <p className="rounded-field bg-ochre-tint px-3 py-2 text-[13px] text-ochre" data-demo-notice="" data-example-notice="">
          <strong className="font-semibold">Example.</strong> Alex Hormozi&apos;s public Meta ads: 250 ads that were running on 8 Dec
          2026, collected from the public Meta Ad Library and labelled by Jev. Shown as an example only; not an endorsement or
          affiliation.
        </p>
      ) : null}

      {/* ————— the looks: the recording studio's own picker, in the same place under the introduction ————— */}
      <LookPicker look={look} pictures={previewPictures} className={cn(clean && "hidden")} />

      {/* ————— whose ads, and bringing more in ————— */}
      <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-3", clean && "hidden")}>
        <Creators creators={creators} openId={run?.id ?? null} opening={opening} onOpen={open} />
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" aria-expanded={panel === "import"} onClick={() => setPanel(panel === "import" ? null : "import")}>
            Upload ads
          </Button>
          <Button size="sm" aria-expanded={panel === "collect"} onClick={() => setPanel(panel === "collect" ? null : "collect")}>
            Collect from Meta
          </Button>
        </div>
      </div>

      {!clean ? <Setup c={connections} optional={Boolean(panel || run)} /> : null}

      {panel ? (
        <section className={cn(panelCls, "relative", clean && "hidden")} aria-label={panel === "collect" ? "Collect from Meta" : "Upload ads"}>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setPanel(null)}
            className="absolute right-3 top-3 grid size-8 place-items-center rounded-full text-xl leading-none text-ink-soft hover:bg-paper-sunken hover:text-ink"
          >
            ×
          </button>
          {panel === "import" ? (
            <ImportPanel run={run} connections={connections} onMessage={say} />
          ) : (
            <CollectPanel connections={connections} onMessage={say} />
          )}
        </section>
      ) : null}

      {run && selected ? (
        <section className={cn(panelCls, "space-y-3", clean && "hidden")} aria-label="This batch">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <CreatorPicture name={creator?.name ?? run.name} pictures={creator?.pictures ?? []} className="size-11 border border-line text-[16px]" />
              <div className="min-w-0">
                <CardTitle className="truncate">{creator?.name ?? run.name}</CardTitle>
                <p className="text-[12px] text-ink-faint" data-batch-when="">
                  {run.source !== "apify"
                    ? "Uploaded"
                    : run.job === "collect"
                      ? "Collecting from Meta, started"
                      : run.status === "collection_error" && !selected.counts.total
                        ? "Tried to collect from Meta"
                        : "Collected from Meta"}
                  {awake ? ` on ${batchMoment(run.created_at)}` : creator?.day ? ` on ${creator.day}` : ""}
                  {asked === "all" ? " · running and stopped ads" : asked === "inactive" ? " · stopped ads only" : ""}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                data-ad-replay=""
                className={quietButton}
                disabled={!canReplay(run, completeAds.length)}
                onClick={(e) => {
                  replay();
                  // Clicked, it lets go of the keyboard: Space then holds the replay rather than starting it again.
                  if (e.detail > 0) e.currentTarget.blur();
                }}
                title={
                  !canReplay(run, completeAds.length)
                    ? busy
                      ? "Wait until this job finishes, then play the analysis again"
                      : "Play the analysis again once ads have been analysed"
                    : "Play the analysis again from the start (R). The ads aren't collected or labelled again."
                }
              >
                Play again
              </button>
              <SpeedControl speed={speed} onSpeed={setSpeed} status={status} onPause={pause} />
              <LightDark look={look} />
              <a href={`/api/ad-researcher/runs/${run.id}/export`} className={quietButton}>
                Export
              </a>
              <button
                type="button"
                onClick={remove}
                disabled={busy}
                title={busy ? "Stop the current job first" : undefined}
                className="rounded-full px-3 py-1.5 text-[13px] font-semibold text-clay hover:bg-clay-tint disabled:opacity-40"
              >
                Delete
              </button>
            </div>
          </div>
          <RunStatus key={`${run.id}-${run.job ?? "idle"}`} run={run} counts={selected.counts} worker={worker} onMessage={say} />
          {!busy && !selected.counts.total && canCollectAgain(run) ? <CollectAgain run={run} connections={connections} onMessage={say} /> : null}
          {gone.length ? (
            <ExpiredLinks
              run={run}
              connections={connections}
              count={gone.length}
              span={expirySpan(gone)}
              analysed={selected.counts.complete}
              busy={busy}
              onCollect={() => setPanel("collect")}
              onMessage={say}
            />
          ) : null}
          {offer ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-run-offer="">
              <p className="text-[13px] text-ink">{offer.text}</p>
              <AnalyzeButton run={run} connections={connections} onMessage={say} label={offer.label} />
              {offer.note ? (
                <p className="basis-full text-[12px] text-ink-soft" data-run-note="">
                  {offer.note}
                </p>
              ) : null}
              {ready && lasting ? (
                <p className="basis-full text-[12px] text-ink-faint" data-links-last="">
                  Analyse {ready === 1 ? "it" : "them"} by {awake ? batchMoment(new Date(lasting.first).toISOString()) : dayOf(lasting.first)}: Meta&apos;s{" "}
                  {ready === 1 ? "link to its creative stops" : "links to their creatives stop"} working then. Once started, the analysis keeps
                  going by itself.
                </p>
              ) : null}
            </div>
          ) : null}
          {!busy && selected.counts.complete ? <BriefForm run={run} connections={connections} onMessage={say} /> : null}
        </section>
      ) : null}

      {!selected ? (
        <section className={cn(panelCls, "px-6 py-12 text-center")} aria-label="No ads yet" data-ad-empty="">
          <CardTitle>No ads yet</CardTitle>
          <p className="mx-auto mt-2 max-w-md text-[13px] text-ink-soft">
            Collect a brand&apos;s ads from Meta, or upload your own. Once they&apos;re analysed, everything fills in here: the ads,
            the graph of what stays live, the patterns worth testing and the briefs.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button size="sm" onClick={() => setPanel("collect")}>
              Collect from Meta
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setPanel("import")}>
              Upload ads
            </Button>
          </div>
        </section>
      ) : null}

      {/* ————— the batch itself: nothing below is drawn until there is one ————— */}
      {selected ? (
        <>
      {/* ————— where the batch has got to: the studio's header, as a strip of the page ————— */}
      <StageStrip
        name={creator?.name ?? selected.run.name}
        source={selected.run.source === "apify" ? "Meta Ad Library" : "Uploaded"}
        state={stateWord(selected.run, selected.counts)}
        working={busy}
        clock={busy || took === null ? null : clockText(took)}
        progress={progressOf(selected.run, selected.counts, groups.length)}
        steps={steps}
      />

      {/* ————— summary ————— */}
      <section className="grid grid-cols-2 overflow-hidden rounded-card border border-line bg-paper-raised md:grid-cols-4" aria-label="Research summary">
        {tiles.map(([value, text, hint], i) => (
          <div
            key={text}
            title={hint}
            className={cn("border-line px-4 py-3", i % 2 === 1 && "border-l", i > 1 && "max-md:border-t", i > 0 && "md:border-l")}
          >
            <strong className="block font-display text-2xl font-bold tabular-nums text-ink" data-ad-figure="">
              <Figure name={SUMMARY[i]} value={value} />
            </strong>
            <span className="block text-[12px] text-ink-soft">{text}</span>
          </div>
        ))}
      </section>

      {/* ————— filters ————— */}
      <section className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Filter ads">
        {(["format", "hook"] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-[13px] text-ink-soft">
            {title(k)}
            <select
              className={selectCls}
              value={filters[k]}
              onChange={(e) => {
                leave();
                setFilters((f) => ({ ...f, [k]: e.target.value, pattern: null }));
                setSelectedId(null);
                setWallOffset(0);
                setExamplesState({ ...NO_EXAMPLES, dimension: k, key: e.target.value });
              }}
            >
              <option value="">All {k}s</option>
              {filterValues[k].map((v) => (
                <option key={v} value={v}>
                  {title(v)}
                </option>
              ))}
            </select>
          </label>
        ))}
        {filters.pattern ? (
          <Chip tone="forest">
            {title(filters.dimension)}: {title(filters.pattern)}
          </Chip>
        ) : null}
        {filtered ? (
          <>
            <button type="button" className="text-[13px] font-semibold text-ink underline-offset-2 hover:underline" onClick={clearFilters}>
              Clear filters
            </button>
            <span className="ml-auto text-[13px] tabular-nums text-ink-soft" role="status">
              {fmt(subset.length)} of {fmt(shown.length)} ads
            </span>
          </>
        ) : null}
      </section>

      {/* ————— the stage: the panels a look arranges as its preview does (globals.css, "the looks' layouts") ————— */}
      <div className="space-y-5" data-ad-stage="">
        {/* the archive, and the ad that's picked */}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" data-ad-pair="">
          <Wall
            shown={shown}
            all={wallAll}
            selectedId={inspected?.id ?? null}
            onSelect={(id) => {
              leave();
              setSelectedId(id);
            }}
            onDetail={setDetailId}
            offset={wallOffset}
            setOffset={(n) => {
              leave();
              setWallOffset(n);
            }}
            working={busy}
          />
          <Inspector ad={inspected} ads={allAds} none={!shown.length} onDetail={setDetailId} />
        </div>

        {/* what stays live: the graph, and each pattern's share beside it. Where the card is taller than what's in it
            (a look can stand it beside a taller panel), the height goes to the graph's row, and so to the graph. */}
        <section
          className={cn(panelCls, "grid grid-rows-[1fr_auto] gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:grid-rows-[1fr]")}
          aria-label={words.graphTitle}
          data-ad-area="live"
        >
          <div className="flex min-w-0 flex-col">
            <CardTitle className="mb-3">{words.graphTitle}</CardTitle>
            <CreativeGraph ads={subset} selectedId={inspected?.id ?? null} onSelect={onPick} tense={tense} counted={whole} axesFrom={allAds} />
          </div>

          <div className="min-w-0 max-lg:border-t max-lg:border-line max-lg:pt-3 lg:border-l lg:border-line lg:pl-6" data-ad-bars="">
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-[13px] text-ink-soft">
                Compare by
                <select
                  className={selectCls}
                  value={filters.dimension}
                  onChange={(e) => {
                    setFilters((f) => ({ ...f, dimension: e.target.value, pattern: null }));
                    setSelectedId(null);
                    setWallOffset(0);
                  }}
                >
                  <option value="format">Format</option>
                  <option value="hook">Hook</option>
                  <option value="offer">Offer</option>
                  <option value="angle">Angle</option>
                </select>
              </label>
              <span className="text-right text-[12px] text-ink-soft">{words.share}</span>
            </div>
            <div className="mt-1 divide-y divide-line" data-ad-shares="">
              {patterns.map((p) => {
                const on = filters.pattern === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    aria-pressed={on}
                    title={on ? "Show every ad again" : `Show only ${title(p.key).toLowerCase()} ads`}
                    onClick={() => {
                      leave();
                      setFilters((f) => ({ ...f, pattern: on ? null : p.key }));
                      setSelectedId(null);
                      setWallOffset(0);
                    }}
                    className={cn(
                      "grid w-full grid-cols-[minmax(0,1fr)_72px_64px] items-center gap-3 rounded-field px-2 py-2 text-left hover:bg-paper-sunken",
                      on && "bg-forest-tint hover:bg-forest-tint",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-ink">{title(p.key)}</span>
                      <span className="block truncate text-[11px] text-ink-soft">
                        {counter(`row:${p.key}:ads`, `${fmt(p.n)} ${p.n === 1 ? "ad" : "ads"}`)} ·{" "}
                        {counter(`row:${p.key}:creatives`, `${fmt(p.families)} ${p.families === 1 ? "creative" : "creatives"}`)}
                        {p.brands > 1 ? ` · ${fmt(p.brands)} brands` : ""}
                      </span>
                    </span>
                    {/* The bar is as long as its share. While the page plays, the conductor grows it (--ad-grown). */}
                    <span className="h-1.5 rounded-full bg-paper-sunken" aria-hidden>
                      <i
                        className="ad-bar block h-full rounded-full bg-gold"
                        data-ad-bar={whole ? `row:${p.key}` : undefined}
                        style={{ "--ad-share": p.share ?? 0 } as CSSProperties}
                      />
                    </span>
                    <span className="text-right" data-ad-end="">
                      <span className="block font-display text-[17px] font-bold tabular-nums text-ink">
                        {counter(`row:${p.key}:share`, p.share === null ? "—" : `${Math.round(p.share * 100)}%`)}
                      </span>
                      <span className="block text-[10px] tabular-nums text-ink-faint">
                        {counter(`row:${p.key}:of`, p.dated ? `${fmt(p.old)} of ${fmt(p.dated)}` : "no dates")}
                      </span>
                    </span>
                  </button>
                );
              })}
              {!patterns.length ? <p className="py-3 text-[13px] text-ink-soft">This fills in as ads are analysed.</p> : null}
            </div>
          </div>
        </section>

        <Findings findings={findings} ads={shown} onExplore={onExplore} tense={tense} />
        <Examples ads={toolbar} findings={findings} state={examples} setState={setExamples} onDetail={setDetailId} onSelect={onPick} tense={tense} />
      </div>
      <Briefs briefs={briefs} total={allBriefs.length} ads={allAds} onSelect={onPick} />

      <p className="border-t border-line pt-4 text-[12px] text-ink-faint">
        How long an ad has run is a hint that it works, not proof. Look at the original ad before you build on it.
      </p>
        </>
      ) : null}

      {detail ? <Detail ad={detail} onClose={() => setDetailId(null)} /> : null}

      {/* What's in the air while the page plays: a creative on its way from where it's read to the map. */}
      <Flights />

      {/* The way out of the clean view: always in sight, in the corner the hidden controls left empty. */}
      {clean ? (
        <button
          type="button"
          onClick={() => setClean(false)}
          title="Back to the normal view (Esc)"
          className="fixed right-3 top-3 z-50 flex items-center gap-2 rounded-full border border-line-strong bg-paper py-1.5 pl-3.5 pr-2 text-[13px] font-semibold text-ink shadow-pop hover:bg-paper-raised"
        >
          Exit clean view
          <kbd className="rounded border border-line bg-paper-sunken px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-soft">Esc</kbd>
        </button>
      ) : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-50 max-w-[min(92vw,560px)] -translate-x-1/2 rounded-card border border-line bg-ink px-4 py-3 text-[13px] text-paper shadow-pop"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}
