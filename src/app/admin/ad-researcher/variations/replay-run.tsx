"use client";

/**
 * Ad Researcher · Variations: the replay of the run.
 *
 * The batch's saved results played back on one clock (replay.ts): the
 * thumbnail wall, the counters, the creative map and the ad being read move
 * together, so they never disagree. Close-up reads each ad for 1.6 seconds; a
 * timelapse plays the whole run in 20, 40 or 80. It is what the batch saved,
 * in the order it was analysed, and nothing here calls a provider. Space
 * pauses, R starts again, C hides the controls.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ageDays, families, summarize, title, type LabAd, type Tense } from "@/lib/ad-researcher/core";
import { creativeLandscapeLayout, creativeMapLayout } from "@/lib/ad-researcher/map-layout";
import { CLOSEUP_SECONDS, replayDuration, replayFrame, revealedLabels, visualFrame, type ReplayStyle } from "@/lib/ad-researcher/replay";
import { REPLAY_SECONDS } from "@/lib/ad-researcher/variations";
import { runWords } from "@/lib/ad-researcher/words";
import { cn } from "@/lib/utils";
import { quietButton } from "./variation-player";

/** What the replay needs of an ad: the batch's analysed ads, in the order they were analysed. */
export type ReplayAd = Pick<
  LabAd,
  "id" | "brand" | "text" | "transcript" | "ocr" | "labels" | "frames" | "imageUrl" | "kind" | "family" | "startDate" | "endDate" | "collectedAt" | "active" | "url" | "status"
>;
export type ReplaySettings = { style: ReplayStyle; seconds: number };

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const field = "rounded-field border border-line bg-paper px-2 py-1.5 text-[13px] text-ink disabled:opacity-50";
const label = (ad: Pick<LabAd, "labels">, key: string) => (ad.labels as Record<string, { value?: string } | undefined> | null)?.[key]?.value || "unknown";
const familyOf = (ad: Pick<LabAd, "family" | "id">) => ad.family || ad.id;
const STATES = ["READING VISUALS", "REVEALING LABELS", "READY TO PLOT", "RUN REPLAYED"] as const;
/** A hook's colour on the creative landscape, from the app's tokens. */
const HOOK_STROKE: Record<string, string> = {
  frustration: "stroke-ochre",
  curiosity: "stroke-slate",
  direct: "stroke-ink-soft",
  result: "stroke-gold",
  contradiction: "stroke-forest-deep",
  mistake: "stroke-clay",
  offer: "stroke-ink",
};

type Effect = { element: Element; animation: Animation };

