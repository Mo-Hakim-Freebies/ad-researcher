"use client";

/**
 * Ad Researcher · the research page in motion.
 *
 * The page moves the way the recording studio's stage moves, with what a batch
 * really did: a strip with a clock and a glowing progress line, steps ticked
 * off as they're done, counters turning up to the batch's own figures, the
 * archive's tiles dealt out, read and lit, each creative flown from where it's
 * read to its place on the map, the patterns' bars growing as the figures come
 * in, each card (a pattern found, a brief) written out in its turn, and, under
 * the lens, the creative being read shown up close with its labels written one
 * after another and the stage's three boxes drawn on it for show. It is the
 * page's own panels moving, not a player: there is nothing to play, scrub or
 * record here.
 *
 * - A finished batch is played in once when it's opened, over the studio's
 *   first clip length and along its run curve. A click, or Esc, ends it.
 * - A batch at work plays what the job has done since the page last asked, in
 *   bursts at the studio's pace (live.ts says when).
 * - With "reduce motion" asked for, nothing is played: the page shows where
 *   the batch stands, and keeps up with a job without the show.
 *
 * React draws the page as it stands. While something is being played, a
 * conductor holds back what hasn't been played yet by marking the page's own
 * elements, once a frame, without drawing the page again: `data-play` on a
 * tile, on a creative's mark, on a card or on a label, a counter's turning
 * digits, the letters of a line as it's written, how far the strip's line or
 * a bar has got. It only ever writes where React doesn't. So nothing here can
 * leave the page showing a figure or a word that isn't the batch's: when it
 * stops, or never starts, the page is simply as React drew it.
 *
 * The one thing it draws is what is in the air: the trail behind a creative on
 * its way to the map, the ring where it lands, and, under the lens, the line
 * from the frame the lens has taken down to the creative it shows. Those are
 * drawn on a canvas laid over the window (`data-ad-flights`), with the
 * engine's own curve and trail, and nothing is left on it afterwards.
 *
 * The one thing it asks of the page is which ad is up close, under the lens
 * (`Play.show`): the page draws that ad in its own panel, as it would one the
 * reader had picked.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import {
  BREAK_MS,
  BURST,
  CARD_GAP,
  RUSH_SECONDS,
  burstDue,
  cardBorn,
  clockText,
  lensTurns,
  playedCookie,
  playedInCookies,
  playsIn,
  rushShare,
  type Arrivals,
  type Speed,
  type Step,
} from "@/lib/ad-researcher/live";
import {
  CLOSE,
  FLIGHTS,
  LANDING,
  LENS,
  NOTICED,
  ROLL,
  TYPING,
  WRITING,
  clamp,
  curveAt,
  drawDot,
  drawTrail,
  ease,
  lensSweep,
  noticedAt,
  noticedNudge,
  rnd,
  withAlpha,
} from "@/lib/ad-researcher/motion";
import { cn } from "@/lib/utils";

/**
 * One of the page's counters, by a name the page gives it. At rest it's the figure, as text. While the page plays,
 * its digits turn in the first span, which only the conductor writes to, and the figure itself steps out of sight
 * (it's still there to be read out).
 */
export function Figure({ name, value }: { name: string; value: string }) {
  return (
    <span data-ad-count={name}>
      <span className="ad-roll" data-ad-roll="" aria-hidden />
      <span data-ad-rest="">{value}</span>
    </span>
  );
}

/**
 * A line the page writes out while it plays: a card's headline, a label's value. At rest it's the line, as text.
 * While it's being written, what has been written so far is in the first span, which only the conductor writes to,
 * and the line itself steps aside (it's still there to be read out). `block` is for a line that may run over
 * several: it keeps the room the whole line needs, so nothing under it moves while it's written.
 */
export function Typed({ text, block = false }: { text: string; block?: boolean }) {
  return (
    <span data-ad-typed={block ? "block" : ""}>
      <span data-ad-roll="" aria-hidden />
      <span data-ad-rest="">{text}</span>
    </span>
  );
}

/**
 * What the lens puts on the creative it's reading: the line that reads down it, and the three places it "notices" as
 * the line passes, each with its four corners and its name. They are the studio's own (motion.ts, NOTICED), and
 * they're decoration: the same three on every creative, where the stage draws them. Jev's labels don't say where in
 * a picture anything is, and these don't either. The ad's real labels are the ones written beside it. Out of sight
 * until the page's conductor shows them, which it only does under the lens.
 */
export function LensMarks() {
  return (
    <>
      <i data-ad-beam="" aria-hidden />
      {NOTICED.map((place) => (
        <i
          key={place.name}
          data-ad-noticed={place.name}
          aria-hidden
          style={{ "--x": place.x, "--y": place.y, "--w": place.w, "--h": place.h } as CSSProperties}
        >
          <b className="bg-forest text-ink">{place.name}</b>
        </i>
      ))}
    </>
  );
}

/**
 * Where what's in the air is drawn while the page plays: laid over the window, taking no clicks, and put away when
 * nothing is flying. The conductor is the only thing that draws on it.
 */
export function Flights() {
  return <canvas className="ad-flights" data-ad-flights="" aria-hidden />;
}

/**
 * The strip over a batch's research: whose it is, what it's doing, a clock, the line of how far it has got, and its
 * four steps, each ticked when it's done. Drawn as the batch stands; the conductor moves it while the page plays.
 */
