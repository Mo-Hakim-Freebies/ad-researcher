"use client";

/**
 * Ad Researcher · whose ads are on the page. A row of creators to scroll
 * through, each a round picture and a name, with the open one ringed.
 */
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

/** A batch of ads, as the row shows it. */
export type LabCreator = {
  /** The batch's id. */
  id: string;
  /** Who the ads belong to: the batch's name, without its date. */
  name: string;
  /** The day the batch was made: "12 Nov 2026". */
  day: string;
  /** Another batch has the same name, so the day is shown to tell them apart. */
  sameName: boolean;
  /** Where the creator's picture can be had, best first. Empty when the batch has no page behind it. */
  pictures: string[];
  /** A job is running on it. */
  working: boolean;
  /** Its collection brought nothing to read: nothing is running there ("quiet"), or it failed. */
  ended?: "quiet" | "failed";
};

/** What the row says under a creator whose collection brought nothing to read. */
const ENDED = { quiet: "no running ads", failed: "collection error" } as const;

const never = () => () => {};

/**
 * A picture in a circle. The name's initial sits underneath, so the circle is
 * never blank: it shows while the picture loads, and stays if none will.
 */
export function CreatorPicture({ name, pictures, className }: { name: string; pictures: string[]; className?: string }) {
  const [tried, setTried] = useState(0);
  // The picture is only asked for once the page is awake. One that failed before then would never say so, and would sit there broken.
  const awake = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const src = awake ? pictures[tried] : undefined;
  return (
    <span className={cn("relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-paper-sunken font-bold text-ink-soft", className)}>
      <span aria-hidden>{name.trim().slice(0, 1).toUpperCase() || "?"}</span>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a profile picture served by Facebook
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setTried(tried + 1)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}

const arrow =
  "absolute top-[18px] z-10 grid size-8 place-items-center rounded-full border border-line bg-paper text-[18px] leading-none text-ink shadow-card hover:bg-paper-raised";

/** Where the row was last scrolled to. The page is rebuilt for each batch, and opening a creator shouldn't move the row under the pointer. */
let rowAt = 0;

export function Creators({
  creators,
  openId,
  opening,
  onOpen,
}: {
  creators: LabCreator[];
  /** The batch on the page; null when there's none yet. */
  openId: string | null;
  /** A batch is being opened: the creator that was clicked shows as open while it loads. */
  opening: boolean;
  onOpen: (id: string) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // Which way there's more to see, so the arrows only show when they'd do something.
  const [more, setMore] = useState({ back: false, on: false });
  // The creator last clicked. It only counts while its batch is loading.
  const [asked, setAsked] = useState<string | undefined>(undefined);
  const shownId = opening && asked !== undefined ? asked : openId;
  const ask = (id: string) => {
    setAsked(id);
    onOpen(id);
  };

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    rowAt = el.scrollLeft;
    const back = el.scrollLeft > 4,
      on = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((m) => (m.back === back && m.on === on ? m : { back, on }));
  }, []);

  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    // Pick up where the row was. If the creator on the page isn't in view from there, bring them to the middle.
    el.scrollLeft = rowAt;
    const open = openId ? el.querySelector<HTMLElement>(`[data-creator="${openId}"]`) : null;
    if (open && (open.offsetLeft < el.scrollLeft || open.offsetLeft + open.offsetWidth > el.scrollLeft + el.clientWidth)) {
      el.scrollLeft = open.offsetLeft - (el.clientWidth - open.offsetWidth) / 2;
    }
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, openId, creators.length]);

  const move = (way: 1 | -1) => {
    const el = row.current;
    el?.scrollBy({ left: way * Math.max(160, el.clientWidth * 0.8), behavior: "smooth" });
  };

  const item = "group flex w-[84px] shrink-0 flex-col items-center gap-1 rounded-field px-1 pb-1.5 pt-1 text-center";
  // The ring is drawn inside the circle's edge, not by filling the circle: the picture never sits on lime, so its own colours hold in every look.
  const ring = (open: boolean) =>
    cn("relative grid size-14 place-items-center rounded-full ring-3 ring-inset", open ? "ring-forest" : "ring-line group-hover:ring-line-strong");
  // A name gets two lines before it's cut, so "Maple Wellness Official" reads in full.
  const caption = (open: boolean) =>
    cn("line-clamp-2 w-full break-words text-[12px] leading-tight", open ? "font-bold text-ink" : "font-medium text-ink-soft group-hover:text-ink");

  return (
    // On a phone the row has the width to itself and the buttons sit under it; from there up they share a line.
    <nav aria-label="Creators" className="relative min-w-0 basis-full sm:flex-1 sm:basis-0">
      <div
        ref={row}
        onScroll={measure}
        className="flex gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {!creators.length ? (
          <p className="py-4 text-[13px] text-ink-soft" data-no-creators="">
            No creators yet. Each one you collect or upload shows here.
          </p>
        ) : null}
        {creators.map((c) => {
          const open = c.id === shownId;
          return (
            <button
              key={c.id}
              type="button"
              className={item}
              data-creator={c.id}
              aria-current={open ? "true" : undefined}
              title={`${c.name} · ${c.day}${c.working ? " · working" : c.ended ? ` · ${ENDED[c.ended]}` : ""}`}
              onClick={() => ask(c.id)}
            >
              <span className={ring(open)}>
                <CreatorPicture name={c.name} pictures={c.pictures} className="size-[50px] border-2 border-paper text-[18px]" />
                {c.working ? <span className="absolute bottom-0 right-0 size-3.5 rounded-full border-2 border-paper bg-ochre" role="img" aria-label="Working" /> : null}
              </span>
              <span className={caption(open)}>{c.name}</span>
              {c.sameName ? <span className="-mt-0.5 text-[10px] leading-none text-ink-faint">{c.day}</span> : null}
              {c.ended && !c.working ? (
                <span className={cn("-mt-0.5 text-[10px] leading-none", c.ended === "failed" ? "text-clay" : "text-ink-faint")} data-creator-ended={c.ended}>
                  {ENDED[c.ended]}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {more.back ? (
        <button type="button" className={cn(arrow, "left-0")} aria-label="Earlier creators" onClick={() => move(-1)}>
          ‹
        </button>
      ) : null}
      {more.on ? (
        <button type="button" className={cn(arrow, "right-0")} aria-label="More creators" onClick={() => move(1)}>
          ›
        </button>
      ) : null}
    </nav>
  );
}
