"use client";

/**
 * Ad Researcher · the "what stays live" graph. One mark per creative: how many
 * days it has been running, against how many ads use it. It's an emphasis
 * chart, not a categorical one: creatives past 60 days are the accent, the
 * rest are grey, and position says the same thing colour does.
 *
 * The mark is the creative's own picture, a small square edged in the accent
 * or in grey. A creative with no picture, or one that won't load, is a dot.
 * Where creatives pile up, only the marks with enough of themselves showing
 * are drawn (graph.ts, marksShown); the rest are still there to be reached.
 *
 * The pointer only has to be near a mark, the arrow keys walk them, and the
 * longest-running ones are also listed underneath.
 *
 * While the page plays (live-stage.tsx) a creative comes onto the graph as its
 * first ad is read: each mark says whose it is (`data-ad-mark`), and the page's
 * conductor holds it back, flies the creative to it, and lets it land.
 *
 * The graph is as wide as its box and at least MIN_HEIGHT tall. Where a look
 * gives its card more height than that (globals.css, "the looks' layouts"),
 * the graph takes it: nothing under the graph changes with what's drawn in
 * it, so its height never depends on itself.
 */
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { families, title, type FamilyGroup, type LabAd, type Tense } from "@/lib/ad-researcher/core";
import { OLD_DAYS, graphLayout, longestRunning, marksShown, nearestPoint, readingOrder, type GraphPoint } from "@/lib/ad-researcher/graph";
import { runWords } from "@/lib/ad-researcher/words";
import { Art, fmt, label, pictured, stopped } from "./art";
import { Figure } from "./live-stage";
import { cn } from "@/lib/utils";

type Group = FamilyGroup<LabAd>;
type Point = GraphPoint<Group & { age: number | null }>;

/** The least height the graph is drawn at: on a phone's width, and on anything wider. */
const MIN_HEIGHT = { narrow: 260, wide: 320 };
/** The width of the dot that stands for a creative with no picture. */
const DOT = 9;
/** A mark's place in its box, to a tenth of a pixel. */
const at = (n: number) => Math.round(n * 10) / 10;

/** A creative's days, said of the ad that stands for it: still running, or stopped after that long. */
const ran = (p: Point) => `${fmt(p.days)} ${p.days === 1 ? "day" : "days"}`;
const describe = (p: Point) =>
  `${p.group.ad.brand}: ${stopped(p.group.ad) ? `ran ${ran(p)} and stopped` : `running ${ran(p)}`}, used in ${fmt(p.ads)} ${p.ads === 1 ? "ad" : "ads"}`;

/**
 * The marks of the graph's creatives, apart from the rest of it, so that the page changing which ad it has up close
 * (as the lens does, many times a replay) doesn't draw every one of them again.
 */
const GraphMarks = memo(function GraphMarks({
  marks,
  size,
  narrow,
  onBroken,
}: {
  marks: ReturnType<typeof marksShown<Point>>["shown"];
  size: number;
  narrow: boolean;
  onBroken: (key: string) => void;
}) {
  return (
    <>
      {marks.map(({ point: p, picture }) =>
          picture ? (
            <span
              key={p.key}
              data-ad-mark={p.key}
              data-thumb={p.old ? "old" : "young"}
              className={cn(
                "pointer-events-none absolute overflow-hidden rounded-[3px] bg-paper-sunken",
                narrow ? "border-[1.5px]" : "border-2",
                p.old ? "border-gold" : "border-ink-faint",
              )}
              style={{ left: at(p.x - size / 2), top: at(p.y - size / 2), width: size, height: size }}
            >
              <Art ad={p.group.ad} thumb onBroken={() => onBroken(p.key)} />
            </span>
          ) : (
            <span
              key={p.key}
              data-ad-mark={p.key}
              data-dot={p.old ? "old" : "young"}
              className={cn("pointer-events-none absolute rounded-full border-[1.5px] border-paper-raised", p.old ? "bg-gold" : "bg-ink-faint")}
              style={{ left: at(p.x - DOT / 2), top: at(p.y - DOT / 2), width: DOT, height: DOT }}
            />
          ),
        )}
    </>
  );
});