export function StageStrip({
  name,
  source,
  state,
  working,
  clock,
  progress,
  steps,
  className,
}: {
  /** Whose batch it is. */
  name: string;
  /** Where its ads came from, in a word or two. */
  source: string;
  /** What it's doing, in a word. */
  state: string;
  /** A job is running. */
  working: boolean;
  /** How long its ads took to read; null when they don't say. While a job runs the conductor writes the clock. */
  clock: string | null;
  /** How far it has got, from 0 to 1; null while that can't be said (a collection). */
  progress: number | null;
  steps: Step[];
  className?: string;
}) {
  const at = progress ?? 0;
  return (
    <section className={cn("ad-strip", className)} aria-label="Research progress" data-ad-strip="" data-working={working ? "" : undefined}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <i className="ad-pulse size-3 shrink-0 self-center rounded-[2px] bg-forest" aria-hidden />
        <strong className="min-w-0 truncate font-display text-[19px] font-bold tracking-tight text-ink">{name}</strong>
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-ink-faint">/ {source}</span>
        <span className="ml-auto font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-ink-soft" data-ad-state="">
          {state}
        </span>
        <span
          className="font-mono text-[15px] font-medium tabular-nums text-ink"
          title={working ? "How long this stretch of work has run" : "How long the ads took to read"}
          data-ad-clock=""
        >
          <span data-ad-roll="" aria-hidden />
          <span data-ad-rest="">{clock ?? ""}</span>
        </span>
      </div>
      <div
        className="ad-track"
        role="progressbar"
        aria-label="How far the batch has got"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress === null ? undefined : Math.round(at * 100)}
        style={{ "--ad-at": at } as CSSProperties}
        data-ad-track=""
        data-unknown={progress === null ? "" : undefined}
      >
        <i data-ad-line="" />
        <i data-ad-glow="" aria-hidden />
      </div>
      <ol className="flex flex-wrap gap-x-7 gap-y-2">
        {steps.map((step, i) => (
          <li key={step.key} className="flex items-center gap-2" data-ad-step={step.key} data-done={step.done ? "" : undefined} data-active={step.active ? "" : undefined}>
            <span className="rounded-[4px] bg-forest px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-ink">{String(i + 1).padStart(2, "0")}</span>
            <span className="text-[13px] font-semibold text-ink">{step.name}</span>
            <i className="ad-tick bg-forest text-ink" aria-hidden>
              <svg viewBox="0 0 16 16" fill="none">
                <path d="M3.6 8.5 6.8 11.6 12.5 4.8" pathLength={1} />
              </svg>
            </i>
            <span className="sr-only">{step.done ? "done" : step.active ? "under way" : "not yet"}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ————————————————————————————— what the conductor writes */

type Cell = { el: HTMLElement; ch: string; at: number };
const cells = new WeakMap<Element, Cell[]>();
const ROLL_MS = ROLL * 1000;

/**
 * A counter's figure, a digit to a cell. As on the stage, a digit that has held still rolls into its next one, and
 * one that changes faster than a roll takes simply changes.
 */
function writeRoll(box: HTMLElement, text: string, now: number) {
  let row = cells.get(box);
  if (!row || row.length !== text.length) {
    box.textContent = "";
    row = [...text].map((ch) => {
      const el = document.createElement("span");
      el.className = "ad-cell";
      el.textContent = ch;
      box.append(el);
      return { el, ch, at: -Infinity };
    });
    cells.set(box, row);
    return;
  }
  row.forEach((cell, i) => {
    const ch = text[i];
    if (ch === cell.ch) return;
    const settled = now - cell.at > ROLL_MS && typeof cell.el.animate === "function";
    cell.el.textContent = ch;
    if (settled) {
      // The figure it was is drawn just above (the cell's ::before), and the two come up together.
      const el = cell.el;
      el.dataset.was = cell.ch;
      el.animate([{ transform: "translateY(100%)" }, { transform: "translateY(0)" }], { duration: ROLL_MS, easing: "cubic-bezier(0.65, 0, 0.35, 1)" }).onfinish = () => {
        delete el.dataset.was;
      };
    }
    cell.ch = ch;
    cell.at = now;
  });
}

const writeText = (box: HTMLElement | null, text: string) => {
  if (box && box.textContent !== text) box.textContent = text;
};

/** Sets one of the conductor's own properties on an element, if it isn't that already. */
const put = (el: HTMLElement | null | undefined, name: string, value: string) => {
  if (el && el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
};

/** Everything the conductor wrote into, emptied: each shows what React drew again. */
function wipe(root: HTMLElement) {
  for (const box of root.querySelectorAll<HTMLElement>("[data-ad-roll]")) {
    if (box.firstChild) box.textContent = "";
    cells.delete(box);
  }
}

/** What a replay is doing, for the controls beside Play again: a tiny store, so only they are drawn again when it changes. */
export type PlayState = { playing: boolean; paused: boolean };
export type PlayStatus = { get: () => PlayState; set: (next: PlayState) => void; subscribe: (onChange: () => void) => () => void };
function playStatus(): PlayStatus {
  let now: PlayState = { playing: false, paused: false };
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(next) {
      if (next.playing === now.playing && next.paused === now.paused) return;
      now = next;
      for (const listener of listeners) listener();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

/* ————————————————————————————— the conductor */

/** A creative on its way to the map: from where it was read (a place on the page) to its mark. */
type Flight = {
  mark: HTMLElement;
  from: readonly [number, number];
  at: number;
  /** How long it's in the air, in seconds, and as what: the stage's own (motion.ts, FLIGHTS). */
  takes: number;
  kind: keyof typeof FLIGHTS;
  seed: number;
  color: string;
  picture: HTMLImageElement | null;
};
type Landed = { mark: HTMLElement; at: number; color: string; size: number };
/** The size a creative's picture travels at. */
const REST = 28;
/** How long a card takes to come in once its line is written: the rest of it, then its scores filling one after another. */
const SETTLES_MS = 900;

export type Play = {
  runId: string;
  /** The batch's analysed ads, by id, in the batch's order. */
  analysed: string[];
  /** What a counter reads once so many of them have been played, by its name; null for one there's nothing to say of. */
  figure: (name: string, played: number) => string | null;
  /** How far a bar has grown by then, from 0 to 1, by its name; null likewise. */
  bar: (name: string, played: number) => number | null;
  /** When each creative comes onto the map (live.ts, `arrivals`). */
  arrivals: Arrivals;
  /** The batch's cards as it holds them now (the patterns found, and every brief), each by the name its card carries on the page. */
  cards: string[];
  /**
   * Asks the page to show an ad up close, as the one that's picked (null: the lens lets go of it). The page says
   * whether it will: not once the reader has taken the page over.
   */
  show: (adId: string | null) => boolean;
  /** The batch's job, when one is running. */
  job: string | null;
  /** The stretch of work that job is in (live.ts), if the batch says. */
  stretch: { from: number; newest: number } | null;
  /** How long the batch's ads took to read, in seconds, if they say: what the clock turns up to when it's played in. */
  took: number | null;
  /** The steps that are done, in order. */
  done: string[];
  /** The page was opened in the clean view, which is there to be recorded: the batch is played in every time. */
  clean: boolean;
};

/**
 * Plays the page. Once a frame, while something is being played, it sets how far the batch has been played on the
 * page's own elements under `root`: it draws nothing itself. Given the batch as the page holds it now. Play again
 * (and the R key) calls what it returns, to play a finished batch in from the start; that never starts a job.
 */
export function useLiveStage(
  root: RefObject<HTMLElement | null>,
  play: Play | null,
  speed: Speed = 1,
): { replay: () => void; pause: () => void; status: PlayStatus } {
  /** Play a finished batch in again, from the start: the same animation, never a new job. */
  const again = useRef<() => void>(() => {});
  const replay = useCallback(() => again.current(), []);
  /** Pause or resume what's being played. */
  const toggle = useRef<() => void>(() => {});
  const pause = useCallback(() => toggle.current(), []);
  /** Whether something is being played, and whether it's held. Kept apart from the page's own state: it changes a few times a replay, and the page isn't drawn again for it. */
  const [status] = useState(() => playStatus());
  const faster = useRef<Speed>(speed);
  // How fast it plays is read as it goes, so it can be changed mid-way; the stylesheet's own timings follow it.
  useLayoutEffect(() => {
    faster.current = speed;
    root.current?.style.setProperty("--ad-speed", String(speed));
  }, [root, speed]);

  const latest = useRef(play);
  const conductor = useRef<{ wake: () => void; note: () => void } | null>(null);
  // First, so that the conductor below always reads the batch this drawing of the page was given.
  useLayoutEffect(() => {
    latest.current = play;
    conductor.current?.note();
  });
  // Whether the batch is to be played in is settled once for the page: a second look would find it already remembered.
  const playIn = useRef<boolean | null>(null);
  const runId = play?.runId ?? null;
  const working = Boolean(play?.job);

  useLayoutEffect(() => {
    const host = root.current;
    const first = latest.current;
    if (!host || !first || !runId) return;
    const el: HTMLElement = host;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (playIn.current === null)
      playIn.current = !calm && playsIn({ id: runId, job: first.job }, first.analysed.length, { clean: first.clean, played: playedInCookies(document.cookie) });

    let mode: "rest" | "in" | "live" = "rest",
      frame = 0,
      started = 0,
      before = 0,
      second = -1;
    /* The page's clock: real time, run at the speed asked for, and stopped while it's held. Everything the conductor
       times (the playhead, a flight, a card being written) is on it, so a change of speed or a pause is seamless. */
    let lastStep = "",
      lastFigure: unknown = null;
    let virt = 0,
      lastReal = 0,
      held = false;
    const advance = (real: number) => {
      virt += (real - lastReal) * (held ? 0 : faster.current);
      lastReal = real;
      return virt;
    };
    const announce = () => status.set({ playing: mode !== "rest", paused: held });

    /* Where things are, read once and kept until the page is resized (or a mark or tile is new), rather than asked
       of the browser at every frame: each ask after a write makes it lay the whole page out again. */
    // (The window's scroll, taken once a frame: asking for it any time after something is written lays the page out.)
    let sx = window.scrollX,
      sy = window.scrollY;
    let geo = 0;
    const spots = new WeakMap<Element, { v: number; l: number; t: number; w: number; h: number }>();
    /** An element's box on the page (not the window), as it was when last asked for. */
    const spot = (n: Element) => {
      let b = spots.get(n);
      if (!b || b.v !== geo) {
        const r = n.getBoundingClientRect();
        b = { v: geo, l: r.left + sx, t: r.top + sy, w: r.width, h: r.height };
        spots.set(n, b);
      }
      return b;
    };
    /** The middle of a mark, in the window; null once it's gone from the page. */
    const centre = (mark: HTMLElement): readonly [number, number] | null => {
      if (!mark.isConnected) return null;
      const b = spot(mark);
      return [b.l + b.w / 2 - sx, b.t + b.h / 2 - sy];
    };
    const tileAt = new WeakMap<HTMLElement, { v: number; top: number; left: number; width: number; height: number }>();
    const tileBox = (tile: HTMLElement) => {
      let b = tileAt.get(tile);
      if (!b || b.v !== geo) {
        b = { v: geo, top: tile.offsetTop, left: tile.offsetLeft, width: tile.offsetWidth, height: tile.offsetHeight };
        tileAt.set(tile, b);
      }
      return b;
    };
    const moved = () => {
      geo++;
    };
    const watcher = new ResizeObserver(moved);
    for (const n of [el, el.querySelector("[data-graph-points]"), el.querySelector("[data-ad-tiles]")]) if (n) watcher.observe(n);
    window.addEventListener("resize", moved);
    const scrolled = () => {
      sx = window.scrollX;
      sy = window.scrollY;
    };
    window.addEventListener("scroll", scrolled, { passive: true });

    /* What the look says (globals.css, "the page in motion"), read when the look changes, not at every frame. */
    let sayKey: string | null = null;
    let said = { flies: "", leaves: "", lens: false, light: false, accent: "", edge: "", ink: "", night: "" };
    const says = () => {
      // (Only to tell when it has changed: the conductor arranges nothing by which look it is.)
      const key = el.dataset.adLook ?? "";
      if (key !== sayKey) {
        sayKey = key;
        const css = getComputedStyle(el);
        const v = (name: string) => css.getPropertyValue(name).trim();
        said = {
          flies: v("--ad-flight"),
          leaves: v("--ad-flight-from"),
          lens: v("--ad-lens") === "on",
          light: v("--ad-writing") === "light",
          accent: v("--forest"),
          edge: v("--forest-deep"),
          ink: v("--ink"),
          night: v("--paper"),
        };
      }
      return said;
    };
    /* a job being followed: the ads already played, the ones waiting for the next burst, and the burst */
    let known = new Set<string>(),
      queue: string[] = [],
      listed: string[] | null = null,
      bursting = false,
      lastBurst = 0,
      due = 0;
    const flashed = new Map<string, number>();
    /* the cards (the patterns found, the briefs): when each began to be written, the ones on screen as a batch began
       to be played in (each of those has its moment in the run), the ones the page has had while no job was running
       (a job brought any other), and when the last of them began */
    const written = new Map<string, number>();
    let slots: string[] | null = null,
      had = new Set(first.cards),
      lastCard = -Infinity,
      lastWritten = -Infinity;
    /* under the lens: the creative it has taken (since when, for how long, from which tile, and whether the page has
       shown it yet), the turn it's on while a batch is played in, and the last creative of a burst just played */
    let lens: { id: string; at: number; each: number; tile: HTMLElement | null; seen: boolean; number: number } | null = null,
      turn = -1,
      lastPlayed: string | null = null,
      justRead: string | null = null;
    /* the map: creatives on their way to it, the ones that have just landed, and their pictures, fetched ahead */
    /** What the map's marks are and the state each has been put in. A fresh set whenever the page is put back to rest. */
    let states = new WeakMap<HTMLElement, { key: string; arrival: Arrivals extends Map<string, infer A> ? A | undefined : never; arrivals: Arrivals; state: string; known: number; here: boolean }>();
    let mapped = "",
      mappedArrivals: unknown = null;
    /** The marks that have landed and still show it (the ring round them, and their settling in), by creative. */
    const settling = new Map<string, HTMLElement>();
    const flights = new Map<string, Flight>(),
      landed = new Map<string, Landed>(),
      pictures = new Map<string, HTMLImageElement>();
    let drawn = false;
    /**
     * A creative's picture, asked for as soon as its mark is waiting: the mark's own copy loads lazily, and may not
     * have by the time the creative flies. It's the same address, so the browser fetches it once.
     */
    const picture = (mark: HTMLElement): HTMLImageElement | null => {
      const shown = mark.querySelector("img");
      const src = shown?.currentSrc || shown?.src;
      if (!src) return null;
      let ahead = pictures.get(src);
      if (!ahead) {
        ahead = new Image();
        ahead.referrerPolicy = "no-referrer";
        ahead.decoding = "async";
        ahead.src = src;
        pictures.set(src, ahead);
      }
      return ahead;
    };

    const part = <T extends HTMLElement = HTMLElement>(selector: string) => el.querySelector<T>(selector);
    const remember = () => {
      document.cookie = playedCookie(playedInCookies(document.cookie), runId, window.location.protocol === "https:");
    };

    /** A line that was being written is as the page drew it again. */
    const unwrite = (line: Element | null | undefined) => {
      line?.removeAttribute("data-writing");
      const box = line?.querySelector("[data-ad-roll]");
      if (box?.firstChild) box.textContent = "";
    };
    /** The labels of the ad that's up close, back to waiting to be written (or, with the lens gone, to how they're drawn). */
    const blank = (panel: Element | null) => {
      for (const row of panel?.querySelectorAll<HTMLElement>("[data-ad-label]") ?? []) {
        row.removeAttribute("data-play");
        row.style.removeProperty("--ad-sure");
        unwrite(row.querySelector("[data-ad-typed]"));
      }
      const count = panel?.querySelector("[data-ad-decided]");
      count?.removeAttribute("data-done");
      unwrite(count);
      // …and the lens's line and its three places, out of sight again.
      for (const mark of panel?.querySelectorAll<HTMLElement>("[data-ad-beam], [data-ad-noticed]") ?? [])
        for (const property of ["--ad-beam", "--ad-beaming", "--ad-seen", "--ad-nudge"]) mark.style.removeProperty(property);
    };
    /**
     * The panel for the ad up close never gets shorter while a batch plays: as the ad it shows changes, whatever is
     * under it stays where it is. (Taller, once, for an ad whose copy is longer than any before it.)
     */
    let room = 0,
      roomFor = "";
    const keepRoom = (id: string) => {
      if (id === roomFor) return;
      roomFor = id;
      const panel = part('[data-ad-area="ad"]');
      if (!panel) return;
      // Down to a whole pixel, never up: asking for more than it has would make it taller.
      const h = Math.floor(panel.getBoundingClientRect().height);
      if (h > room) {
        room = h;
        panel.style.minHeight = `${h}px`;
      }
    };
    /** The lens lets go of the ad that's up close: the panel is the page's own again. */
    const letGo = () => {
      const panel = part('[data-ad-area="ad"]');
      panel?.removeAttribute("data-ad-lens");
      blank(panel);
      if (lens) latest.current?.show(null);
      lens = null;
    };
    /** The lens takes a creative: the page is asked to show it up close, and its labels wait to be written. */
    const take = (p: Play, id: string, at: number, each: number, tile: HTMLElement | null) => {
      const panel = part('[data-ad-area="ad"]');
      if (!panel || !p.show(id)) return letGo();
      blank(panel);
      panel.setAttribute("data-ad-lens", "");
      // (Its number is its place among the batch's analysed ads: what nudges its three places a little, as on the stage.)
      lens = { id, at, each, tile, seen: false, number: Math.max(0, p.analysed.indexOf(id)) };
    };
    /** Under the lens, the frame it has just taken is on its way down to it: how much of that is left to see, from 1 to none. */
    const dropping = (now: number) =>
      lens?.seen && lens.tile?.isConnected ? 1 - clamp(((now - lens.at) / 1000 / lens.each - 0.02) / LENS.drops) : 0;

    /** Back to the page as React drew it. */
    const rest = () => {
      cancelAnimationFrame(frame);
      if (mode === "in") {
        window.removeEventListener("click", skip, true);
        window.removeEventListener("keydown", skipKey, true);
      }
      mode = "rest";
      held = false;
      el.removeAttribute("data-ad-paused");
      announce();
      el.removeAttribute("data-ad-play");
      part('[data-ad-area="ad"]')?.style.removeProperty("min-height");
      room = 0;
      roomFor = "";
      for (const tile of el.querySelectorAll("[data-play]")) tile.removeAttribute("data-play");
      for (const step of el.querySelectorAll("[data-ad-step][data-wait]")) step.removeAttribute("data-wait");
      for (const bar of el.querySelectorAll<HTMLElement>("[data-ad-bar]")) bar.style.removeProperty("--ad-grown");
      for (const card of el.querySelectorAll<HTMLElement>("[data-ad-card]")) card.style.removeProperty("--ad-written");
      for (const line of el.querySelectorAll("[data-ad-typed][data-writing]")) line.removeAttribute("data-writing");
      part("[data-ad-track]")?.style.removeProperty("--ad-played");
      part("[data-ad-band]")?.removeAttribute("data-on");
      written.clear();
      slots = null;
      lastCard = lastWritten = -Infinity;
      // At rest with no job running, every card the page holds is its own: none is a job's to write out.
      if (!latest.current?.job) had = new Set(latest.current?.cards);
      letGo();
      turn = -1;
      lastPlayed = justRead = null;
      flights.clear();
      landed.clear();
      pictures.clear();
      states = new WeakMap();
      settling.clear();
      mapped = "";
      sky(0);
      wipe(el);
    };
    /** A click anywhere, or Esc, ends a batch being played in. (A job is followed until it ends.) Play again is left to start it over. */
    function skip(e?: Event) {
      if (mode !== "in") return;
      if (e && (e.target instanceof Element) && e.target.closest("[data-ad-replay]")) return;
      rest();
    }
    function skipKey(e: KeyboardEvent) {
      if (e.key === "Escape") skip();
    }

    const begin = (next: "in" | "live") => {
      const now = performance.now();
      virt = lastReal = now;
      lastStep = "";
      held = false;
      el.removeAttribute("data-ad-paused");
      mode = next;
      announce();
      started = before = lastBurst = now;
      // Shown once, it isn't played in again this visit: neither after being played in, nor after its job was watched.
      remember();
      if (next === "in") {
        window.addEventListener("click", skip, true);
        window.addEventListener("keydown", skipKey, true);
        // Its steps are ticked in turn as it closes, not before.
        for (const step of el.querySelectorAll("[data-ad-step][data-done]")) step.setAttribute("data-wait", "");
      } else {
        // A batch at work starts from where it stands: what's analysed already isn't played again.
        known = new Set(latest.current?.analysed);
        queue = [];
        listed = latest.current?.analysed ?? null;
        bursting = false;
        due = 0;
        flashed.clear();
      }
      // With "reduce motion" a job is still followed, for its clock; nothing is held back or dealt.
      if (!calm) el.setAttribute("data-ad-play", next);
      keepRoom("start");
      // The first frame now, before the page is painted: nothing of the finished page shows first.
      tick(now);
    };

    /**
     * The job has finished with the page of the archive on show, and some of what it finished there is still waiting
     * to be played: it's played now, before the archive turns to the page the job has moved on to.
     */
    const pageRead = () =>
      queue.length > 0 &&
      !el.querySelector('[data-ad-tile="waiting"], [data-ad-tile="reading"]') &&
      [...el.querySelectorAll<HTMLElement>('[data-ad-tile="analysed"]')].some((tile) => queue.includes(tile.dataset.adId ?? ""));

    /**
     * What's in the air, drawn: the trail behind each creative on its way to the map, the creative itself, and the
     * ring where one has just landed. With nothing in the air the canvas is put away.
     */
    function sky(now: number) {
      const canvas = part<HTMLCanvasElement>("[data-ad-flights]");
      if (!canvas) return;
      const drop = dropping(now);
      if (!flights.size && !landed.size && !drop) {
        if (drawn) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
        drawn = false;
        canvas.removeAttribute("data-on");
        return;
      }
      canvas.setAttribute("data-on", "");
      const scale = Math.min(2, window.devicePixelRatio || 1),
        w = Math.round(window.innerWidth * scale),
        h = Math.round(window.innerHeight * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      // The look's own colours, as the page is wearing them.
      const { accent, edge, ink, night } = says();
      if (drop && lens?.tile) {
        // Under the lens: the frame it has taken drops out of the strip into it.
        const f = spot(lens.tile),
          g = part('[data-ad-area="ad"] [data-ad-picture]'),
          glass = g ? spot(g) : null,
          frame = { left: f.l - sx, top: f.t - sy, width: f.w, bottom: f.t + f.h - sy };
        if (glass?.w) {
          const x = frame.left + frame.width / 2;
          ctx.save();
          ctx.globalAlpha = drop * 0.9;
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x, frame.bottom);
          ctx.lineTo(glass.l - sx + glass.w / 2, glass.t - sy);
          ctx.stroke();
          drawDot(ctx, x, frame.bottom, 3, accent);
          ctx.restore();
        }
      }
      for (const [key, landing] of landed) {
        const age = (now - landing.at) / 1000;
        if (age >= LANDING.ring) {
          landed.delete(key);
          continue;
        }
        // A ring: what a point leaves behind where it lands.
        const to = centre(landing.mark);
        if (!to) continue;
        ctx.save();
        ctx.globalAlpha = (1 - age / LANDING.ring) * 0.65;
        ctx.beginPath();
        ctx.arc(to[0], to[1], landing.size / 2 + 13 * ease(age / LANDING.ring), 0, Math.PI * 2);
        ctx.strokeStyle = landing.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
      for (const flight of flights.values()) {
        const to = centre(flight.mark);
        if (!to) continue;
        const age = (now - flight.at) / 1000,
          u = ease(age / flight.takes),
          // Where it left, on the page: the window may have been scrolled since.
          from = [flight.from[0] - sx, flight.from[1] - sy] as const,
          picture = flight.kind === "picture" && flight.picture?.complete && flight.picture.naturalWidth > 0 ? flight.picture : null,
          via = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - (flight.kind === "picture" ? 96 : 54) - rnd(flight.seed) * 46] as const,
          at = curveAt(from, via, to, u);
        if (flight.kind === "light") {
          drawTrail(ctx, from, via, to, u, edge, 0.9, 0.5);
          drawDot(ctx, at[0], at[1], 4.5, accent, withAlpha(ink, 0.45));
        } else if (picture) {
          drawTrail(ctx, from, via, to, u, flight.color, 0.5);
          // The picture itself travels: a little turned as it leaves, straight by the time it's there.
          const s = REST * (0.75 + 0.25 * ease(u * 2.2));
          ctx.save();
          ctx.translate(at[0], at[1]);
          ctx.rotate((rnd(flight.seed + 5) - 0.5) * 0.5 * (1 - u));
          ctx.globalAlpha = ease(age / 0.18);
          ctx.fillStyle = withAlpha(night, 0.55);
          ctx.fillRect(-s / 2 + 3, -s / 2 + 5, s, s);
          const side = Math.min(picture.naturalWidth, picture.naturalHeight);
          ctx.drawImage(picture, (picture.naturalWidth - side) / 2, (picture.naturalHeight - side) / 2, side, side, -s / 2, -s / 2, s, s);
          ctx.strokeStyle = flight.color;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(-s / 2, -s / 2, s, s);
          ctx.restore();
        } else {
          drawTrail(ctx, from, via, to, u, flight.color, 0.7);
          drawDot(ctx, at[0], at[1], 7, withAlpha(accent, 0.2));
          drawDot(ctx, at[0], at[1], 3, accent);
        }
      }
      drawn = true;
    }

    /**
     * The map: a creative comes onto it as the first ad that uses it is played. Its mark waits out of sight, the
     * creative is flown from where the reading is to the mark's place, and the mark lands there.
     */
    const map = (p: Play, played: number, reading: HTMLElement | null, now: number) => {
      // Each look says what flies and where from (globals.css, "the page in motion").
      const { flies, leaves } = says(),
        kind: Flight["kind"] = flies === "light" || flies === "picture" ? flies : "spark";
      let from: readonly [number, number] | null = null;
      const marks = el.querySelectorAll<HTMLElement>("[data-ad-mark]");
      // Which marks are here only changes as the count of ads played does (or a mark is drawn, or the arrivals change),
      // so only then are they all gone through; in between, it's the ones in the air and the ones landing.
      const step = `${mode}:${mode === "in" ? Math.floor(played + 1e-9) : known.size}:${marks.length}`;
      if (step === mapped && p.arrivals === mappedArrivals) {
        for (const [key, flight] of flights) {
          if (now - flight.at < flight.takes * 1000) continue;
          const entry = states.get(flight.mark);
          landed.set(key, { mark: flight.mark, at: now, color: flight.color, size: spot(flight.mark).w });
          flights.delete(key);
          flight.mark.dataset.play = "landed";
          if (entry) entry.state = "landed";
          settling.set(key, flight.mark);
        }
        for (const [key, mark] of settling) {
          if (landed.has(key)) continue;
          const entry = states.get(mark);
          if (entry?.state === "landed") {
            mark.removeAttribute("data-play");
            entry.state = "";
          }
          settling.delete(key);
        }
        return sky(now);
      }
      mapped = step;
      mappedArrivals = p.arrivals;
      for (const mark of marks) {
        // What each mark is, and the state the conductor has put it in, is kept (reading the page's own attributes
        // for hundreds of marks at every frame is slow).
        let entry = states.get(mark);
        if (!entry || entry.arrivals !== p.arrivals) {
          const key = mark.dataset.adMark ?? "";
          entry = { key, arrival: p.arrivals.get(key), arrivals: p.arrivals, state: mark.dataset.play ?? "", known: -1, here: false };
          states.set(mark, entry);
        }
        const { key, arrival } = entry;
        if (!arrival) continue;
        let here: boolean;
        if (mode === "in") here = played >= arrival.first + 1;
        else {
          // With a job, it's here once any ad that uses it is known; that only changes as the known ads do.
          if (entry.known !== known.size) {
            entry.known = known.size;
            entry.here = arrival.ads.some((id) => known.has(id));
          }
          here = entry.here;
        }
        const state = entry.state;
        if (!here) {
          if (state !== "waiting") {
            mark.dataset.play = entry.state = "waiting";
            // Its picture is asked for now, whatever flies: the mark lands with it there to be seen.
            picture(mark);
          }
          continue;
        }
        if (state === "waiting") {
          if (!flights.has(key)) {
            from ??= origin(leaves, reading);
            const look = getComputedStyle(mark);
            flights.set(key, {
              mark,
              from,
              at: now,
              takes: FLIGHTS[kind],
              kind,
              seed: arrival.first,
              color: mark.hasAttribute("data-dot") ? look.backgroundColor : look.borderTopColor,
              picture: kind === "picture" ? picture(mark) : null,
            });
          }
          mark.dataset.play = entry.state = "flying";
        } else if (state === "flying") {
          const flight = flights.get(key);
          if (!flight || now - flight.at >= flight.takes * 1000) {
            if (flight?.mark === mark) {
              landed.set(key, { mark, at: now, color: flight.color, size: spot(mark).w });
              flights.delete(key);
            }
            mark.dataset.play = entry.state = "landed";
            settling.set(key, mark);
          }
        } else if (state === "landed" && !landed.has(key)) {
          mark.removeAttribute("data-play");
          entry.state = "";
          settling.delete(key);
        }
      }
      sky(now);
    };
    /** Where a creative leaves from, on the page: where the reading is, as the look shows it; else the archive's side. */
    function origin(leaves: string, reading: HTMLElement | null): readonly [number, number] {
      // (On the page, from the boxes read once; only the reading band, which moves with the reading, is asked afresh.)
      const line = part("[data-ad-band]");
      const shown = (leaves === "edge" || leaves === "line") && line?.hasAttribute("data-on") && line.offsetWidth > 0 ? line.getBoundingClientRect() : null;
      const tile = reading ? spot(reading) : null;
      const wall = part('[data-ad-area="wall"]');
      // From under the lens, once it's showing a creative: the foot of the picture that's up close.
      const picture = leaves === "lens" && lens?.seen ? part('[data-ad-area="ad"] [data-ad-picture]') : null;
      const glass = picture ? spot(picture) : null;
      if (glass?.w) return [glass.l + glass.w / 2, glass.t + glass.h];
      if (shown && leaves === "edge") return [shown.left + sx, shown.top + shown.height / 2 + sy];
      if (shown && leaves === "line") return [shown.right + sx, shown.top + sy];
      if (tile) return [tile.l + tile.w / 2, tile.t + tile.h];
      if (wall) {
        const w = spot(wall);
        return [w.l + w.w, w.t - sy + Math.min(w.h, window.innerHeight) / 2 + sy];
      }
      return [sx, window.innerHeight / 2 + sy];
    }

    /** Whether a card is on screen, with enough of it showing to be seen written. */
    const onScreen = (card: HTMLElement) => {
      const b = spot(card),
        top = b.t - sy;
      return top < window.innerHeight - 24 && top + b.h > 0;
    };
    /**
     * The cards (the patterns found, and the briefs): each is written in its turn. It waits out of sight, rises into
     * place, its line is typed, and then the rest of it is there. Played in, the cards on screen as the run opens
     * each have their moment in it, and one further down the page is written when the reader gets to it. With a job,
     * a card is written when the job brings it. Either way it waits until it's on screen, so it's seen being written,
     * and for the one before it to have begun. Says whether one is being written, or is about to be.
     */
    const cards = (p: Play, t: number, now: number): boolean => {
      const all = [...el.querySelectorAll<HTMLElement>("[data-ad-card]")];
      if (!all.length) return false;
      // Each look says at which pace its stage writes (globals.css, "the page in motion").
      const pace = WRITING[says().light ? "light" : "stage"];
      if (mode === "in" && !slots) slots = all.filter(onScreen).map((card) => card.dataset.adCard ?? "");
      let busy = false;
      for (const card of all) {
        const key = card.dataset.adCard ?? "";
        let at = written.get(key);
        // One that's been written has nothing more asked of it.
        if (at !== undefined && card.dataset.play === "written") continue;
        if (at === undefined) {
          const slot = slots?.indexOf(key) ?? -1;
          const due = mode === "in" ? t >= (slot < 0 ? cardBorn(0, 1) : cardBorn(slot, slots!.length)) : p.cards.includes(key) && !had.has(key);
          // With a job, a card it didn't bring is left as it's drawn.
          if (!due && mode !== "in") continue;
          const seen = due && onScreen(card);
          // It has to have waited out of sight first, if only for a frame: that is where it rises from.
          if (!seen || card.dataset.play !== "waiting" || now - lastCard < CARD_GAP * 1000) {
            if (card.dataset.play !== "waiting") card.dataset.play = "waiting";
            busy ||= seen;
            continue;
          }
          at = lastCard = now;
          written.set(key, at);
          had.add(key);
        }
        const line = card.querySelector("[data-ad-typed]"),
          letters = [...(line?.querySelector("[data-ad-rest]")?.textContent ?? "")],
          age = (now - at) / 1000,
          typed = Math.max(0, Math.min(letters.length, Math.floor((age - pace.waits) * pace.typing)));
        if (typed < letters.length) {
          if (card.dataset.play !== "writing") card.dataset.play = "writing";
          // Before its first letter the line is held open with nothing in it, so the line the page drew stays aside.
          writeText(line?.querySelector<HTMLElement>("[data-ad-roll]") ?? null, letters.slice(0, typed).join("") || "\u200b");
          line?.toggleAttribute("data-writing", age > pace.waits);
          card.style.setProperty("--ad-written", (typed / letters.length).toFixed(3));
          busy = true;
        } else if (card.dataset.play !== "written") {
          card.dataset.play = "written";
          unwrite(line);
          card.style.setProperty("--ad-written", "1");
          lastWritten = now;
        }
      }
      // A card just written is still coming in: the rest of it, and its scores.
      return busy || now - lastWritten < SETTLES_MS;
    };

    /**
     * Under the lens (where the look has one): the panel beside the archive shows the creative the reading has taken,
     * and its labels are written one after another, each with how sure it is, as the stage writes its seven
     * decisions. Played in, a whole number of creatives are read like that across the run, each the one being read
     * as its turn starts; with a job, the last creative of each burst is.
     */
    const upClose = (p: Play, reading: HTMLElement | null, t: number, now: number) => {
      if (!says().lens) {
        if (lens) letGo();
        justRead = null;
        return;
      }
      if (mode === "in") {
        const { turns, each } = lensTurns(),
          on = Math.min(turns - 1, Math.floor(t / each));
        if (on !== turn) {
          turn = on;
          const id = reading?.dataset.adId;
          if (id && id !== lens?.id) take(p, id, started + on * each * 1000, each, reading);
        }
      } else if (justRead) {
        if (justRead !== lens?.id) take(p, justRead, now, LENS.each, el.querySelector<HTMLElement>(`[data-ad-tile][data-ad-id="${justRead}"]`));
        justRead = null;
      }
      if (!lens) return;
      const taken = lens,
        panel = part('[data-ad-area="ad"]'),
        shown = panel?.querySelector<HTMLElement>("[data-ad-shown]");
      if (!shown || shown.dataset.adShown !== taken.id) {
        // The page hasn't drawn it yet. Or it has moved off it since (the reader picked another), and the lens lets go.
        if (taken.seen || now - taken.at > 1500) letGo();
        return;
      }
      taken.seen = true;
      keepRoom(taken.id);
      const since = (now - taken.at) / 1000,
        rows = [...shown.querySelectorAll<HTMLElement>("[data-ad-label]")];
      // The line reads down the creative once, and what it passes is "noticed": the stage's own three places, where
      // and when the stage draws them. They're for show, and say nothing of where anything is in this creative.
      const q = clamp(since / taken.each),
        sweep = lensSweep(q),
        beam = shown.querySelector<HTMLElement>("[data-ad-beam]");
      put(beam, "--ad-beam", sweep.toFixed(4));
      put(beam, "--ad-beaming", q > LENS.reads && sweep < 1 ? "1" : "0");
      shown.querySelectorAll<HTMLElement>("[data-ad-noticed]").forEach((place, i) => {
        put(place, "--ad-seen", noticedAt(NOTICED[i % NOTICED.length], q).toFixed(3));
        put(place, "--ad-nudge", noticedNudge(taken.number, i).toFixed(4));
      });
      let decided = 0;
      rows.forEach((row, i) => {
        const line = row.querySelector("[data-ad-typed]"),
          letters = [...(line?.querySelector("[data-ad-rest]")?.textContent ?? "")],
          age = since - (LENS.opens + i * LENS.apart) * taken.each;
        if (age <= 0) return;
        const typed = Math.min(letters.length, Math.floor(age * TYPING));
        if (typed < letters.length) {
          if (row.dataset.play !== "writing") row.dataset.play = "writing";
          writeText(line?.querySelector<HTMLElement>("[data-ad-roll]") ?? null, letters.slice(0, typed).join("") || "\u200b");
          line?.toggleAttribute("data-writing", true);
          return;
        }
        if (row.dataset.play !== "written") {
          row.dataset.play = "written";
          unwrite(line);
        }
        // Once it's written, how sure Jev is of it fills in.
        const sure = ease((age - letters.length / TYPING) / LENS.sure);
        row.style.setProperty("--ad-sure", sure.toFixed(3));
        if (sure >= 1) decided++;
      });
      const count = panel?.querySelector("[data-ad-decided]");
      writeText(count?.querySelector<HTMLElement>("[data-ad-roll]") ?? null, rows.length ? `${decided} / ${rows.length}` : "");
      count?.toggleAttribute("data-done", rows.length > 0 && decided === rows.length);
    };

    /** Where the reading has got to, shown on the archive: the tile being read, and how far through it. */
    const band = (reading: HTMLElement | null, tiles: HTMLElement[], through: number) => {
      const line = part("[data-ad-band]");
      if (!line) return;
      if (!reading) return line.removeAttribute("data-on");
      // The row it's in, and its place in it: the band crosses a row as that row's tiles are read.
      // The tiles' places are asked of the page once (until it's resized), not at every frame.
      const at = tiles.indexOf(reading),
        here = tileBox(reading),
        top = here.top;
      let from = at,
        to = at;
      while (from > 0 && tileBox(tiles[from - 1]).top === top) from--;
      while (to < tiles.length - 1 && tileBox(tiles[to + 1]).top === top) to++;
      const across = (at - from + through) / (to - from + 1),
        left = tileBox(tiles[from]).left,
        last = tileBox(tiles[to]),
        right = last.left + last.width;
      const x = left + (right - left) * across,
        y = top + here.height * across,
        grid = line.parentElement ? spot(line.parentElement) : null;
      put(line, "--ad-x", `${x.toFixed(1)}px`);
      put(line, "--ad-y", `${y.toFixed(1)}px`);
      // How much of the archive is left past it, so its light stops at the archive's edge.
      put(line, "--ad-room-x", `${Math.max(0, (grid?.w ?? 0) - x).toFixed(1)}px`);
      put(line, "--ad-room-y", `${Math.max(0, (grid?.h ?? 0) - y).toFixed(1)}px`);
      put(line, "--ad-row-y", `${top}px`);
      put(line, "--ad-row-h", `${here.height}px`);
      if (!line.hasAttribute("data-on")) line.setAttribute("data-on", "");
    };

    function tick(real: number) {
      const p = latest.current;
      if (!p || mode === "rest") return;
      const now = advance(real);
      // Held: the page stays as it is, and the clock doesn't run. Nothing is redrawn until it's let go.
      if (held) {
        frame = requestAnimationFrame(tick);
        return;
      }
      // Where things are is read first, before anything is written this frame: the page is laid out as it stands, so
      // the asking costs nothing, and what's been read is kept (a mark, a card, a tile, the archive).
      for (const n of el.querySelectorAll("[data-ad-mark], [data-ad-card], [data-ad-area], [data-ad-tile], [data-ad-picture]")) spot(n);
      const dt = Math.min(0.1, (now - before) / 1000),
        t = (now - started) / 1000;
      before = now;
      const clock = part("[data-ad-clock] [data-ad-roll]");

      if (mode === "live") {
        // What the page has been handed since the last frame: ads analysed that haven't been played.
        if (p.analysed !== listed) {
          listed = p.analysed;
          for (const id of p.analysed) if (!known.has(id) && !queue.includes(id)) queue.push(id);
        }
        if (calm) {
          for (const id of queue) known.add(id);
          queue = [];
        } else if (bursting) {
          due += BURST.rate * dt;
          while (due >= 1 && queue.length) {
            const id = queue.shift()!;
            known.add(id);
            flashed.set(id, now);
            lastPlayed = id;
            due -= 1;
          }
          if (!queue.length) {
            bursting = false;
            lastBurst = now;
            due = 0;
            // The last creative of the burst is the one the lens takes next, where a look has one.
            justRead = lastPlayed;
          }
        } else if (burstDue(queue.length, (now - lastBurst) / 1000, !p.job) || pageRead()) bursting = true;
        else if (!queue.length) lastBurst = now;

        // The clock runs while the work does: from where this stretch of it began.
        const since = p.job && p.stretch && Date.now() - p.stretch.newest < BREAK_MS ? p.stretch.from : null;
        const whole = Math.floor(now / 1000);
        if (since === null) writeText(clock, "");
        else if (!calm || whole !== second) writeText(clock, clockText(Math.max(0, Date.now() - since) / 1000));
        second = whole;
        if (calm) {
          if (!p.job) return rest();
          frame = requestAnimationFrame(tick);
          return;
        }
      }

      const share = mode === "in" ? rushShare(t) : 1;
      const played = mode === "in" ? p.analysed.length * share : known.size;
      if (mode === "in") {
        // The line is the clip's own clock, as on the stage; the clock turns up to how long the reading really took.
        part("[data-ad-track]")?.style.setProperty("--ad-played", Math.min(1, t / RUSH_SECONDS).toFixed(4));
        if (p.took !== null) writeText(clock, clockText(p.took * share));
        // Each step that's done is ticked in turn as the run closes.
        p.done.forEach((key, i) => {
          if (t >= RUSH_SECONDS - CLOSE.last + i * CLOSE.apart) part(`[data-ad-step="${key}"][data-wait]`)?.removeAttribute("data-wait");
        });
      }

      // The counters, each by its name, and the bars.
      // (Every figure and bar moves a whole ad at a time, so they're only worked out when the count has moved on, or
      // the page has drawn a counter, or new figures.)
      const counts = el.querySelectorAll<HTMLElement>("[data-ad-count]"),
        bars = el.querySelectorAll<HTMLElement>("[data-ad-bar]"),
        step = `${Math.floor(played + 1e-9)}:${counts.length}:${bars.length}`;
      if (step !== lastStep || p.figure !== lastFigure) {
        lastStep = step;
        lastFigure = p.figure;
        for (const count of counts) {
          const text = p.figure(count.dataset.adCount ?? "", played),
            box = text === null ? null : count.querySelector<HTMLElement>("[data-ad-roll]");
          if (box) writeRoll(box, text!, now);
        }
        for (const bar of bars) {
          const grown = p.bar(bar.dataset.adBar ?? "", played);
          if (grown !== null) bar.style.setProperty("--ad-grown", grown.toFixed(4));
        }
      }

      // The archive: read up to the playhead, the next tile being read, the rest still to come.
      const tiles = [...el.querySelectorAll<HTMLElement>('[data-ad-tile="analysed"]')];
      let reading: HTMLElement | null = null,
        through = 0;
      if (mode === "in") {
        // The tiles on show stand for the whole batch: they're read across the whole run, in their order.
        const at = share * (tiles.length + 1);
        through = at - Math.floor(at);
        tiles.forEach((tile, j) => {
          const state = at >= j + 1 ? "read" : j === Math.floor(at) ? "reading" : "unread";
          if (state === "reading") reading = tile;
          if (tile.dataset.play !== state) tile.dataset.play = state;
        });
      } else {
        // A tile waits, unread, until the burst its ad is in; then it's read, and lit for a moment.
        through = Math.min(1, due);
        for (const tile of tiles) {
          const id = tile.dataset.adId ?? "";
          const lit = flashed.get(id);
          const state = queue.includes(id) ? (bursting && queue[0] === id ? "reading" : "unread") : lit !== undefined && now - lit < 1500 ? "read" : null;
          if (state === "reading") reading = tile;
          if (state === null) tile.removeAttribute("data-play");
          else if (tile.dataset.play !== state) tile.dataset.play = state;
        }
      }
      band(reading, tiles, through);
      upClose(p, reading, t, now);
      map(p, played, reading, now);
      const writing = cards(p, t, now);

      if (mode === "in" && t >= RUSH_SECONDS) return rest();
      // A job that has ended, with all it did played: the page is as the database has it, and this lets go. Not
      // before what its last burst set going is over: a creative in the air, a card being written, a creative the
      // lens has only just taken.
      const settling = flights.size > 0 || landed.size > 0 || writing || (lens !== null && now - lens.at < lens.each * 1000);
      if (mode === "live" && !p.job && !queue.length && !settling) return rest();
      frame = requestAnimationFrame(tick);
    }

    toggle.current = () => {
      if (mode === "rest") return;
      held = !held;
      el.toggleAttribute("data-ad-paused", held);
      announce();
    };
    again.current = () => {
      const p = latest.current;
      // A job is followed, not replayed. With less motion asked for, nothing is played.
      if (calm || !p || p.job || !p.analysed.length) return;
      rest();
      begin("in");
    };
    conductor.current = {
      /** A job has started on a batch that was at rest (or being played in): follow it. */
      wake() {
        if (mode === "live" || !latest.current?.job) return;
        rest();
        begin("live");
      },
      /**
       * The page has been drawn again. At rest with no job running, the cards it holds are its own. (One that turns
       * up with a job running is the job's, and is written out: even if it got there before the page saw the job.)
       */
      note() {
        const p = latest.current;
        if (mode === "rest" && p && !p.job) for (const key of p.cards) had.add(key);
      },
    };
    if (first.job) begin("live");
    else if (playIn.current) begin("in");
    return () => {
      rest();
      conductor.current = null;
      again.current = () => {};
      toggle.current = () => {};
      watcher.disconnect();
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", scrolled);
    };
  }, [root, runId, status]);

  useEffect(() => {
    if (working) conductor.current?.wake();
  }, [working]);

  return { replay, pause, status };
}
