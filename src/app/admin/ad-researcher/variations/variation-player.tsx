"use client";

/**
 * Ad Researcher · Variations: the motion studies' player.
 *
 * One canvas drawn from one clock (variations-paint.ts): play and pause,
 * start again, the length (20, 40 or 80 seconds), the speed (1× to 3×), the
 * frame (landscape or portrait; the light study is landscape only), a
 * scrubber, and the clean view. Space pauses, R restarts, C hides the
 * controls. The pictures are the batch's analysed creatives and every figure
 * is the batch's own; nothing here calls a paid provider.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyLibrary, readTheme, urlLibrary, type Library, type Theme } from "@/lib/ad-researcher/motion";
import { VARIATION_LENGTHS, VARIATION_SPEEDS, variationSize, type Variant, type VariationFacts } from "@/lib/ad-researcher/variations";
import { paintVariation } from "@/lib/ad-researcher/variations-paint";
import { cn } from "@/lib/utils";

export type VariationSettings = { portrait: boolean; duration: number; speed: number };

/** The players' quiet buttons, beside the lime one. */
export const quietButton =
  "rounded-full border border-line-strong bg-paper px-3.5 py-1.5 text-[13px] font-semibold text-ink hover:bg-paper-raised disabled:opacity-50";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const field = "rounded-field border border-line bg-paper px-2 py-1.5 text-[13px] text-ink disabled:opacity-50";

/** The images the studies show first, so playback starts with them loaded. */
function warmUp(lib: Library, variant: Variant) {
  for (let i = 0; i < 110; i++) lib.request(i);
  for (let i = 335; i < 365; i++) lib.request(i);
  if (variant === "reference") for (let row = 0; row < 6; row++) for (let ahead = 0; ahead < 9; ahead++) lib.request(45 + row * 139 + ahead);
}