export function CreativeGraph({
  ads,
  selectedId,
  onSelect,
  tense = "running",
  counted = false,
  axesFrom,
}: {
  /** The ads to draw: the analysed ones the filters leave. */
  ads: LabAd[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** How the batch is spoken of: "ran" once it holds stopped ads. */
  tense?: Tense;
  /** These are all of the batch's analysed ads, not a filter's: the two figures over the graph count up as it's played. */
  counted?: boolean;
  /**
   * Every ad of the batch, analysed or not. The axes are drawn to fit all of them, so they stay where they are as
   * ads are analysed or the filters change: a creative keeps its place, and the graph its shape.
   */
  axesFrom?: LabAd[];
}) {
  const words = runWords(tense);
  const boxRef = useRef<HTMLDivElement>(null);
  // Measured, not assumed: the graph is drawn at the size its box really has.
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width } = box;
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // Creatives whose picture wouldn't load: they go back to being dots.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const markBroken = useCallback((key: string) => setBroken((was) => (was.has(key) ? was : new Set(was).add(key))), []);

  // While the analysis plays (the page says so: data-ad-play), the graph keeps the size it had when it began. What's
  // around it moves with the analysis (the ad up close, the counters), and the graph must not move with it.
  const [still, setStill] = useState(false);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const stage = el.closest("[data-ad-look]");
    let holding = stage?.hasAttribute("data-ad-play") ?? false,
      latest = { width: 0, height: 0 };
    const apply = () => setBox((prev) => (prev.width === latest.width && prev.height === latest.height ? prev : { ...latest }));
    const measure = (w: number, h: number) => {
      // (The height is taken down to a whole pixel: held as the least it can be, a rounded-up one would make the box taller.)
      latest = { width: Math.round(w), height: Math.floor(h) };
      if (latest.width <= 0) return;
      // Held: only a change of width (the window was resized) is taken in; the height stays what it was.
      setBox((prev) => (holding && prev.width === latest.width && prev.height > 0 ? prev : prev.width === latest.width && prev.height === latest.height ? prev : { ...latest }));
    };
    measure(el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver((entries) => measure(entries[0].contentRect.width, entries[0].contentRect.height));
    ro.observe(el);
    const mo = new MutationObserver(() => {
      const now = stage?.hasAttribute("data-ad-play") ?? false;
      if (now === holding) return;
      holding = now;
      setStill(now);
      // Let go: the graph takes the height its box has now.
      if (!now && latest.width > 0) apply();
    });
    if (stage) mo.observe(stage, { attributes: true, attributeFilter: ["data-ad-play"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  const narrow = width > 0 && width < 420;
  const minHeight = narrow ? MIN_HEIGHT.narrow : MIN_HEIGHT.wide;
  const height = Math.max(minHeight, box.height);
  const groups = useMemo(() => families(ads), [ads]);
  // The axes fit the whole batch, with the ads still to be analysed taken as they will be (each its own creative).
  const bounds = useMemo(
    () => (axesFrom ? [...groups, ...families(axesFrom.filter((a) => a.status !== "failed").map((a) => ({ ...a, status: "complete" as const })))] : groups),
    [groups, axesFrom],
  );
  const layout = useMemo(() => graphLayout(groups, bounds, { width, height }), [groups, bounds, width, height]);
  const { plot, xAxis, yAxis, points } = layout;
  const order = useMemo(() => readingOrder(points), [points]);
  const top = useMemo(() => longestRunning(points), [points]);

  // The marks: each creative's picture, or a dot for one that has none, where there's room to show it.
  const size = narrow ? 14 : 20;
  const hasPicture = useCallback((p: Point) => pictured(p.group.ad) && !broken.has(p.key), [broken]);
  const { marks, under } = useMemo(() => {
    const placed = marksShown(points, { picture: size, dot: DOT, hasPicture });
    return { marks: placed.shown, under: placed.under.length };
  }, [points, hasPicture, size]);

  const measured = width > 0;
  // Whether the line under the graph speaks of pictures or of dots. Wherever a creative has a picture that loads, the
  // one on top of its pile is drawn, so this doesn't turn on how tall the graph happens to be.
  const anyPicture = marks.some((m) => m.picture);

  const selectedAd = ads.find((a) => a.id === selectedId);
  const selectedKey = selectedAd ? selectedAd.family || selectedAd.id : null;
  const selected = points.find((p) => p.key === selectedKey) ?? null;
  const shown = points.find((p) => p.key === (hoverKey ?? activeKey)) ?? null;

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = boxRef.current!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top] as const;
  };
  const move = (step: number) => {
    if (!order.length) return;
    const at = order.findIndex((p) => p.key === (activeKey ?? selectedKey));
    const next = order[Math.max(0, Math.min(order.length - 1, at < 0 ? (step > 0 ? 0 : order.length - 1) : at + step))];
    setActiveKey(next.key);
    setHoverKey(null);
  };

  const x60 = layout.x(OLD_DAYS);
  const right = plot.left + plot.width,
    bottom = plot.top + plot.height;
  const young = points.length - layout.old;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-soft">
        {/* The key is the marks' own edge: a square in the accent, a square in grey. */}
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-3 rounded-[3px] border-2 border-gold bg-paper-sunken" aria-hidden />
          {words.legendOld} <b className="font-semibold tabular-nums text-ink">{counted ? <Figure name="old" value={fmt(layout.old)} /> : fmt(layout.old)}</b>
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block size-3 rounded-[3px] border-2 border-ink-faint bg-paper-sunken" aria-hidden />
          Under {OLD_DAYS} days <b className="font-semibold tabular-nums text-ink">{counted ? <Figure name="young" value={fmt(young)} /> : fmt(young)}</b>
        </span>
      </div>

      <div
        ref={boxRef}
        tabIndex={0}
        role="group"
        aria-label={`Graph of ${fmt(points.length)} creatives by ${words.by} and ads using them. ${fmt(layout.old)} have run ${OLD_DAYS} days or more. Arrow keys move between creatives; Enter opens one.`}
        className="relative mt-2 w-full flex-1 cursor-crosshair select-none rounded-field outline-none focus-visible:ring-2 focus-visible:ring-ink"
        style={{ minHeight: still ? height : minHeight }}
        onPointerMove={(e) => setHoverKey(nearestPoint(points, ...local(e))?.key ?? null)}
        onPointerDown={(e) => setHoverKey(nearestPoint(points, ...local(e))?.key ?? null)}
        onPointerLeave={() => setHoverKey(null)}
        onClick={(e) => {
          const p = nearestPoint(points, ...local(e));
          if (p) onSelect(p.group.ad.id);
        }}
        onBlur={() => setActiveKey(null)}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const steps: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: -order.length, End: order.length };
          if (Object.hasOwn(steps, e.key)) {
            e.preventDefault();
            e.stopPropagation();
            move(steps[e.key]);
          } else if (e.key === "Enter" || e.key === " ") {
            // Kept here whether or not a dot is picked: on the page itself, Space plays the animation.
            e.preventDefault();
            e.stopPropagation();
            const p = points.find((q) => q.key === activeKey);
            if (p) onSelect(p.group.ad.id);
          } else if (e.key === "Escape" && activeKey) {
            // Esc lets go of the creative the keys were on. With none held, it's the page's: it leaves the clean view.
            e.stopPropagation();
            setActiveKey(null);
          }
        }}
        data-graph-points={points.length}
      >
        {/* Laid over its box rather than in it, so the drawing's width can never push the page wider. */}
        <svg width={width} height={height} className="absolute left-0 top-0" aria-hidden>
          {/* the long-running side: a wash of the accent, and the line that starts it */}
          <rect x={x60} y={plot.top} width={Math.max(0, right - x60)} height={plot.height} className="fill-forest-tint" />
          {yAxis.ticks.map((t) => (
            <g key={t}>
              <line x1={plot.left} x2={right} y1={layout.y(t)} y2={layout.y(t)} className="stroke-line" />
              <text x={plot.left - 8} y={layout.y(t) + 4} textAnchor="end" className="fill-ink-soft text-[11px] tabular-nums">
                {fmt(t)}
              </text>
            </g>
          ))}
          {xAxis.ticks.map((t) => (
            <text key={t} x={layout.x(t)} y={bottom + 16} textAnchor="middle" className="fill-ink-soft text-[11px] tabular-nums">
              {fmt(t)}
            </text>
          ))}
          <line x1={x60} x2={x60} y1={plot.top - 6} y2={bottom} className="stroke-ink-faint" />
          <text x={x60 + 6} y={plot.top - 10} className="fill-ink text-[11px] font-semibold">
            {OLD_DAYS} days
          </text>
          <text x={plot.left - 32} y={plot.top - 10} className="fill-ink-soft text-[11px]">
            Ads using it
          </text>
          <text x={right} y={bottom + 34} textAnchor="end" className="fill-ink-soft text-[11px]">
            {words.axis}
          </text>
          {/* How many aren't drawn, said inside the drawing: a line under it would change the height it's drawn at. */}
          {under ? (
            <text x={plot.left} y={bottom + 34} className="fill-ink-soft text-[11px] tabular-nums" data-graph-under={under}>
              {fmt(under)} more underneath
            </text>
          ) : null}

          {selected ? (
            <g className="stroke-line-strong" pointerEvents="none">
              <line x1={plot.left} x2={selected.x} y1={selected.y} y2={selected.y} />
              <line x1={selected.x} x2={selected.x} y1={selected.y} y2={bottom} />
            </g>
          ) : null}
        </svg>

        {/* The marks take no clicks themselves: the box finds the nearest one, so nothing redrawn here can lose a click.
            None is drawn until the box has been measured: before that there's no telling where one goes. */}
        {measured ? <GraphMarks marks={marks} size={size} narrow={narrow} onBroken={markBroken} /> : null}
        {/* The hovered and the picked creative are drawn again on top, bigger, so neither hides in a pile. */}
        {(measured ? [shown && shown.key !== selectedKey ? shown : null, selected] : []).map((p) => {
          if (!p) return null;
          const picked = p === selected;
          const big = (picked ? 34 : 30) - (narrow ? 6 : 0);
          return hasPicture(p) ? (
            <span
              key={p.key}
              data-ad-mark={p.key}
              data-thumb-on={picked ? "picked" : "hover"}
              className={cn(
                "pointer-events-none absolute overflow-hidden rounded-[4px] border-2 bg-paper-sunken shadow-pop",
                picked ? "border-ink" : p.old ? "border-gold" : "border-ink-faint",
              )}
              style={{ left: at(p.x - big / 2), top: at(p.y - big / 2), width: big, height: big }}
            >
              <Art ad={p.group.ad} thumb onBroken={() => markBroken(p.key)} />
            </span>
          ) : (
            <span
              key={p.key}
              data-ad-mark={p.key}
              data-dot-on={picked ? "picked" : "hover"}
              className={cn("pointer-events-none absolute rounded-full border-2", picked ? "border-ink" : "border-paper-raised", p.old ? "bg-gold" : "bg-ink-faint")}
              style={{ left: at(p.x - (picked ? 7 : 6)), top: at(p.y - (picked ? 7 : 6)), width: picked ? 14 : 12, height: picked ? 14 : 12 }}
            />
          );
        })}

        {shown ? (
          <div
            className="pointer-events-none absolute z-10 flex w-[200px] gap-2 rounded-field border border-line bg-paper p-2 shadow-pop"
            style={{
              left: shown.x > width - 224 ? Math.max(0, shown.x - 212) : shown.x + 12,
              top: Math.max(0, Math.min(height - 84, shown.y - 40)),
            }}
          >
            <div className="h-[52px] w-10 shrink-0 overflow-hidden rounded border border-line">
              <Art ad={shown.group.ad} thumb />
            </div>
            <div className="min-w-0 text-[11px] leading-snug text-ink-soft">
              <strong className="block truncate text-[12px] text-ink">{shown.group.ad.brand}</strong>
              <span className="block">
                <b className="font-semibold text-ink">{fmt(shown.days)}</b> {shown.days === 1 ? "day" : "days"}
                {stopped(shown.group.ad) ? ", then stopped" : " running"}
              </span>
              <span className="block">
                <b className="font-semibold text-ink">{fmt(shown.ads)}</b> {shown.ads === 1 ? "ad uses" : "ads use"} it
              </span>
              <span className="block truncate">
                {title(label(shown.group.ad, "format"))} · {title(label(shown.group.ad, "hook"))}
              </span>
            </div>
          </div>
        ) : null}
        <span className="sr-only" aria-live="polite">
          {shown ? describe(shown) : ""}
        </span>

        {!points.length ? (
          <p className="absolute inset-x-10 top-1/3 text-center text-[13px] text-ink-soft">
            {!layout.undated
              ? "Creatives appear here once they're analysed."
              : ads.some((a) => stopped(a) && a.startDate && !a.endDate)
                ? "These ads had stopped when they were collected, and the day each stopped wasn't kept, so there's no telling how long they ran. Collect them again, stopped ads included, to see."
                : "These ads have no start dates, so there's nothing to plot. Ads collected from Meta carry dates; uploads and pasted copy don't."}
          </p>
        ) : null}
      </div>

      <p className="mt-1 text-[12px] text-ink-soft">
        {anyPicture ? "Each picture" : "Each dot"} is one creative. Further right, it has run longer. Higher up, more ads use it.
        {points.length > 1 ? " Where they pile up, point at the pile or use the arrow keys to reach the ones underneath." : ""}
        {points.length && layout.undated ? words.unplotted(layout.undated) : ""}
      </p>

      {top.length ? (
        <details className="mt-2 text-[12px]">
          <summary className="cursor-pointer font-semibold text-ink-soft hover:text-ink">Longest-running creatives</summary>
          <ol className="mt-2 divide-y divide-line">
            {top.map((p) => (
              <li key={p.key}>
                <button
                  type="button"
                  onClick={() => onSelect(p.group.ad.id)}
                  aria-pressed={p.key === selectedKey}
                  className={cn("flex w-full items-center gap-2.5 rounded-field px-1.5 py-1.5 text-left hover:bg-paper-sunken", p.key === selectedKey && "bg-forest-tint")}
                >
                  <span className="h-10 w-8 shrink-0 overflow-hidden rounded border border-line">
                    <Art ad={p.group.ad} thumb />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-[12px] text-ink">{p.group.ad.brand}</strong>
                    <span className="block truncate text-[11px] text-ink-soft">
                      {title(label(p.group.ad, "format"))} · {title(label(p.group.ad, "hook"))}
                    </span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums text-ink-soft">
                    <b className="block font-semibold text-ink">
                      {fmt(p.days)} {p.days === 1 ? "day" : "days"}
                    </b>
                    {fmt(p.ads)} {p.ads === 1 ? "ad" : "ads"}
                    {stopped(p.group.ad) ? " · stopped" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}
