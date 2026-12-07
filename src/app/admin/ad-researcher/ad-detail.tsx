"use client";

/**
 * Ad Researcher · one ad up close: the "Selected ad" panel beside the archive,
 * and the window with everything saved about it.
 */
import { useEffect, useRef, type CSSProperties } from "react";
import { title, type LabAd } from "@/lib/ad-researcher/core";
import { CardTitle, MicroLabel } from "@/components/ui";
import { Art, dim, fmt, panelCls, running } from "./art";
import { LensMarks, Typed } from "./live-stage";

const link = "text-[12px] font-semibold text-ink underline-offset-2 hover:underline";
/** The picture on the left, what's known about the ad on the right; stacked on a phone. */
const twoUp = "mt-3 grid gap-4 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)]";
const picture = "relative aspect-[4/5] w-full max-w-[220px] overflow-hidden rounded-field border border-line sm:max-w-none";

type LabelRow = [string, { value?: string; confidence?: number } | undefined];
/** How long the blank is where a label is still to be written, in pixels: the stage's own seven (motion.ts: 54 + rnd(i) * 40). */
const BLANKS = [87, 58, 86, 79, 85, 76, 93];

/**
 * Each label with how sure Jev is of it, as a bar. While the lens reads the ad (a look that has one, as the page
 * plays), the page's conductor writes them one after another: the value letter by letter, then how sure, with a
 * blank the length of a word where one is still to come (live-stage.tsx; globals.css, "the page in motion").
 */
