"use client";

/**
 * Ad Researcher · the looks, to pick one from.
 *
 * One control for both of Ad Researcher's pages, in the same place on each:
 * under the page's introduction, above its content. Four cards, one per look,
 * each a preview of it with its number, name and a line about it; the look
 * being worn is the pressed one. Picking a card remembers the look in the
 * browser (use-look.ts), so the research page and the recording studio always
 * show the same card pressed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { LOOKS, emptyLibrary, paint, readTheme, stageSize, urlLibrary, type Library, type Look } from "@/lib/ad-researcher/motion";
import { cn } from "@/lib/utils";
import { rememberLook } from "./use-look";

/** As many pictures as a preview can tell apart. */
const PREVIEW_PICTURES = 48;

export function LookPicker({
  look,
  pictures,
  library,
  repaint = 0,
  disabled = false,
  onPick,
  className,
}: {
  /** The look being worn: its card is the pressed one. */
  look: Look;
  /**
   * Pictures to paint the previews from, when no library is handed in: the creatives of the batch on the page.
   * With none, the previews show each look on empty frames.
   */
  pictures?: string[];
  /** The studio's stage has its own images, and its previews use them. Null while they load. */
  library?: Library | null;
  /** Raised to paint the previews again, once more of a library's images have arrived. */
  repaint?: number;
  /** A recording keeps its look: nothing can be picked while one runs. */
  disabled?: boolean;
  /** Once a look has been picked and remembered: what else the page does about it. */
  onPick?: (look: Look) => void;
  className?: string;
}) {
  const previews = useRef<Partial<Record<Look, HTMLCanvasElement | null>>>({});
  const mono = useRef<HTMLSpanElement>(null);
  const handed = library !== undefined;
  // Raised as the page's own pictures arrive, a few at a time, to paint the previews again with them.
  const [arrived, setArrived] = useState(0);
  const listed = (pictures ?? []).slice(0, PREVIEW_PICTURES).join("\n");
  /* with no library handed in, the previews are painted from the pictures on the page */
  const own = useMemo(() => {
    if (handed) return null;
    if (!listed) return emptyLibrary;
    let waiting = false;
    return urlLibrary(listed.split("\n"), () => {
      if (waiting) return;
      waiting = true;
      setTimeout(() => {
        waiting = false;
        setArrived((n) => n + 1);
      }, 250);
    });
  }, [handed, listed]);
  const images = handed ? library : own;

  /* each preview is one moment of that look's animation, in the app's own colours */
  useEffect(() => {
    if (!images) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (cancelled || !mono.current) return;
      const theme = readTheme(document.documentElement, mono.current);
      for (const l of LOOKS) {
        const canvas = previews.current[l.key];
        const ctx = canvas?.getContext("2d", { alpha: false });
        if (!canvas || !ctx) continue;
        const size = stageSize(l.key, false);
        canvas.width = 480;
        canvas.height = Math.round((480 * size.H) / size.W);
        paint(ctx, canvas.width, canvas.height, { look: l.key, portrait: false, elapsed: 9, duration: 20, still: true }, theme, images);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [images, repaint, arrived]);

  return (
    <div className={cn("space-y-3", className)}>
      <nav className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Looks">
        {/* Not shown: it tells the previews which mono face the page uses. */}
        <span ref={mono} className="hidden font-mono" aria-hidden />
        {LOOKS.map((l) => (
          <button
            key={l.key}
            type="button"
            aria-pressed={look === l.key}
            disabled={disabled}
            onClick={() => {
              rememberLook(l.key);
              onPick?.(l.key);
            }}
            className={cn(
              "overflow-hidden rounded-card border text-left transition-colors disabled:opacity-60",
              look === l.key ? "border-ink bg-paper shadow-card" : "border-line bg-paper-raised hover:border-line-strong",
            )}
          >
            <canvas
              ref={(el) => {
                previews.current[l.key] = el;
              }}
              className="block aspect-[1.44] w-full bg-paper-sunken object-cover"
              aria-hidden
            />
            <div className="flex items-start gap-3 p-3">
              <span className={cn("rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold text-ink", look === l.key ? "bg-forest" : "bg-paper-sunken")}>
                {l.num}
              </span>
              <span>
                <span className="block font-display text-[16px] font-bold text-ink">{l.name}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-ink-soft">{l.blurb}</span>
              </span>
            </div>
          </button>
        ))}
      </nav>
      <p className="text-[12px] text-ink-soft" data-look-note="">
        Ad Researcher wears the look you pick, on the research page and in the recording studio.
      </p>
    </div>
  );
}