export function VariationPlayer({
  variant,
  images,
  facts,
  avatar,
  initial,
  clean,
  onClean,
  onSettings,
}: {
  variant: Variant;
  /** The batch's analysed creatives; with none, the studies play on empty frames. */
  images: string[];
  facts: VariationFacts;
  /** The creator's picture, for the light study's header. */
  avatar: string | null;
  initial: VariationSettings;
  clean: boolean;
  onClean: (clean: boolean) => void;
  onSettings?: (settings: VariationSettings) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const monoRef = useRef<HTMLSpanElement>(null);
  const [portraitWanted, setPortrait] = useState(initial.portrait);
  const [duration, setDuration] = useState(initial.duration);
  const [speed, setSpeed] = useState(initial.speed);
  const [ready, setReady] = useState(false);
  const [playing, setPlayingState] = useState(false);
  const [shown, setShown] = useState(0);
  const [idle, setIdle] = useState(false);
  const portrait = variant !== "reference" && portraitWanted;
  const { W, H } = variationSize(variant, portrait);

  // The loop reads these, so a frame never waits for React.
  const elapsedRef = useRef(0);
  const playingRef = useRef(false);
  const lastRef = useRef(0);
  const libRef = useRef<Library | null>(null);
  const themeRef = useRef<Theme | null>(null);
  const avatarRef = useRef<HTMLImageElement | null>(null);
  const sceneRef = useRef({ variant, portrait, duration, speed, facts });
  const page = useRef({ clean, onClean, onSettings });
  useEffect(() => {
    page.current = { clean, onClean, onSettings };
  });

  const draw = useCallback(() => {
    const canvas = canvasRef.current,
      lib = libRef.current,
      theme = themeRef.current;
    if (!canvas || !lib || !theme) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const s = sceneRef.current;
    paintVariation(ctx, canvas.width, canvas.height, { variant: s.variant, portrait: s.portrait, elapsed: elapsedRef.current, duration: s.duration }, theme, lib, s.facts, avatarRef.current);
  }, []);

  const setPlaying = useCallback((value: boolean) => {
    playingRef.current = value;
    lastRef.current = performance.now();
    setPlayingState(value);
  }, []);

  /* the canvas follows the study and its frame */
  useEffect(() => {
    sceneRef.current = { variant, portrait, duration, speed, facts };
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = variationSize(variant, portrait);
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(size.W * ratio);
    canvas.height = Math.round(size.H * ratio);
    draw();
  }, [variant, portrait, duration, speed, facts, draw]);

  /* a newly picked study plays from the top */
  const firstVariant = useRef(variant);
  useEffect(() => {
    if (firstVariant.current === variant) return;
    firstVariant.current = variant;
    elapsedRef.current = 0;
    if (libRef.current) {
      warmUp(libRef.current, variant);
      setPlaying(true);
    }
  }, [variant, setPlaying]);

  /* the creator's picture, for the light study */
  useEffect(() => {
    avatarRef.current = null;
    if (!avatar) return;
    const img = new Image();
    img.src = avatar;
    img
      .decode()
      .then(() => {
        avatarRef.current = img;
        if (!playingRef.current) draw();
      })
      .catch(() => {});
  }, [avatar, draw]);

  /* load the images once, then start */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await document.fonts.ready;
      if (cancelled || !monoRef.current) return;
      themeRef.current = readTheme(document.documentElement, monoRef.current);
      let lib: Library = emptyLibrary;
      if (images.length) {
        const loading = urlLibrary(images, () => {
          if (!playingRef.current) requestAnimationFrame(draw);
        });
        lib = loading;
        warmUp(loading, sceneRef.current.variant);
        const started = performance.now();
        await new Promise<void>((resolve) => {
          const check = () => (loading.idle() || performance.now() - started > 12_000 ? resolve() : setTimeout(check, 80));
          check();
        });
      }
      if (cancelled) return;
      libRef.current = lib;
      setReady(true);
      draw();
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [images, draw, setPlaying]);

  /* the clock */
  useEffect(() => {
    let raf = 0,
      uiTime = 0;
    const frame = (now: number) => {
      if (playingRef.current && !document.hidden) {
        const s = sceneRef.current;
        elapsedRef.current = Math.min(s.duration, elapsedRef.current + Math.min((now - lastRef.current) / 1000, 0.08) * s.speed);
        draw();
        if (elapsedRef.current >= s.duration) setPlaying(false);
      }
      lastRef.current = now;
      if (now - uiTime > 90) {
        setShown(elapsedRef.current);
        uiTime = now;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const wake = () => (lastRef.current = performance.now());
    document.addEventListener("visibilitychange", wake);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [draw, setPlaying]);

  useEffect(() => {
    page.current.onSettings?.({ portrait: portraitWanted, duration, speed });
  }, [portraitWanted, duration, speed]);

  /* in the clean view, once nothing has moved for a moment, the way back and the pointer step aside */
  useEffect(() => {
    if (!clean) return;
    let timer = setTimeout(() => setIdle(true), 2500);
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), 2500);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [clean]);

  const togglePlay = useCallback(() => {
    if (!ready) return;
    if (elapsedRef.current >= sceneRef.current.duration) elapsedRef.current = 0;
    setPlaying(!playingRef.current);
  }, [ready, setPlaying]);
  const restart = useCallback(() => {
    if (!ready) return;
    elapsedRef.current = 0;
    setPlaying(true);
    draw();
  }, [ready, setPlaying, draw]);

  /* keys: Space pauses, R restarts, C hides the controls, Esc brings them back */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (e.code === "Space" && !target.closest("button,[role=button],a,summary")) {
        e.preventDefault();
        togglePlay();
      } else if (key === "r") restart();
      else if (key === "c") {
        setIdle(false);
        page.current.onClean(!page.current.clean);
      } else if (e.key === "Escape") page.current.onClean(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, restart]);

  const ended = shown >= duration;
  const status = !ready
    ? "Preparing the image cache…"
    : images.length
      ? `${fmt(images.length)} ${images.length === 1 ? "creative" : "creatives"} of ${facts.name} · the batch's own figures · no paid calls`
      : "No analysed creatives yet · the stage plays on empty frames · no paid calls";

  return (
    <>
      <span ref={monoRef} className="hidden font-mono" aria-hidden />
      <section className={cn(!clean && "overflow-hidden rounded-card border border-line bg-paper")} aria-label="Animation preview" data-variation-player={variant}>
        <div className={cn("flex flex-wrap items-center justify-between gap-3 border-b border-line p-3", clean && "hidden")}>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              disabled={!ready}
              className="min-w-[104px] rounded-full bg-forest px-4 py-1.5 text-[13px] font-bold text-ink disabled:opacity-50"
            >
              {!ready ? "Loading images…" : playing ? "Ⅱ Pause" : ended ? "↺ Replay" : "▶ Play"}
            </button>
            <button type="button" onClick={restart} disabled={!ready} className={quietButton} aria-label="Restart animation">
              ↺
            </button>
            <label className="flex items-center gap-2 text-[12px] text-ink-soft">
              Length
              <select
                className={field}
                value={duration}
                onChange={(e) => {
                  elapsedRef.current = 0;
                  setDuration(Number(e.target.value));
                  setShown(0);
                }}
              >
                {VARIATION_LENGTHS.map((d) => (
                  <option key={d} value={d}>
                    {d}s
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[12px] text-ink-soft">
              Speed
              <select
                className={field}
                value={speed}
                onChange={(e) => {
                  lastRef.current = performance.now();
                  setSpeed(Number(e.target.value));
                }}
              >
                {VARIATION_SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[12px] text-ink-soft">
              Frame
              <select
                className={field}
                value={portrait ? "portrait" : "wide"}
                disabled={variant === "reference"}
                onChange={(e) => setPortrait(e.target.value === "portrait")}
                title={variant === "reference" ? "The light study is landscape only" : undefined}
              >
                <option value="wide">Landscape</option>
                <option value="portrait">Portrait</option>
              </select>
            </label>
            <button type="button" className={quietButton} onClick={() => page.current.onClean(true)} title="Hide the controls (C)">
              Clean view ↗
            </button>
          </div>
        </div>

        <div
          className={cn(
            clean
              ? cn("fixed inset-0 z-[70] grid place-items-center", variant === "reference" ? "bg-paper-raised" : "bg-ink", idle && "cursor-none")
              : "relative mx-auto",
          )}
          style={clean ? undefined : { maxWidth: portrait ? 810 : undefined }}
        >
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`${facts.name}'s ad research, animated: the batch's analysed creatives, its creative map and what was written from it.`}
            className="block h-auto w-full"
            style={{ aspectRatio: `${W} / ${H}`, ...(clean ? { width: `min(100vw, ${((W / H) * 100).toFixed(2)}vh)` } : {}) }}
          />
          {!ready ? (
            <div role="status" className="absolute inset-0 grid place-items-center bg-paper/90 font-mono text-[13px] text-ink">
              Preparing the image cache…
            </div>
          ) : null}
        </div>

        <div className={cn("flex items-center gap-3 px-4 py-3 font-mono text-[11px] text-ink-faint", clean && "hidden")}>
          <output>{clock(shown)}</output>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.01}
            value={Math.min(shown, duration)}
            disabled={!ready}
            aria-label="Animation position"
            className="w-full accent-ink"
            onChange={(e) => {
              elapsedRef.current = Number(e.target.value);
              setPlaying(false);
              setShown(elapsedRef.current);
              draw();
            }}
          />
          <span>{clock(duration)}</span>
        </div>
        <p className={cn("flex flex-wrap justify-between gap-2 px-4 pb-3 text-[11px] text-ink-faint", clean && "hidden")}>
          <span role="status">{status}</span>
          <span>Space: pause · R: restart · C: clean view</span>
        </p>
      </section>
      {clean ? (
        <button
          type="button"
          onClick={() => page.current.onClean(false)}
          title="Back to the controls (C or Esc)"
          className={cn(
            "fixed bottom-3 right-3 z-[80] rounded-full border border-line bg-paper px-3 py-1.5 text-[11px] text-ink-soft transition-opacity duration-500 hover:opacity-100 focus-visible:opacity-100",
            idle ? "opacity-0" : "opacity-40",
          )}
        >
          Controls · C
        </button>
      ) : null}
    </>
  );
}