function LabelBars({ labels }: { labels: LabelRow[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-5 gap-y-2.5" aria-label="Labels" data-ad-labels="">
      {labels.map(([k, v], i) => {
        const confidence = Number(v?.confidence);
        const sure = Number.isFinite(confidence) ? Math.round(confidence * 100) : null;
        return (
          <li key={k} className="min-w-0" data-ad-label={k} style={{ "--ad-blank": `${BLANKS[i % BLANKS.length]}px` } as CSSProperties}>
            <div className="flex items-baseline justify-between gap-2">
              <MicroLabel>{dim(k)}</MicroLabel>
              <span className="text-[11px] tabular-nums text-ink-faint" title="How sure Jev is" data-ad-pct="">
                {sure !== null ? `${sure}%` : ""}
              </span>
            </div>
            <strong className="relative block truncate text-[15px] leading-tight text-ink" data-ad-value="">
              <Typed text={title(v?.value)} />
            </strong>
            <i className="mt-1 block h-1 overflow-hidden rounded-full bg-paper-sunken" aria-hidden>
              {/* As long as Jev is sure. Its length is the stylesheet's, from this, so the lens can fill it in. */}
              <b
                className="ad-sure block h-full origin-left rounded-full bg-gold transition-transform duration-300"
                style={{ "--ad-share": sure !== null ? sure / 100 : 0 } as CSSProperties}
              />
            </i>
          </li>
        );
      })}
    </ul>
  );
}

export function Inspector({
  ad,
  ads,
  none,
  onDetail,
}: {
  ad: LabAd | null;
  /** The whole batch, to count the ads that share this creative. */
  ads: LabAd[];
  /** Nothing in the batch has been analysed yet, so there's no ad to show whatever the filters say. */
  none: boolean;
  onDetail: (id: string) => void;
}) {
  const uses = ad ? ads.filter((r) => r.family === ad.family).length : 0;
  const labels = Object.entries(ad?.labels ?? {}) as LabelRow[];
  return (
    <aside className={panelCls} aria-label="Selected ad" data-ad-area="ad">
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle>Selected ad</CardTitle>
        {/* How many of its labels the lens has written so far, while it reads the ad: empty at rest, and only the
            page's conductor writes in it (live-stage.tsx). */}
        <span className="font-mono text-[11px] font-medium tabular-nums text-ink-faint" data-ad-decided="" aria-hidden>
          <span data-ad-roll="" />
        </span>
      </div>
      {!ad ? (
        <p className="mt-3 text-[13px] text-ink-soft">
          {none ? "No ad to show yet. An ad appears here once it's been analysed." : "No ads match these filters. Clear them to see every ad."}
        </p>
      ) : (
        <div className={twoUp} data-ad-twoup="" data-ad-shown={ad.id}>
          {/* Keyed by the ad, so a look that greets each pick (Under the lens reads a line down it) starts again. */}
          <div key={ad.id} className={picture} data-ad-picture="picked">
            <Art ad={ad} />
            {/* Under the lens: the line that reads down the creative, and the studio's three boxes, for show. */}
            <LensMarks />
          </div>
          <div className="min-w-0 space-y-3">
            <div>
              <strong className="block text-[15px] text-ink">{ad.brand}</strong>
              <p className="text-[12px] text-ink-soft">
                {running(ad)}
                {uses > 1 ? ` · used in ${fmt(uses)} ads` : ""}
              </p>
            </div>
            {labels.length ? <LabelBars labels={labels} /> : null}
            <blockquote className="line-clamp-5 border-l-2 border-line-strong pl-3 text-[15px] font-semibold leading-snug text-ink">
              {ad.text || ad.transcript || "No words with this ad."}
            </blockquote>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              {ad.url ? (
                <a href={ad.url} target="_blank" rel="noopener noreferrer" className={link}>
                  See the original ad ↗
                </a>
              ) : null}
              <button type="button" className={link} onClick={() => onDetail(ad.id)}>
                Everything about this ad
              </button>
            </p>
          </div>
        </div>
      )}
    </aside>
  );
}

export function Detail({ ad, onClose }: { ad: LabAd; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const labels = Object.entries(ad.labels ?? {});
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
      aria-label={`${ad.brand} ad`}
      className="m-auto w-[min(92vw,720px)] rounded-card border border-line bg-paper-raised p-0 text-ink shadow-pop backdrop:bg-ink/40"
    >
      <div className="max-h-[85vh] overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-xl font-bold text-ink">{ad.brand}</h2>
          <button type="button" aria-label="Close" className="rounded-full px-2 text-xl leading-none text-ink-soft hover:bg-paper-sunken" onClick={() => ref.current?.close()}>
            ×
          </button>
        </div>
        <div className="mt-2 flex gap-4">
          <div className="h-48 w-36 shrink-0 overflow-hidden rounded-field border border-line">
            <Art ad={ad} thumb="medium" eager />
          </div>
          <div className="min-w-0 text-[13px]">
            {ad.headline ? <p className="font-semibold text-ink">{ad.headline}</p> : null}
            <p className="text-ink-soft">{running(ad)}</p>
            <p className="mt-2 whitespace-pre-line text-ink">{ad.text || "No words with this ad."}</p>
            {ad.error ? <p className="mt-2 text-clay">{ad.error}</p> : null}
          </div>
        </div>
        <h3 className="mt-4 font-display text-[15px] font-bold">Labels</h3>
        <ul className="mt-1 grid gap-x-4 text-[13px] sm:grid-cols-2">
          {labels.map(([k, v]) => (
            <li key={k}>
              {dim(k)}: <b>{title(v?.value)}</b> <span className="text-ink-faint">{Math.round((v?.confidence ?? 0) * 100)}% sure</span>
            </li>
          ))}
          {!labels.length ? <li className="text-ink-soft">Not analysed yet.</li> : null}
        </ul>
        {ad.frames?.length ? (
          <>
            <h3 className="mt-4 font-display text-[15px] font-bold">What Jev looked at</h3>
            <div className="mt-1 grid grid-cols-4 gap-2">
              {ad.frames.map((f) => (
                <figure key={f.url}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- short-lived links to private frames */}
                  <img src={f.url} alt="A picture from the ad" className="aspect-square w-full rounded border border-line object-cover" />
                  <figcaption className="text-center text-[10px] text-ink-faint">{f.time == null ? "Image" : `${f.time.toFixed(1)}s in`}</figcaption>
                </figure>
              ))}
            </div>
          </>
        ) : null}
        <details className="mt-3 text-[13px]">
          <summary className="cursor-pointer text-ink-soft hover:text-ink">More detail</summary>
          <div className="mt-1 space-y-1 text-ink-soft">
            {ad.transcript ? <p>What&apos;s said: {ad.transcript}</p> : null}
            {ad.ocr ? <p>Text in the picture: {ad.ocr}</p> : null}
            {ad.visualNotes ? <p>Notes: {ad.visualNotes}</p> : null}
            {ad.warning ? <p>{ad.warning}</p> : null}
            <p>
              Ad {ad.adKey ?? ad.id}
              {` · ${ad.model || "model not recorded"} · ${ad.visualSamples || 0} pictures read` +
                (ad.analysisCost != null ? ` · about $${ad.analysisCost.toFixed(4)}` : "") +
                (ad.cached ? " · reused a saved answer" : "")}
            </p>
          </div>
        </details>
        <p className="mt-3 text-[13px]">
          {ad.url ? (
            <a href={ad.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline-offset-2 hover:underline">
              See the original ad ↗
            </a>
          ) : (
            <span className="text-ink-faint">This ad came without a link.</span>
          )}
        </p>
      </div>
    </dialog>
  );
}
