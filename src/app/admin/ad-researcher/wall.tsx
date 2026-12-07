"use client";

/**
 * Ad Researcher · the ad archive: thirty ads at a time, six across. An ad
 * that's been analysed is outlined and ticked; one still waiting is faded.
 *
 * It is also what the page plays on (live-stage.tsx): its tiles are dealt as
 * a run opens, and each is read and lit as the playing reaches it. The tiles
 * say what they are (`data-ad-tile`, `data-ad-id`) and the page's conductor
 * marks them; how a mark looks is the stylesheet's (globals.css, "the page in
 * motion").
 */
import { useMemo, type CSSProperties } from "react";
import { ageDays, title, type LabAd } from "@/lib/ad-researcher/core";
import { DEAL, rnd } from "@/lib/ad-researcher/motion";
import { CardTitle } from "@/components/ui";
import { Art, fmt, label, panelCls, stopped } from "./art";
import { cn } from "@/lib/utils";

/** Six across, five down. */
export const ARCHIVE_PAGE = 30;

/** The first ad of the page that holds ad number `index`. */
export const archivePage = (index: number) => Math.max(0, Math.floor(index / ARCHIVE_PAGE) * ARCHIVE_PAGE);

/** How long tile number i waits before it's dealt, in seconds: its own wait, as on the studio's stage. */
const dealt = (i: number) => (DEAL.after + rnd(i + 3) * DEAL.within).toFixed(2);

const turn = "grid size-6 place-items-center rounded-full text-[15px] leading-none text-ink hover:bg-paper-sunken disabled:opacity-30 disabled:hover:bg-transparent";
const badge = "absolute right-0.5 top-0.5 grid size-3.5 place-items-center rounded-full text-[9px] font-bold leading-none sm:size-4";

export function Wall({
  shown,
  all,
  selectedId,
  onSelect,
  onDetail,
  offset,
  setOffset,
  working = false,
}: {
  /** The ads that have been analysed. */
  shown: LabAd[];
  /** Every ad the filters leave, analysed or not, in order. */
  all: LabAd[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Open everything about an ad: used for one that couldn't be analysed, to say why. */
  onDetail: (id: string) => void;
  offset: number;
  setOffset: (n: number) => void;
  /** A job is running on the batch: an ad it has taken up is shown as being read. */
  working?: boolean;
}) {
  const done = useMemo(() => new Set(shown.map((a) => a.id)), [shown]);
  const lastPage = archivePage(Math.max(0, all.length - 1));
  const start = Math.min(lastPage, archivePage(offset));
  const page = all.slice(start, start + ARCHIVE_PAGE);
  const end = start + page.length;

  return (
    <section className={panelCls} aria-label="Ad archive" data-ad-area="wall">
      <div className="mb-3 flex items-center justify-between gap-2">
        <CardTitle>Ad archive</CardTitle>
        <div className="flex items-center gap-0.5 text-[12px] text-ink-soft">
          <button type="button" className={turn} aria-label="Previous ads" disabled={start === 0} onClick={() => setOffset(start - ARCHIVE_PAGE)}>
            ‹
          </button>
          <span className="px-1 tabular-nums" role="status">
            {all.length ? `${fmt(start + 1)}–${fmt(end)} of ${fmt(all.length)}` : "No ads"}
          </span>
          <button type="button" className={turn} aria-label="Next ads" disabled={end >= all.length} onClick={() => setOffset(start + ARCHIVE_PAGE)}>
            ›
          </button>
        </div>
      </div>

      {/* Six across. A look may lay the same thirty out as a feed or a strip (globals.css, "the looks' layouts"). */}
      <div className="relative grid grid-cols-6 gap-1.5" data-ad-tiles="">
        {page.map((a, i) => {
          const analysed = done.has(a.id);
          const failed = a.status === "failed";
          const age = ageDays(a);
          const format = analysed ? title(label(a, "format")) : "";
          return (
            <button
              key={a.id}
              type="button"
              disabled={!analysed && !failed}
              aria-pressed={analysed ? a.id === selectedId : undefined}
              aria-label={
                analysed ? `See ${a.brand} ad` : failed ? `See why this ${a.brand} ad couldn't be analysed` : `${a.brand} ad, waiting to be analysed`
              }
              title={
                analysed
                  ? `${a.brand} · ${format}${age === null ? "" : ` · ${fmt(age)} days`}${stopped(a) ? " · stopped" : ""}`
                  : failed
                    ? "Couldn't be analysed. Click to see why."
                    : "Waiting to be analysed"
              }
              onClick={() => (analysed ? onSelect(a.id) : onDetail(a.id))}
              data-ad-tile={analysed ? "analysed" : failed ? "failed" : working && a.status === "processing" ? "reading" : "waiting"}
              data-ad-id={a.id}
              style={{ "--deal": dealt(i) } as CSSProperties}
              className={cn(
                "relative aspect-[5/6] rounded-[5px] border-2 bg-paper-sunken transition",
                analysed ? "border-forest" : failed ? "border-clay" : "border-transparent opacity-30 grayscale",
                a.id === selectedId && "ring-2 ring-ink ring-offset-1 ring-offset-paper-raised",
              )}
            >
              <span className="block size-full overflow-hidden rounded-[3px]">
                <Art ad={a} thumb="medium" />
              </span>
              {/* What it was labelled, the way the studio's feeds set a label on each tile they read. Only the looks
                  with a feed show it. */}
              {analysed ? (
                <span
                  className="absolute inset-x-1 bottom-1 truncate rounded-[4px] bg-paper px-1.5 py-0.5 text-left font-mono text-[9px] font-medium leading-tight text-gold"
                  data-ad-chip=""
                  aria-hidden
                >
                  {format}
                </span>
              ) : null}
              {analysed ? (
                <span className={cn(badge, "bg-ink text-paper")} data-ad-tick="" aria-hidden>
                  ✓
                </span>
              ) : failed ? (
                <span className={cn(badge, "bg-clay text-paper")} aria-hidden>
                  !
                </span>
              ) : null}
            </button>
          );
        })}
        {!page.length ? (
          <p className="col-span-full py-10 text-center text-[13px] text-ink-soft">
            {shown.length ? "No ads match these filters." : "No ads here yet."}
          </p>
        ) : null}
        {/* Where the reading has got to, while the page plays: a look draws it as its stage does. */}
        <i data-ad-band="" aria-hidden />
      </div>
    </section>
  );
}