function Picture({ src, className }: { src: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- the batch's own prepared frames, served by the app
  return <img src={src} alt="" className={className} loading="lazy" decoding="async" draggable={false} />;
}

export function ReplayRun({
  ads,
  tense,
  cost,
  clean,
  onClean,
  initial,
  onSettings,
}: {
  ads: ReplayAd[];
  tense: Tense;
  /** What the analysis cost, as its provider said; null when it wasn't told. */
  cost: number | null;
  clean: boolean;
  onClean: (clean: boolean) => void;
  initial: ReplaySettings;
  onSettings?: (settings: ReplaySettings) => void;
}) {
  const total = ads.length;
  const words = runWords(tense);
  const [style, setStyleState] = useState<ReplayStyle>(initial.style);
  const [seconds, setSecondsState] = useState(initial.seconds);
  // A replay under way, or played to its end and not put away: the reader shows, and the wall follows it.
  const [session, setSession] = useState(false);
  const [count, setCount] = useState(total);
  const [playing, setPlayingState] = useState(false);
  const [scan, setScan] = useState({ index: 0, revealed: 0, frame: 0, stage: 0 });
  const [timer, setTimer] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [dimension, setDimension] = useState("format");
  const [view, setView] = useState<"landscape" | "age">("landscape");
  const [wallOffset, setWallOffset] = useState(0);
  const [mapWidth, setMapWidth] = useState(560);

  // The clock reads these, so a frame never waits for React.
  const elapsedRef = useRef(0);
  const playingRef = useRef(false);
  const lastRef = useRef(0);
  const countRef = useRef(total);
  const sessionRef = useRef(false);
  const settingsRef = useRef<ReplaySettings>({ style: initial.style, seconds: initial.seconds });
  const lastScan = useRef("");
  const effects = useRef(new Set<Effect>());
  const tiles = useRef(new Map<string, HTMLElement>());
  const beamRef = useRef<HTMLDivElement>(null);
  const readyRef = useRef<HTMLSpanElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<SVGSVGElement>(null);
  const ringsRef = useRef<SVGGElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const preloaded = useRef(new Map<string, HTMLImageElement>());
  const page = useRef({ clean, onClean, onSettings });
  useEffect(() => {
    page.current = { clean, onClean, onSettings };
  });

  const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const clearEffects = useCallback(() => {
    for (const effect of effects.current) {
      effect.animation.cancel();
      effect.element.remove();
    }
    effects.current.clear();
  }, []);
  const track = useCallback((element: Element, animation: Animation) => {
    const effect = { element, animation };
    effects.current.add(effect);
    if (!playingRef.current) animation.pause();
    animation.finished.then(
      () => {
        element.remove();
        effects.current.delete(effect);
      },
      () => {},
    );
  }, []);

  const setPlaying = useCallback(
    (value: boolean) => {
      playingRef.current = value;
      lastRef.current = performance.now();
      setPlayingState(value);
      for (const effect of effects.current) {
        if (value || countRef.current === total) effect.animation.play();
        else effect.animation.pause();
      }
    },
    [total],
  );

  /** The ad being read, drawn at this point of its read: only transforms move on the clock; the labels change at its steps. */
  const paintScan = useCallback(
    (phase: number) => {
      if (!sessionRef.current || !total) return;
      const done = countRef.current >= total;
      const index = Math.min(countRef.current, total - 1),
        ad = ads[index];
      if (done) phase = 1;
      const rows = Object.keys(ad.labels ?? {}).length;
      const next = {
        index,
        revealed: done ? rows : revealedLabels(phase, rows),
        frame: settingsRef.current.style === "close" ? visualFrame(phase, ad.frames?.length ?? 0) : 0,
        stage: done ? 3 : phase < 0.28 ? 0 : phase < 0.86 ? 1 : 2,
      };
      const key = `${next.index}|${next.revealed}|${next.frame}|${next.stage}`;
      if (key !== lastScan.current) {
        lastScan.current = key;
        setScan(next);
      }
      if (beamRef.current) {
        beamRef.current.style.transform = `translateY(${Math.min(1, phase / 0.86) * 210}px)`;
        beamRef.current.style.opacity = done || phase > 0.92 || reduced() ? "0" : "1";
      }
      if (readyRef.current) readyRef.current.style.opacity = phase >= 0.86 ? "1" : "0";
      const tile = tiles.current.get(ad.id)?.querySelector<HTMLElement>("[data-tile-scan]");
      if (tile) tile.style.transform = `translateY(${phase * 100}%)`;
      // The next few ads' pictures, ready before they're read.
      for (const upcoming of ads.slice(index, index + 12)) {
        const urls =
          settingsRef.current.style === "close" && upcoming.frames?.length ? upcoming.frames.map((f) => f.url) : [upcoming.imageUrl].filter((u): u is string => Boolean(u));
        for (const url of urls)
          if (!preloaded.current.has(url)) {
            const img = new Image();
            img.src = url;
            preloaded.current.set(url, img);
          }
      }
      while (preloaded.current.size > 128) preloaded.current.delete(preloaded.current.keys().next().value!);
    },
    [ads, total],
  );

  /** From the top: a fixed snapshot of the saved results, which a replay never changes. */
  const restart = useCallback(() => {
    if (!total) return;
    elapsedRef.current = 0;
    countRef.current = 0;
    sessionRef.current = true;
    lastScan.current = "";
    clearEffects();
    setSession(true);
    setCount(0);
    setTimer(0);
    setSelectedId(null);
    setFilter(null);
    setWallOffset(0);
    viewportRef.current?.scrollTo({ top: 0 });
    paintScan(0);
  }, [total, clearEffects, paintScan]);

  const togglePlay = useCallback(() => {
    if (!total) return;
    if (!sessionRef.current || countRef.current === total) restart();
    setPlaying(!playingRef.current);
  }, [total, restart, setPlaying]);

  /** Put the replay away: every result at once. */
  const finish = () => {
    setPlaying(false);
    sessionRef.current = false;
    countRef.current = total;
    clearEffects();
    setSession(false);
    setCount(total);
    setWallOffset(0);
  };

  const setStyle = (next: ReplayStyle) => {
    elapsedRef.current = (countRef.current / Math.max(1, total)) * replayDuration(total, next, settingsRef.current.seconds);
    settingsRef.current = { ...settingsRef.current, style: next };
    lastRef.current = performance.now();
    lastScan.current = "";
    clearEffects();
    setStyleState(next);
    paintScan(0);
  };
  const setSeconds = (next: number) => {
    elapsedRef.current = (countRef.current / Math.max(1, total)) * replayDuration(total, settingsRef.current.style, next);
    settingsRef.current = { ...settingsRef.current, seconds: next };
    lastRef.current = performance.now();
    setSecondsState(next);
  };
  useEffect(() => {
    page.current.onSettings?.({ style, seconds });
  }, [style, seconds]);

  /* the clock: one for the wall, the counters, the map and the reader */
  useEffect(() => {
    let raf = 0,
      lastPaint = 0,
      lastTimer = 0;
    const frame = (now: number) => {
      if (sessionRef.current && playingRef.current && !document.hidden) {
        const { style, seconds } = settingsRef.current;
        const duration = replayDuration(total, style, seconds);
        elapsedRef.current = Math.min(duration, elapsedRef.current + Math.min(0.1, (now - lastRef.current) / 1000));
        const f = replayFrame(total, elapsedRef.current, style, seconds);
        if (f.completed !== countRef.current && (now - lastPaint > 80 || style === "close")) {
          countRef.current = f.completed;
          setCount(f.completed);
          setSelectedId(null);
          lastPaint = now;
        }
        paintScan(f.completed === countRef.current ? f.phase : 1);
        if (now - lastTimer > 200) {
          setTimer(elapsedRef.current);
          lastTimer = now;
        }
        if (countRef.current === total) {
          setTimer(elapsedRef.current);
          setPlaying(false);
        }
      }
      lastRef.current = now;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const wake = () => (lastRef.current = performance.now());
    document.addEventListener("visibilitychange", wake);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [total, paintScan, setPlaying]);

  /* it plays as soon as it's picked, unless less motion is asked for */
  useEffect(() => {
    if (!total || reduced()) return;
    const start = requestAnimationFrame(() => {
      restart();
      setPlaying(true);
    });
    return () => cancelAnimationFrame(start);
  }, [total, restart, setPlaying]);
  useEffect(() => clearEffects, [clearEffects]);

  /* keys: Space pauses, R starts again, C hides the controls, Esc brings them back */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (key === "c") page.current.onClean(!page.current.clean);
      else if (e.key === "Escape") page.current.onClean(false);
      else if (key === "r" && total) {
        restart();
        setPlaying(true);
      } else if (e.code === "Space" && total && !target.closest("button,[role=button],a,summary")) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [total, restart, setPlaying, togglePlay]);

  /* the map's own width, for its thumbnails' size */
  useEffect(() => {
    const svg = mapRef.current;
    if (!svg || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(([entry]) => setMapWidth(Math.round(entry.contentRect.width) || 560));
    seen.observe(svg);
    return () => seen.disconnect();
  }, []);

  /* ————— what the clock has reached ————— */
  const shown = useMemo(() => (session ? ads.slice(0, count) : ads), [session, ads, count]);
  const pick = useCallback((list: ReplayAd[]) => (filter ? list.filter((a) => label(a, dimension) === filter) : list), [filter, dimension]);
  const subset = useMemo(() => pick(shown), [pick, shown]);
  const scanning = session && count < total;
  const reading = session && total ? ads[Math.min(scan.index, total - 1)] : null;

  /* the map: the whole batch sets its axes and places, so they hold still while the replay fills in */
  const map = useMemo(() => {
    const groups = families(subset);
    const complete = session ? families(pick(ads)) : groups;
    if (view === "landscape") {
      const layout = creativeLandscapeLayout(groups, complete, mapWidth);
      return { landscape: true as const, layout, age: null, mapped: groups.length, undated: 0 };
    }
    const dated = groups.filter((g) => g.age !== null);
    const layout = creativeMapLayout(
      dated,
      complete.filter((g) => g.age !== null),
      mapWidth,
    );
    return { landscape: false as const, layout, age: layout, mapped: dated.length, undated: groups.length - dated.length };
  }, [subset, session, pick, ads, view, mapWidth]);
  const pointOf = useMemo(() => {
    const out = new Map<string, { x: number; y: number }>();
    for (const cluster of map.layout.clusters) for (const member of cluster.members) out.set(familyOf(member.ad), { x: cluster.x, y: cluster.y });
    return out;
  }, [map]);
  const mapThumb = map.layout.thumbnailWidth;

  /* each newly read ad flies from its tile to its place on the map, and the place lights up */
  const flown = useRef(count);
  const pointRef = useRef(pointOf);
  useEffect(() => {
    pointRef.current = pointOf;
  }, [pointOf]);
  useEffect(() => {
    const from = flown.current;
    flown.current = count;
    if (!sessionRef.current || count <= from || reduced() || document.hidden) return;
    const svg = mapRef.current,
      rings = ringsRef.current;
    if (!svg || !rings || typeof document.body.animate !== "function") return;
    const box = svg.getBoundingClientRect();
    for (const ad of ads.slice(from, count)) {
      const point = pointRef.current.get(familyOf(ad));
      if (!point) continue;
      const targetX = box.left + (point.x / 560) * box.width,
        targetY = box.top + (point.y / 350) * box.height;
      const tile = tiles.current.get(ad.id);
      const origin = (tile?.isConnected ? tile : mediaRef.current)?.getBoundingClientRect();
      if (origin) {
        const ghost = document.createElement("div");
        ghost.setAttribute("aria-hidden", "true");
        ghost.className = "pointer-events-none fixed z-[60] h-[36px] w-[26px] overflow-hidden rounded-[2px] border border-forest bg-paper-sunken shadow-card";
        ghost.style.left = `${origin.left + origin.width / 2 - 13}px`;
        ghost.style.top = `${origin.top + origin.height / 2 - 18}px`;
        if (ad.imageUrl) {
          const img = document.createElement("img");
          img.src = ad.imageUrl;
          img.alt = "";
          img.className = "h-full w-full object-cover";
          ghost.append(img);
        }
        document.body.append(ghost);
        const dx = targetX - origin.left - origin.width / 2,
          dy = targetY - origin.top - origin.height / 2,
          scale = ((mapThumb / 26) * box.width) / 560;
        track(
          ghost,
          ghost.animate(
            [
              { transform: "translate(0,0) scale(1)", opacity: 0.9 },
              { transform: `translate(${dx * 0.4}px,${Math.min(dy * 0.4, -45)}px) scale(.8)`, opacity: 0.9, offset: 0.45 },
              { transform: `translate(${dx}px,${dy}px) scale(${scale})`, opacity: 0 },
            ],
            { duration: 430, easing: "cubic-bezier(.22,.61,.36,1)" },
          ),
        );
      }
      const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      ring.setAttribute("cx", String(point.x));
      ring.setAttribute("cy", String(point.y));
      ring.setAttribute("r", "8");
      ring.setAttribute("class", "pointer-events-none fill-forest stroke-forest");
      rings.append(ring);
      track(ring, ring.animate([{ opacity: 0 }, { opacity: 0.8, offset: 0.5 }, { opacity: 0 }], { duration: 650 }));
    }
  }, [count, ads, mapThumb, track]);

  /* ————— the wall ————— */
  const visible = new Set(shown.map((a) => a.id));
  const completedSlots = scanning ? 48 : 72;
  const head = playing ? Math.max(0, subset.length - completedSlots) : wallOffset % Math.max(1, subset.length);
  const recent = subset.slice(head, head + completedSlots);
  const pending = pick(ads)
    .filter((a) => !visible.has(a.id))
    .slice(0, Math.max(0, 72 - recent.length));
  const wall = [...recent, ...pending].slice(-72);

  /* ————— the creative inside ————— */
  const inspected =
    subset.find((a) => a.id === selectedId) ??
    (playing ? subset.at(-1) : (subset.find((a) => label(a, "format") === "comparison" && (ageDays(a) ?? 0) >= 60) ?? subset[0]));
  const selectedFamily = inspected ? familyOf(inspected) : null;
  const patterns = summarize(shown, dimension).slice(0, 6);
  const decisions = shown.reduce((sum, a) => sum + Object.keys(a.labels ?? {}).length, 0);
  const ended = session && count === total && !playing;
  const note = total
    ? `${fmt(total)} saved ${total === 1 ? "ad" : "ads"}${style === "close" ? ` · ${CLOSEUP_SECONDS}s per ad` : ""}. No new AI calls.`
    : "Analyse this batch's ads first: the replay plays its saved results.";

  const readingFrames = reading?.frames ?? [];
  const readingUrl = reading ? (readingFrames[scan.frame]?.url ?? reading.imageUrl ?? null) : null;
  const readingRows = reading ? Object.entries(reading.labels ?? {}) : [];

  return (
    <section aria-label="Replay the run" data-replay-run="">
      {/* ————— the replay's controls ————— */}
      <div className={cn("flex flex-wrap items-center justify-between gap-3 pb-4", clean && "hidden")} data-replay-controls="">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <strong className="font-mono text-[11px] font-semibold tracking-[0.12em] text-ink">REPLAY THE RUN</strong>
          <span className="text-[12px] text-ink-soft" role="status">
            {note}
          </span>
          {session && count < total ? (
            <span className="rounded-full bg-forest px-2 py-0.5 font-mono text-[10px] font-semibold text-ink">REAL DATA REPLAY</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[12px] text-ink-soft">
            Animation
            <select className={cn(field, "min-w-[150px]")} value={style} disabled={!total} onChange={(e) => setStyle(e.target.value === "timelapse" ? "timelapse" : "close")}>
              <option value="close">Close-up · each ad</option>
              <option value="timelapse">Timelapse · full run</option>
            </select>
          </label>
          {style === "timelapse" ? (
            <label className="flex items-center gap-2 text-[12px] text-ink-soft">
              Duration
              <select className={field} value={seconds} disabled={!total} onChange={(e) => setSeconds(Number(e.target.value))}>
                {REPLAY_SECONDS.map((s) => (
                  <option key={s} value={s}>
                    {s} seconds
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            className={quietButton}
            disabled={!total}
            title="Restart replay (R)"
            aria-label="Restart replay"
            onClick={() => {
              restart();
              setPlaying(true);
            }}
          >
            ↺
          </button>
          {session && count < total ? (
            <button type="button" className={quietButton} onClick={finish}>
              Show all results
            </button>
          ) : null}
          <button
            type="button"
            onClick={togglePlay}
            disabled={!total}
            aria-pressed={playing}
            className="min-w-[142px] rounded-full bg-forest px-4 py-1.5 text-[13px] font-bold text-ink disabled:opacity-50"
          >
            {playing ? "Ⅱ Pause replay" : !session || count === total ? "▶ Replay run" : "▶ Continue replay"}
          </button>
          <button type="button" className={quietButton} onClick={() => page.current.onClean(true)} title="Hide the controls (C)">
            Clean view ↗
          </button>
        </div>
      </div>

      {/* ————— the counters ————— */}
      <div className="grid grid-cols-2 overflow-hidden rounded-card border border-line bg-paper-raised md:grid-cols-4" aria-label="Research summary" data-replay-counters="">
        {[
          [fmt(shown.length), scanning ? "ads replayed" : "ads classified"],
          [fmt(decisions), "typed decisions"],
          [fmt(families(shown).length), "creative families"],
          [cost === null ? "—" : `$${cost.toFixed(4)}`, cost === null ? "cost not recorded" : "estimated analysis cost"],
        ].map(([value, what], i) => (
          <div
            key={what}
            className={cn(
              "flex flex-col gap-1.5 border-line p-4 sm:flex-row sm:items-baseline sm:gap-3",
              i % 2 === 1 && "border-l border-line",
              i === 2 && "max-md:border-t md:border-l",
              i === 3 && "max-md:border-t",
            )}
          >
            <strong className={cn("font-display font-medium tracking-tight text-ink tabular-nums", i === 3 ? "text-[24px]" : "text-[32px]")} data-replay-count={i}>
              {value}
            </strong>
            <span className="font-mono text-[10px] text-ink-faint">{what}</span>
          </div>
        ))}
      </div>

      <div className="mt-2 flex justify-end font-mono text-[11px] text-ink-faint" aria-live="off">
        <span data-replay-timer="">{!session ? "SAVED RESULTS" : ended ? "REPLAY COMPLETE" : clock(timer)}</span>
      </div>

      {/* ————— the dashboard ————— */}
      <div className="mt-2 grid overflow-hidden rounded-card border border-line bg-paper lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.45fr)_minmax(0,0.9fr)]">
        {/* 01 · the thumbnail wall */}
        <section className="min-w-0 p-5" aria-label="Thumbnail wall">
          <div className="mb-4 flex min-h-5 items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-faint">
            <span>01</span>
            <h2 className="m-0">Thumbnail wall</h2>
            <em className="ml-auto not-italic tracking-normal">
              {fmt(shown.length)} / {fmt(total)}
            </em>
          </div>

          {reading ? (
            <section aria-label="Ad analysis replay" className="mb-4 rounded-field border border-line bg-paper-raised p-3" data-replay-stage="">
              <div className="mb-3 flex justify-between gap-2 font-mono text-[10px] font-semibold tracking-[0.05em] text-ink">
                <span data-replay-state="">{STATES[scan.stage]}</span>
                <span>
                  {fmt(scan.index + 1)} / {fmt(total)}
                </span>
              </div>
              <div className="grid grid-cols-[minmax(70px,0.8fr)_minmax(0,1.2fr)] gap-3">
                <div ref={mediaRef} className="relative h-[210px] min-w-0 overflow-hidden bg-paper-sunken">
                  {readingUrl ? (
                    <Picture src={readingUrl} className="block h-full w-full object-contain" />
                  ) : (
                    <p className="p-3 text-[11px] leading-normal text-ink-soft">{(reading.text || "No image evidence").slice(0, 100)}</p>
                  )}
                  <div
                    ref={beamRef}
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 -top-[23px] h-[27px] border-b-2 border-forest bg-gradient-to-b from-transparent to-forest/30 will-change-transform"
                  />
                  <span
                    ref={readyRef}
                    aria-hidden
                    className="absolute right-2 top-2 grid size-[21px] place-items-center rounded-full bg-ink text-[12px] text-paper opacity-0 transition-opacity duration-150"
                  >
                    ✓
                  </span>
                  <span className="absolute inset-x-[5px] bottom-[5px] bg-ink/85 py-[5px] text-center font-mono text-[8px] tracking-[0.03em] text-paper">
                    {readingFrames.length > 1 ? `FRAME ${scan.frame + 1} / ${readingFrames.length}` : reading.kind === "video" ? "VIDEO THUMBNAIL" : "IMAGE CREATIVE"}
                  </span>
                </div>
                <div className="min-w-0">
                  <strong className="mb-2 block truncate text-[12px] font-semibold text-ink">{reading.brand}</strong>
                  {readingRows.map(([key, result], i) => {
                    const ready = i < scan.revealed,
                      sure = Number(result?.confidence);
                    return (
                      <div key={key} className="relative grid min-h-[27px] grid-cols-[1fr_auto] items-center gap-x-1" data-ready={ready}>
                        <span className="col-span-2 font-mono text-[8px] uppercase tracking-[0.04em] text-ink-faint">{key === "cta" ? "CTA" : title(key)}</span>
                        <strong className={cn("truncate text-[12px] font-medium text-ink transition-opacity duration-100", !ready && "opacity-30")}>
                          {ready ? title(result?.value) : "Reading…"}
                        </strong>
                        <small className="font-mono text-[9px] text-ink-soft">{ready && Number.isFinite(sure) ? `${Math.round(sure * 100)}%` : ""}</small>
                        <i className="absolute inset-x-0 bottom-px h-[2px] bg-paper-sunken">
                          <b
                            className="block h-full origin-left bg-forest transition-transform duration-150"
                            style={{ transform: `scaleX(${ready && Number.isFinite(sure) ? sure : 0})` }}
                          />
                        </i>
                      </div>
                    );
                  })}
                </div>
              </div>
              <p className="my-2.5 h-[36px] overflow-hidden text-[12px] leading-normal text-ink">{(reading.text || reading.transcript || reading.ocr || "No copy supplied.").slice(0, 160)}</p>
              <div className="flex justify-between gap-1.5 border-t border-line pt-2 font-mono text-[8px] text-ink-faint">
                {["01 / Visuals", "02 / Labels", "03 / Plot"].map((step, i) => {
                  const active = scan.stage === i,
                    done = scan.stage > i;
                  return (
                    <span key={step} className={cn(active && "font-semibold text-ink", done && "text-ink-soft")}>
                      {done ? "✓ " : ""}
                      {step}
                    </span>
                  );
                })}
              </div>
            </section>
          ) : null}

          <div ref={viewportRef} className={cn("relative overflow-auto", reading ? "h-[360px]" : "h-[500px] max-lg:h-[350px]")}>
            <div className="grid grid-cols-8 gap-[3px]">
              {wall.map((a) => {
                const read = visible.has(a.id),
                  now = scanning && reading?.id === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    ref={(el) => {
                      if (el) tiles.current.set(a.id, el);
                      else tiles.current.delete(a.id);
                    }}
                    onClick={() => setSelectedId(a.id)}
                    aria-label={`Inspect ${a.brand} creative`}
                    data-replay-tile={read ? "read" : "waiting"}
                    className={cn(
                      "relative aspect-[2/3] overflow-hidden rounded-[1px] border border-line bg-paper-sunken p-0 transition-[opacity,filter] duration-150",
                      !read && !now && "opacity-35 grayscale",
                      a.id === inspected?.id && "border-2 border-ink",
                      now && "border-2 border-forest",
                    )}
                  >
                    {a.imageUrl ? (
                      <Picture src={a.imageUrl} className="block h-full w-full object-cover" />
                    ) : (
                      <span className="block p-[3px] text-left text-[8px] leading-snug text-ink-soft">{(a.text || "").slice(0, 60)}</span>
                    )}
                    {now ? (
                      <span
                        data-tile-scan=""
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 -top-full h-full border-b-2 border-forest bg-gradient-to-b from-transparent to-forest/20"
                      />
                    ) : null}
                    {read ? (
                      <span aria-hidden className="absolute bottom-px right-px size-[9px] bg-ink/80 text-center text-[7px] leading-[9px] text-paper">
                        ✓
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {!wall.length ? <p className="py-6 text-[12px] text-ink-soft">Analyse ads to start.</p> : null}
            {playing ? (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-forest opacity-65 motion-safe:animate-[ad-replay-scan_4s_linear_infinite]"
              />
            ) : null}
          </div>
          <div className="my-3.5 flex items-center justify-between gap-2.5 font-mono text-[9px] leading-normal text-ink-faint">
            <span>{subset.length ? `${fmt(subset.length)} matching · click a frame to inspect` : "Waiting for the first creative"}</span>
            <button
              type="button"
              className="text-ink-soft hover:text-ink disabled:opacity-40"
              disabled={playing || subset.length <= 72}
              onClick={() => {
                setWallOffset((o) => (o + 72 >= subset.length ? 0 : o + 72));
                viewportRef.current?.scrollTo({ top: 0 });
              }}
              aria-label="Show next creative images"
            >
              Next →
            </button>
          </div>
          <div className="h-[2px] bg-line">
            <i className="block h-full bg-forest transition-[width] duration-150" style={{ width: `${total ? (shown.length / total) * 100 : 0}%` }} />
          </div>
        </section>

        {/* 02 · the creative map */}
        <section className="min-w-0 border-line p-5 max-lg:border-t lg:border-l" aria-label="Creative map">
          <div className="mb-4 flex min-h-5 items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-faint">
            <span>02</span>
            <h2 className="m-0">Creative map</h2>
            <label className="ml-auto flex items-center gap-1.5 normal-case tracking-normal">
              View
              <select className={cn(field, "py-1 text-[11px]")} value={view} onChange={(e) => setView(e.target.value === "age" ? "age" : "landscape")} aria-label="Creative map view">
                <option value="landscape">Creative landscape</option>
                <option value="age">Age &amp; family size</option>
              </select>
            </label>
          </div>
          <div className="mb-1 flex justify-between gap-2 font-mono text-[9px] text-ink-faint">
            <span>{map.landscape ? "HOOK · FORMAT · ANGLE · OFFER" : "OBSERVED AD IDS IN FAMILY ↑"}</span>
            <span>{map.landscape ? "Colour = hook" : `● ${words.legendOld}`}</span>
          </div>
          <svg
            ref={mapRef}
            viewBox="0 0 560 350"
            className="block h-auto w-full"
            role="group"
            aria-label={
              map.landscape
                ? "Creative landscape based on saved classification labels, not ad performance. Select a thumbnail to inspect it."
                : "Creative families grouped by nearby age and ad count. Select a thumbnail to inspect it."
            }
            data-replay-map=""
          >
            {map.age ? (
              <g>
                <rect x={map.age.x(60)} y={20} width={545 - map.age.x(60)} height={288} className="fill-forest-tint" />
                <line x1={map.age.x(60)} y1={20} x2={map.age.x(60)} y2={308} className="stroke-ink-faint" strokeDasharray="3 5" />
                <text x={map.age.x(60) + 8} y={15} className="fill-ink-soft font-mono" style={{ fontSize: 10 / map.age.scale }}>
                  60 DAYS
                </text>
                {[0, 1, 2, 3, 4].map((i) => {
                  const yy = 308 - (i / 4) * 284;
                  return (
                    <g key={i} className="fill-ink-faint font-mono" style={{ fontSize: 10 / map.age!.scale }}>
                      <line x1={38} y1={yy} x2={545} y2={yy} className="stroke-line" />
                      <text x={28} y={yy + 3} textAnchor="end">
                        {(map.age!.ymax * i) / 4}
                      </text>
                      <text x={38 + (i / 4) * 507} y={335} textAnchor="middle">
                        {(map.age!.xmax * i) / 4}d
                      </text>
                    </g>
                  );
                })}
              </g>
            ) : (
              <rect x={20} y={12} width={533} height={308} className="fill-paper-raised" />
            )}
            <g>
              {map.layout.clusters.map((cluster) => {
                const focused = cluster.members.find((g) => familyOf(g.ad) === selectedFamily);
                const g = focused ?? cluster.members[0];
                const cx = cluster.x,
                  cy = cluster.y,
                  w = map.layout.thumbnailWidth,
                  h = map.layout.thumbnailHeight,
                  scale = map.layout.scale;
                const ages = cluster.members.map((m) => m.age ?? 0),
                  minAge = Math.min(...ages),
                  maxAge = Math.max(...ages);
                const what = `${fmt(cluster.members.length)} creative ${cluster.members.length === 1 ? "family" : "families"}${
                  map.landscape
                    ? ` grouped by saved labels. Preview: ${title(label(g.ad, "format"))}, ${title(label(g.ad, "hook"))}`
                    : `, ${minAge === maxAge ? minAge : `${minAge} to ${maxAge}`} days`
                }.`;
                const badge = Math.max(17, String(cluster.members.length).length * 6 + 7) / scale;
                const frame = map.landscape ? (HOOK_STROKE[label(g.ad, "hook")] ?? "stroke-ink-faint") : minAge >= 60 ? "stroke-ink" : "stroke-ink-faint";
                return (
                  <g
                    key={cluster.key}
                    role="button"
                    tabIndex={0}
                    aria-label={what}
                    className="cursor-pointer outline-none"
                    onClick={() => setSelectedId(g.ad.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(g.ad.id);
                      }
                    }}
                    data-replay-point=""
                  >
                    <title>{what}</title>
                    {map.age && g.age !== null ? (
                      <line x1={map.age.x(g.age)} y1={map.age.y(g.n)} x2={cx} y2={cy} className="stroke-ink-faint" strokeWidth={0.6} />
                    ) : null}
                    <rect x={cx - 22 / scale} y={cy - 25 / scale} width={44 / scale} height={50 / scale} fill="transparent" />
                    <svg x={cx - w / 2} y={cy - h / 2} width={w} height={h} viewBox="0 0 14 18" overflow="hidden" className="pointer-events-none">
                      {g.ad.imageUrl ? <image href={g.ad.imageUrl} width={14} height={18} preserveAspectRatio="xMidYMid slice" /> : null}
                    </svg>
                    <rect
                      x={cx - w / 2}
                      y={cy - h / 2}
                      width={w}
                      height={h}
                      rx={1}
                      className={cn(g.ad.imageUrl ? "fill-none" : "fill-paper-sunken", focused ? "stroke-ink" : frame)}
                      strokeWidth={focused ? 2.5 : 1}
                      vectorEffect="non-scaling-stroke"
                    />
                    {cluster.members.length > 1 ? (
                      <g>
                        <rect x={cx + w / 2 - badge} y={cy + h / 2 - 14 / scale} width={badge} height={14 / scale} className="fill-ink" />
                        <text
                          x={cx + w / 2 - badge / 2}
                          y={cy + h / 2 - 7 / scale}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="fill-paper font-mono"
                          style={{ fontSize: 10 / scale }}
                        >
                          {cluster.members.length}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}
            </g>
            <g ref={ringsRef} />
          </svg>
          <div className="mt-1 flex justify-between gap-2 font-mono text-[9px] text-ink-faint">
            <span>{map.landscape ? "CREATIVE SIMILARITY" : words.axis.toUpperCase()}</span>
            <span>
              {fmt(map.mapped)} {map.mapped === 1 ? "family" : "families"} · {map.layout.clusters.length} thumbnail {map.layout.clusters.length === 1 ? "stack" : "stacks"}
              {map.undated ? ` · ${map.undated} undated` : ""}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-normal text-ink-soft">
            {map.landscape
              ? "Position groups similar saved labels, not ad performance. Select a thumbnail to inspect it."
              : "Nearby families share a thumbnail stack. Lines show each preview's exact position."}
          </p>

          <div className="mt-4 flex items-center justify-between gap-3 border-b border-line pb-2.5 text-[11px] text-ink-faint">
            <label className="flex items-center gap-1.5">
              Pattern
              <select
                className={cn(field, "py-1 text-[11px]")}
                value={dimension}
                onChange={(e) => {
                  setDimension(e.target.value);
                  setFilter(null);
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
            <span className="max-w-[140px] text-right text-[9px]">{words.share} / dated</span>
          </div>
          <div data-replay-patterns="">
            {patterns.map((row) => (
              <div
                key={row.key}
                role="button"
                tabIndex={0}
                aria-pressed={filter === row.key}
                onClick={() => {
                  setFilter((f) => (f === row.key ? null : row.key));
                  setSelectedId(null);
                  setWallOffset(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setFilter((f) => (f === row.key ? null : row.key));
                  }
                }}
                className={cn(
                  "grid cursor-pointer grid-cols-[1.4fr_0.6fr_0.7fr] items-center gap-3 border-b border-line px-1.5 py-2.5 hover:bg-paper-raised",
                  filter === row.key && "bg-paper-raised",
                )}
              >
                <div className="min-w-0 text-[12px] text-ink">
                  {title(row.key)}
                  <small className="mt-1 block font-mono text-[9px] leading-normal text-ink-faint">
                    {fmt(row.n)} ads · {row.families} families · {row.brands} brands
                  </small>
                </div>
                <div className="h-[5px] bg-paper-sunken">
                  <i className="block h-full bg-forest transition-[width] duration-300" style={{ width: `${(row.share ?? 0) * 100}%` }} />
                </div>
                <div className="text-right text-[19px] text-ink tabular-nums">
                  {row.share === null ? "—" : `${Math.round(row.share * 100)}%`}
                  <small className="mt-1 block font-mono text-[9px] leading-normal text-ink-faint">
                    {row.old} / {row.dated} dated
                  </small>
                </div>
              </div>
            ))}
            {!patterns.length ? <p className="py-3 text-[12px] text-ink-soft">Patterns appear as classifications arrive.</p> : null}
          </div>
        </section>

        {/* 03 · inside the creative */}
        <aside className="min-w-0 border-line bg-paper-raised p-5 max-lg:border-t lg:border-l" aria-label="Inside the creative">
          <div className="mb-4 flex min-h-5 items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-faint">
            <span>03</span>
            <h2 className="m-0">Inside the creative</h2>
          </div>
          {inspected ? (
            <div className="max-h-[760px] overflow-auto" data-replay-inspector="">
              <div className="flex items-start gap-4">
                <div className="relative aspect-[2/3] w-[94px] shrink-0 overflow-hidden bg-paper-sunken">
                  {inspected.imageUrl ? <Picture src={inspected.imageUrl} className="h-full w-full object-contain" /> : null}
                </div>
                <div className="min-w-0">
                  <strong className="mb-2 mt-1 block break-words text-[12px] text-ink">{inspected.brand}</strong>
                  <p className="m-0 font-mono text-[9px] leading-relaxed text-ink-faint">
                    COLLECTED CREATIVE
                    <br />
                    {inspected.collectedAt?.slice(0, 10) || "Date unknown"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {[label(inspected, "format"), label(inspected, "hook")].map((v, i) => (
                      <span key={i} className="rounded-full border border-line bg-paper px-2 py-0.5 text-[10px] text-ink">
                        {title(v)}
                      </span>
                    ))}
                  </div>
                  {inspected.url && /^https?:\/\//i.test(inspected.url) ? (
                    <a href={inspected.url} target="_blank" rel="noopener noreferrer" className="mt-2.5 inline-block text-[11px] font-semibold text-ink underline">
                      Original ad ↗
                    </a>
                  ) : null}
                </div>
              </div>
              <p className="mb-3 mt-6 font-mono text-[9px] tracking-[0.08em] text-ink-faint">AD COPY</p>
              <blockquote className="m-0 line-clamp-6 text-[13px] leading-snug text-ink">{inspected.text || inspected.transcript || "No copy supplied."}</blockquote>
              <div className="mt-4 grid grid-cols-3 gap-2 border-y border-line py-4">
                {[
                  [`${ageDays(inspected) ?? "?"}d`, tense === "ran" ? "Days it ran" : "Age since start"],
                  [String(ads.filter((r) => familyOf(r) === familyOf(inspected)).length), "Group ad IDs"],
                  [String(Object.keys(inspected.labels ?? {}).length), "Typed labels"],
                ].map(([value, what]) => (
                  <div key={what}>
                    <strong className="text-[22px] font-medium text-ink">{value}</strong>
                    <span className="mt-1.5 block font-mono text-[9px] text-ink-faint">{what}</span>
                  </div>
                ))}
              </div>
              <p className="mb-3 mt-6 font-mono text-[9px] tracking-[0.08em] text-ink-faint">CLASSIFICATION BREAKDOWN</p>
              {Object.entries(inspected.labels ?? {}).map(([key, v]) => (
                <div key={key} className="my-3.5 border-l-2 border-forest pl-3">
                  <small className="font-mono text-[9px] text-ink-faint">{title(key)}</small>
                  <p className="my-1 text-[12px] leading-normal text-ink">
                    {title(v?.value)}
                    {Number.isFinite(Number(v?.confidence)) ? ` · ${Math.round(Number(v?.confidence) * 100)}% confidence` : ""}
                  </p>
                </div>
              ))}
              <p className="text-[10px] leading-relaxed text-ink-soft">
                Labels describe supplied evidence. Open the batch on the research page to see the frames and words behind them.
              </p>
            </div>
          ) : (
            <p className="text-[12px] text-ink-soft">{filter ? "No creatives match this pattern yet." : "The ads appear here as the replay reads them."}</p>
          )}
        </aside>
      </div>
    </section>
  );
}
