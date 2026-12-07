"use client";

/**
 * Ad Researcher · a creative's thumbnail, and the small things every panel
 * shares.
 */
import { useState, useSyncExternalStore } from "react";
import { ageDays, title, type LabAd } from "@/lib/ad-researcher/core";
import { cn } from "@/lib/utils";

/** Numbers as the page writes them (1,234). One formatter, made once: asking for a new one on each call is slow, and the counters ask all the time. */
const numbers = new Intl.NumberFormat("en-US");
export const fmt = (n: number) => numbers.format(Number(n));

const never = () => () => {};
/**
 * True once the page is awake in the browser. Anything that depends on the
 * reader's own clock or time zone waits for it: the server doesn't know either,
 * and what it drew has to match what the browser first draws.
 */
export const useAwake = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

export const label = (ad: Pick<LabAd, "labels">, key: string) =>
  (ad.labels as Record<string, { value?: string } | undefined> | null)?.[key]?.value || "unknown";

type Run = Pick<LabAd, "startDate" | "endDate" | "collectedAt" | "active">;

/** "12d" for the corner of a thumbnail: the days it ran. Nothing when the ad's dates don't say. */
export const ageTag = (ad: Run) => {
  const age = ageDays(ad);
  return age === null ? null : `${fmt(age)}d`;
};

const days = (n: number) => `${fmt(n)} ${n === 1 ? "day" : "days"}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/**
 * "25 Aug 2026": the day in Meta's own calendar (UTC), spelt out here rather than asked of the browser. The server
 * and the browser each draw it, and must agree to the letter; their own month names don't always ("Sep", "Sept").
 */
export const dayOf = (when: string | number) => {
  const d = new Date(when);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/**
 * How long an ad ran, in the words every panel uses: how long it had been live
 * when it was collected, or, for one that had stopped, when it stopped and how
 * long it ran.
 */
export function running(ad: Run) {
  const age = ageDays(ad);
  if (ad.active !== false) return age === null ? "No start date" : `Running ${days(age)}`;
  if (age !== null) return `Stopped ${dayOf(ad.endDate!)} · ran ${days(age)}`;
  // It had stopped and its source didn't say when: all that's known is how long before the collection it started.
  const since = ageDays({ startDate: ad.startDate, collectedAt: ad.collectedAt });
  return since === null ? "No start date" : `Not running · started ${days(since)} before`;
}

/** Whether an ad had stopped when it was collected. */
export const stopped = (ad: Pick<LabAd, "active">) => ad.active === false;

/**
 * A small copy of an ad's picture, for the places that show it a few pixels wide. A prepared frame has one
 * (the frame route makes it); any other picture is used as it is.
 */
export const thumbUrl = (url: string | null | undefined, size: 1 | 2 = 1) =>
  url?.startsWith("/api/ad-researcher/frame/") ? `${url}?thumb=${size}` : url || null;

/** Whether an ad has a picture to show at all. */
export const pictured = (ad: Pick<LabAd, "imageUrl">) => Boolean(ad.imageUrl);

/** The box every panel sits in. It may shrink below its content's width, so a wide child can't stretch the page. */
export const panelCls = "min-w-0 rounded-card border border-line bg-paper-raised p-4 shadow-card";

/** A quiet pill, like Export on a batch: for Play again, Light and Dark. */
export const quietButton =
  "inline-flex items-center justify-center rounded-full border border-line-strong bg-paper px-3.5 py-1.5 text-[13px] font-semibold text-ink hover:bg-paper-raised disabled:opacity-50";


export function Art({
  ad,
  className,
  thumb = false,
  eager = false,
  onBroken,
}: {
  ad: Pick<LabAd, "imageUrl" | "brand" | "text" | "ocr" | "transcript">;
  className?: string;
  /**
   * Shown small: load a small copy of the picture rather than the whole of it. `true` is the smallest (128 pixels,
   * the graph's); "medium" is 320, for tiles and panels a hundred or so pixels across.
   */
  thumb?: boolean | "medium";
  /**
   * Load at once, not when the box is on screen. Needed in a dialog: some browsers never start a lazy picture
   * there, and the box stays empty.
   */
  eager?: boolean;
  /** The picture wouldn't load. */
  onBroken?: () => void;
}) {
  const full = ad.imageUrl || null;
  const small = thumb ? thumbUrl(full, thumb === "medium" ? 2 : 1) : null;
  // Which address failed is kept, not a flag: a different ad (or a different size) is tried from its small copy again.
  const [missed, setMissed] = useState<string | null>(null);
  const src = small && missed !== small ? small : full && missed !== full ? full : null;
  if (src)
    return (
      // eslint-disable-next-line @next/next/no-img-element -- signed or third-party CDN links, not optimisable
      <img
        className={cn("h-full w-full object-cover", className)}
        src={src}
        alt={`${ad.brand} creative`}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          // The small copy missed: try the frame itself before giving up, so a bad or missing thumb isn't a blank box.
          setMissed(src);
          if (!full || src === full) onBroken?.();
        }}
      />
    );
  return (
    <div
      className={cn(
        "flex h-full w-full items-start overflow-hidden bg-paper-sunken p-1.5 text-[9px] leading-tight text-ink-soft",
        className,
      )}
    >
      {(ad.text || ad.ocr || ad.transcript || "Awaiting creative evidence").slice(0, 130)}
    </div>
  );
}

/** "talking_head" → "Talking head", and "cta" → "CTA". */
export const dim = (key: string) => (key === "cta" ? "CTA" : title(key));
