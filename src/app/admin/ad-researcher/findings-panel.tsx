"use client";

/**
 * Ad Researcher · the patterns worth testing, the ads behind them, and the
 * briefs.
 */
import { memo, useMemo, useState, type CSSProperties } from "react";
import { ranDays, summarize, title, type LabAd, type Tense } from "@/lib/ad-researcher/core";
import { copyBreakdown, patternExamples, type Finding } from "@/lib/ad-researcher/findings";
import { OLD_DAYS } from "@/lib/ad-researcher/graph";
import { runWords } from "@/lib/ad-researcher/words";
import { MicroLabel } from "@/components/ui";
import { Art, ageTag, dim, fmt, label, running } from "./art";
import { Typed } from "./live-stage";
import { cn } from "@/lib/utils";

const sectionTitle = "font-display text-2xl font-bold tracking-tight text-ink";
const control = "rounded-field border border-line bg-paper px-2 py-1.5 text-[13px] text-ink";
const link = "text-[13px] font-semibold text-ink underline-offset-2 hover:underline";
const DIMENSIONS = ["format", "hook", "offer"];

function FindingsView({
  findings,
  ads,
  onExplore,
  tense = "running",
}: {
  findings: Finding[];
  ads: LabAd[];
  onExplore: (dimension: string, key: string, adId?: string) => void;
  /** How the batch is spoken of: "ran" once it holds stopped ads. */
  tense?: Tense;
}) {
  const words = runWords(tense);
  const minimum = findings[0]?.minimumGroupSize;
  return (
    <section aria-labelledby="ad-researcher-findings" data-ad-area="patterns">
      <h2 id="ad-researcher-findings" className={sectionTitle}>
        Patterns worth testing
      </h2>
      <p className="mt-1 text-[13px] text-ink-soft">{words.findingsIntro}</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-3" data-ad-cards="">
        {findings.map((f) => (
          // A card the page writes out while it plays (live-stage.tsx): it waits, rises into place, its headline is
          // typed, and then what comes after the headline is there.
          <article
            key={f.dimension}
            className="relative flex flex-col rounded-card border border-line bg-paper-raised p-4 shadow-card"
            data-ad-card={`finding:${f.dimension}`}
          >
            <MicroLabel>{title(f.dimension)}</MicroLabel>
            <h3 className="mt-1 font-display text-[17px] font-bold leading-snug text-ink" data-ad-headline="">
              <Typed text={f.heading} block />
            </h3>
            <div className="mt-3 flex items-end gap-3">
              <strong className="font-display text-4xl font-bold tabular-nums text-ink">{Math.round((f.share ?? 0) * 100)}%</strong>
              <span className="pb-1 text-[12px] leading-tight text-ink-soft">
                {words.findingsStat}
                {f.lift ? (
                  <>
                    <br />
                    {f.lift.toFixed(1)}× the average here
                  </>
                ) : null}
              </span>
            </div>
            <p className="mt-3 text-[13px] text-ink-soft">
              {f.observation}
              {f.comparison ? (
                <>
                  {" "}
                  For {title(f.comparison.key).toLowerCase()}, it&apos;s <strong className="text-ink">{Math.round((f.comparison.share ?? 0) * 100)}%</strong>.
                </>
              ) : null}
            </p>
            {f.facets.length ? (
              <p className="mt-2 text-[13px] text-ink-soft">
                Most of its long-running ads use{" "}
                {f.facets.map((facet, i) => (
                  <span key={facet.dimension}>
                    {i ? " and " : ""}
                    <strong className="text-ink">{title(facet.key).toLowerCase()}</strong> as the {facet.dimension} ({facet.n} of {facet.total})
                  </span>
                ))}
                .
              </p>
            ) : null}
            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {f.exampleIds.map((id) => {
                const ad = ads.find((a) => a.id === id);
                if (!ad) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    className="relative aspect-[3/4] overflow-hidden rounded-field border border-line hover:border-ink"
                    onClick={() => onExplore(f.dimension, f.key, id)}
                    aria-label={`See this ${title(f.key)} example from ${ad.brand}`}
                  >
                    <Art ad={ad} thumb />
                    {ageTag(ad) ? (
                      <span className="absolute bottom-0.5 right-0.5 rounded bg-ink/80 px-1 text-[9px] font-semibold text-paper">{ageTag(ad)}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[13px] text-ink">
              <strong>Try this.</strong> {f.nextTest}
            </p>
            <button type="button" className={cn(link, "mt-auto self-start pt-3")} onClick={() => onExplore(f.dimension, f.key)}>
              See all {fmt(f.n)} examples
            </button>
          </article>
        ))}
        {!findings.length ? (
          <p className="text-[13px] text-ink-soft lg:col-span-3">
            {words.noFindings}
          </p>
        ) : null}
      </div>
      {findings.length ? (
        <p className="mt-3 text-[12px] text-ink-faint">
          {minimum ? words.ranked(minimum) : ""}
          An ad that has run a long time is a hint that it works, not proof.
        </p>
      ) : null}
    </section>
  );
}

export type ExampleState = {
  dimension: string;
  key: string | null;
  offset: number;
  adId: string | null;
  olderOnly: boolean;
};

const PAGE = 12;

function ExamplesView({
  ads,
  findings,
  state,
  setState,
  onDetail,
  onSelect,
  tense = "running",
}: {
  /** The ads the filters at the top leave. */
  ads: LabAd[];
  findings: Finding[];
  state: ExampleState;
  setState: (next: Partial<ExampleState>) => void;
  onDetail: (id: string) => void;
  onSelect: (id: string) => void;
  /** How the batch is spoken of: "ran" once it holds stopped ads. */
  tense?: Tense;
}) {
  const words = runWords(tense);
  const summary = useMemo(() => summarize(ads, state.dimension), [ads, state.dimension]);
  const automatic = findings.find((f) => f.dimension === state.dimension)?.key || summary[0]?.key || "";
  const key = state.key === null ? automatic : state.key;
  // Longest-running first, and one ad of each creative before its repeats.
  const all = useMemo(() => patternExamples(ads, state.dimension, key), [ads, state.dimension, key]);
  const older = useMemo(() => all.filter((a) => (ranDays(a) ?? -1) >= OLD_DAYS), [all]);
  const rows = state.olderOnly ? older : all;
  let offset = Math.min(state.offset, Math.max(0, Math.floor((rows.length - 1) / PAGE) * PAGE));
  const requested = rows.findIndex((a) => a.id === state.adId);
  if (requested >= 0 && (requested < offset || requested >= offset + PAGE)) offset = Math.floor(requested / PAGE) * PAGE;
  const page = rows.slice(offset, offset + PAGE);
  const adId = page.some((a) => a.id === state.adId) ? state.adId : (page[0]?.id ?? null);
  const ad = page.find((a) => a.id === adId) ?? null;

  return (
    <section id="pattern-examples" aria-labelledby="ad-researcher-examples" className="scroll-mt-24" data-ad-area="examples">
      <h2 id="ad-researcher-examples" className={sectionTitle}>
        The ads behind each pattern
      </h2>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-soft">
        <label className="flex items-center gap-2">
          Show
          <select
            className={control}
            value={state.dimension}
            aria-label="Pattern type"
            onChange={(e) => setState({ dimension: e.target.value, key: null, offset: 0, adId: null })}
          >
            {DIMENSIONS.map((d) => (
              <option key={d} value={d}>
                {title(d)}
              </option>
            ))}
          </select>
        </label>
        <select className={control} value={key} aria-label="Pattern" onChange={(e) => setState({ key: e.target.value, offset: 0, adId: null })}>
          <option value="">Every {state.dimension}</option>
          {summary.map((row) => (
            <option key={row.key} value={row.key}>
              {title(row.key)} ({fmt(row.n)})
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={state.olderOnly} onChange={(e) => setState({ olderOnly: e.target.checked, offset: 0, adId: null })} />
          {words.olderOnly} ({fmt(older.length)})
        </label>
        <span className="ml-auto tabular-nums" role="status">
          {fmt(rows.length)} {rows.length === 1 ? "ad" : "ads"}
        </span>
      </div>
      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6" role="group" aria-label="Ads in this pattern">
            {page.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={adId === a.id}
                aria-label={`See ${a.brand} ad ${a.adKey ?? a.id}`}
                onClick={() => {
                  setState({ adId: a.id });
                  onSelect(a.id);
                }}
                className={cn(
                  "overflow-hidden rounded-field border bg-paper-raised text-left",
                  adId === a.id ? "border-ink ring-1 ring-ink" : "border-line hover:border-line-strong",
                )}
              >
                <div className="relative aspect-[4/5] w-full">
                  <Art ad={a} thumb="medium" />
                  {ageTag(a) ? (
                    <span className="absolute bottom-1 right-1 rounded bg-ink/80 px-1.5 text-[10px] font-semibold text-paper">{ageTag(a)}</span>
                  ) : null}
                </div>
                <span className="block truncate px-2 py-1.5 text-[11px] text-ink-soft">
                  {title(label(a, state.dimension === "hook" ? "format" : "hook"))}
                </span>
              </button>
            ))}
            {!page.length ? (
              <p className="col-span-full text-[13px] text-ink-soft">
                {state.olderOnly ? words.noneOlder : "No ads here yet."}
              </p>
            ) : null}
          </div>
          {rows.length > PAGE ? (
            <div className="mt-3 flex items-center justify-between text-[12px]">
              <button
                type="button"
                className="font-semibold text-ink-soft hover:text-ink disabled:opacity-40"
                disabled={offset === 0}
                onClick={() => setState({ offset: Math.max(0, offset - PAGE), adId: null })}
              >
                ← Previous
              </button>
              <span className="tabular-nums text-ink-faint">
                {fmt(offset + 1)} to {fmt(Math.min(rows.length, offset + PAGE))} of {fmt(rows.length)}
              </span>
              <button
                type="button"
                className="font-semibold text-ink-soft hover:text-ink disabled:opacity-40"
                disabled={offset + PAGE >= rows.length}
                onClick={() => setState({ offset: offset + PAGE, adId: null })}
              >
                Next →
              </button>
            </div>
          ) : null}
        </div>
        <AdBreakdown ad={ad} onDetail={onDetail} />
      </div>
    </section>
  );
}

function AdBreakdown({
  ad,
  onDetail,
}: {
  ad: LabAd | null;
  onDetail: (id: string) => void;
}) {
  if (!ad)
    return (
      <aside className="rounded-card border border-line bg-paper-raised p-4 text-[13px] text-ink-soft" aria-label="Ad breakdown">
        Pick an ad to read how it&apos;s put together.
      </aside>
    );
  const parts = copyBreakdown(ad);
  const labels = Object.entries(ad.labels ?? {});
  const frames = ad.frames ?? [];
  return (
    <aside className="rounded-card border border-line bg-paper-raised p-4" aria-label="Ad breakdown">
      <div className="flex gap-3">
        <div className="h-28 w-20 shrink-0 overflow-hidden rounded-field border border-line">
          <Art ad={ad} thumb="medium" />
        </div>
        <div className="min-w-0">
          <h3 className="font-display text-[17px] font-bold text-ink">{ad.brand}</h3>
          <p className="text-[12px] text-ink-soft">{running(ad)}</p>
          <p className="mt-1 text-[12px] text-ink-soft">
            {["format", "hook", "offer"].map((k) => title(label(ad, k))).join(" · ")}
          </p>
          {ad.url ? (
            <a href={ad.url} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-block text-[12px] font-semibold text-ink underline-offset-2 hover:underline">
              See the original ad ↗
            </a>
          ) : null}
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {parts.sections.map((s) => (
          <section key={s.role} data-copy-role={s.role}>
            <MicroLabel>{s.role}</MicroLabel>
            <p className="whitespace-pre-line text-[13px] text-ink">{s.text}</p>
          </section>
        ))}
        {!parts.sections.length ? <p className="text-[13px] text-ink-soft">This ad has no words, only pictures.</p> : null}
      </div>
      {parts.sections.length ? (
        <p className="mt-2 text-[11px] text-ink-faint">
          {parts.source === "Speech transcript" ? "What's said in the video" : "The ad's own words"}, split where the sentences break.
        </p>
      ) : null}
      {frames.length ? (
        <div className="mt-3 grid grid-cols-4 gap-1.5" role="group" aria-label="Pictures from the ad">
          {frames.map((f, i) => (
            <figure key={f.url}>
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived links to private frames */}
              <img src={f.url} alt={`Picture ${i + 1} from the ad`} loading="lazy" className="aspect-square w-full rounded border border-line object-cover" />
              {Number.isFinite(f.time) ? <figcaption className="text-center text-[10px] text-ink-faint">{f.time!.toFixed(1)}s in</figcaption> : null}
            </figure>
          ))}
        </div>
      ) : null}
      {labels.length ? (
        <details className="mt-3 text-[12px]">
          <summary className="cursor-pointer font-semibold text-ink-soft hover:text-ink">All {labels.length} labels</summary>
          <dl className="mt-2 grid grid-cols-2 gap-x-3">
            {labels.map(([k, r]) => (
              <div key={k} className="flex items-baseline justify-between gap-2 border-b border-line py-1">
                <dt className="text-ink-soft">{dim(k)}</dt>
                <dd className="text-right text-ink">{title(r?.value)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <button type="button" className="mt-3 text-[12px] font-semibold text-ink underline-offset-2 hover:underline" onClick={() => onDetail(ad.id)}>
        Everything about this ad
      </button>
    </aside>
  );
}

export type ShownBrief = {
  key: string;
  title: string;
  hook: string;
  beats: string[];
  sourceIds: string[];
  source: string;
  review: { scores?: Record<string, number | undefined> } | null;
};

const FIRST_BRIEFS = 6;

function BriefsView({
  briefs,
  total,
  ads,
  onSelect,
}: {
  /** The briefs the filters leave. */
  briefs: ShownBrief[];
  /** How many the batch has in all. */
  total: number;
  ads: LabAd[];
  onSelect: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const newestFirst = [...briefs].reverse();
  const shown = all ? newestFirst : newestFirst.slice(0, FIRST_BRIEFS);
  return (
    <section aria-labelledby="ad-researcher-briefs">
      <h2 id="ad-researcher-briefs" className={sectionTitle}>
        Briefs
      </h2>
      <p className="mt-1 text-[13px] text-ink-soft">
        Each brief is built on one ad from this batch. The scores are a quality check, not a forecast.
      </p>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((b) => {
          const a = ads.find((x) => x.id === b.sourceIds[0]);
          const scores = Object.entries(b.review?.scores ?? {}).filter((e): e is [string, number] => typeof e[1] === "number");
          return (
            // Written out as a pattern's card is, when the batch is played in and as each brief arrives from a job.
            <article
              key={b.key}
              className="relative flex flex-col rounded-card border border-line bg-paper-raised p-4 shadow-card"
              data-ad-card={`brief:${b.key}`}
            >
              <MicroLabel>{b.title}</MicroLabel>
              <h3 className="mt-1 font-display text-[17px] font-bold leading-snug text-ink" data-ad-headline="">
                <Typed text={`“${b.hook}”`} block />
              </h3>
              {a ? (
                <button
                  type="button"
                  className="mt-3 flex items-center gap-2.5 self-start text-left text-[12px] text-ink-soft hover:text-ink"
                  onClick={() => onSelect(a.id)}
                  aria-label={`See the ${a.brand} ad this brief is built on`}
                >
                  <span className="h-12 w-9 shrink-0 overflow-hidden rounded border border-line">
                    <Art ad={a} thumb />
                  </span>
                  Built on this {a.brand} ad
                </button>
              ) : null}
              {scores.length ? (
                <div className="mt-3 space-y-1">
                  {scores.map(([k, v], j) => (
                    <div key={k} className="grid grid-cols-[70px_1fr_28px] items-center gap-2 text-[11px] text-ink-soft">
                      <span>{title(k)}</span>
                      <i className="block h-1.5 overflow-hidden rounded-full bg-paper-sunken">
                        {/* Each score fills in its turn once the brief is written (--i says which it is). */}
                        <b
                          className="block h-full rounded-full bg-gold"
                          data-ad-score=""
                          style={{ width: `${Math.max(0, Math.min(100, v))}%`, "--i": j } as CSSProperties}
                        />
                      </i>
                      <span className="text-right tabular-nums text-ink">{Math.round(v)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              <details className="mt-3 text-[13px]">
                <summary className="cursor-pointer font-semibold text-ink">How to shoot it</summary>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-soft">
                  {b.beats.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </details>
            </article>
          );
        })}
        {!briefs.length ? (
          <p className="text-[13px] text-ink-soft md:col-span-2 xl:col-span-3">
            {total
              ? "None of the briefs are built on the ads these filters leave. Clear the filters to see them all."
              : ads.some((a) => a.status === "complete")
                ? "No briefs yet. Open “Write briefs for your product” above to make some."
                : "Briefs appear here once some ads are analysed."}
          </p>
        ) : null}
      </div>
      {briefs.length > FIRST_BRIEFS ? (
        <button type="button" className={cn(link, "mt-3")} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${fmt(briefs.length)} briefs`}
        </button>
      ) : null}
    </section>
  );
}

/* Drawn again only when what they show changes, not each time the page changes which ad it has up close (the lens
   does that many times as a batch is played). */
export const Findings = memo(FindingsView);
export const Examples = memo(ExamplesView);
export const Briefs = memo(BriefsView);
