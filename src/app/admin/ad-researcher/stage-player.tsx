"use client";

/**
 * Ad Researcher · the stage and its player.
 *
 * The recording studio's player: the engine (motion.ts) drawing one canvas
 * from one clock, with its lengths, speeds, scrubber, keys, recording and
 * clean view. It is the studio's alone. The research page has no player: it
 * moves by itself, with what a batch is really doing (live-stage.tsx).
 *
 * The pictures are real; every count, label, date and score on the stage is
 * simulated, and the stage says so itself, in the picture and under it.
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import {
  LENGTHS,
  SPEEDS,
  emptyLibrary,
  paint,
  readTheme,
  stageSize,
  urlLibrary,
  warmUp,
  type Library,
  type Look,
  type Theme,
} from "@/lib/ad-researcher/motion";
import { cn } from "@/lib/utils";

export type StageSettings = { portrait: boolean; duration: number; speed: number };

/** What a page can ask of the player it shows. */
export type StageHandle = {
  /** Play from the top: what a newly picked look does. */
  playFromTop: () => void;
};

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const field = "rounded-field border border-line bg-paper px-2 py-1.5 text-[13px] text-ink disabled:opacity-50";
/** The player's quiet buttons. A page's own controls beside them wear the same. */
export const stageButton =
  "rounded-full border border-line-strong bg-paper px-3.5 py-1.5 text-[13px] font-semibold text-ink hover:bg-paper-raised disabled:opacity-50";

/** Formats the recorder may produce, best first. */
const VIDEO_TYPES = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

export function StagePlayer({
  ref,
  look: worn,
  images,
  from,
  initial,
  clean,
  onClean,
  framing = false,
  recordable = false,
  tools,
  onSettings,
  onLibrary,
  onRepaint,
  onRecording,
  empty,
}: {
  ref?: Ref<StageHandle>;
  /** The look to play: the remembered one, which the look picker changes. A recording keeps the look it started in. */
  look: Look;
  /** The stage's pictures: prepared frames of analysed ads. With none, it plays on empty frames. */
  images: string[];
  /** Whose pictures they are, for the line under the stage: a creator's name, or "every creator". */
  from: string;
  /** How it opens. The length and speed can be changed on the player; the frame too, where it's offered. */
  initial: StageSettings;
  /** The clean view: nothing on screen but the stage. The page owns it, since its address remembers it. */
  clean: boolean;
  onClean: (clean: boolean) => void;
  /** Offer portrait as well as landscape. */
  framing?: boolean;
  /** Offer to record the stage as a video file. */
  recordable?: boolean;
  /** Controls only this page has, beside the stage's own. */
  tools?: ReactNode;
  /** The frame, length or speed changed. */
  onSettings?: (settings: StageSettings) => void;
  /** The stage's images are in: a look picker beside the player can paint its previews from them. */
  onLibrary?: (library: Library) => void;
  /** More of them have arrived since: paint those previews again. */
  onRepaint?: () => void;
  /** A recording started or ended. */
  onRecording?: (recording: boolean) => void;
  /** Said under the stage when there are no pictures for it yet. */
  empty?: string;
}) {
  // A recording keeps the look it started in, whatever is switched elsewhere meanwhile.
  const [held, setHeld] = useState<Look | null>(null);
  const look = held ?? worn;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const monoRef = useRef<HTMLSpanElement>(null);

  const [portraitWanted, setPortrait] = useState(initial.portrait);
  const [duration, setDuration] = useState(initial.duration);
  const [speed, setSpeed] = useState(initial.speed);
  // In the clean view, nothing has moved for a moment: the way back and the pointer step aside, so a screen
  // recording shows only the stage.
  const [idle, setIdle] = useState(false);
  const [ready, setReady] = useState(false);

  const [playing, setPlayingState] = useState(false);
  const [shown, setShown] = useState(0);
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const portrait = look !== "reference" && portraitWanted;
  const { W, H } = stageSize(look, portrait);

  // The loop reads these, so a frame never waits for React.
  const elapsedRef = useRef(0);
  const playingRef = useRef(false);
  const lastRef = useRef(0);
  const libRef = useRef<Library | null>(null);
  const themeRef = useRef<Theme | null>(null);
  const sceneRef = useRef({ look, portrait, duration, speed });
  const recorderRef = useRef<{ rec: MediaRecorder; cancelled: boolean } | null>(null);
  // What the page asked to be told, and whether the clean view is on: read when something happens, not when drawn.
  const page = useRef({ clean, onClean, onSettings, onLibrary, onRepaint, onRecording });
  useEffect(() => {
    page.current = { clean, onClean, onSettings, onLibrary, onRepaint, onRecording };
  });

  /** Into or out of the clean view. Either way the way back starts in sight. */
  const showClean = useCallback((next: boolean) => {
    setIdle(false);
    page.current.onClean(next);
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current,
      lib = libRef.current,
      theme = themeRef.current;
    if (!canvas || !lib || !theme) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const s = sceneRef.current;
    paint(ctx, canvas.width, canvas.height, { look: s.look, portrait: s.portrait, elapsed: elapsedRef.current, duration: s.duration }, theme, lib);
  }, []);

  const setPlaying = useCallback((value: boolean) => {
    playingRef.current = value;
    lastRef.current = performance.now();
    setPlayingState(value);
  }, []);

  /* the canvas follows the look and framing; a recording draws at the stage's own size */
  useEffect(() => {
    sceneRef.current = { look, portrait, duration, speed };
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = stageSize(look, portrait);
    const ratio = recording ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(size.W * ratio);
    canvas.height = Math.round(size.H * ratio);
    draw();
  }, [look, portrait, duration, speed, recording, draw]);

  /* load the images once, then start */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await document.fonts.ready;
      if (cancelled || !monoRef.current) return;
      themeRef.current = readTheme(document.documentElement, monoRef.current);
      // With no analysed ads yet there are no pictures, and the stage plays on empty frames.
      let lib: Library = emptyLibrary;
      if (images.length) {
        const loading = urlLibrary(images, () => {
          if (!playingRef.current) requestAnimationFrame(draw);
        });
        lib = loading;
        warmUp(loading, sceneRef.current.look);
        const started = performance.now();
        await new Promise<void>((resolve) => {
          const check = () => (loading.idle() || performance.now() - started > 12_000 ? resolve() : setTimeout(check, 80));
          check();
        });
      }
      if (cancelled) return;
      libRef.current = lib;
      page.current.onLibrary?.(lib);
      setReady(true);
      draw();
      // The images keep arriving after the first few; paint the previews again once they have.
      if (lib.size) setTimeout(() => !cancelled && page.current.onRepaint?.(), 2500);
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
        if (elapsedRef.current >= s.duration) {
          setPlaying(false);
          if (recorderRef.current?.rec.state === "recording") recorderRef.current.rec.stop();
        }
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

  /* the page hears of the frame, length and speed, and of a recording */
  useEffect(() => {
    page.current.onSettings?.({ portrait, duration, speed });
  }, [portrait, duration, speed]);
  useEffect(() => {
    page.current.onRecording?.(recording);
  }, [recording]);

  /* in the clean view, once the pointer and the keys have been still for a moment, the way back and the pointer step
     aside. Any movement or key brings them back; Esc and C always work. */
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
    if (!ready || recording) return;
    if (elapsedRef.current >= sceneRef.current.duration) elapsedRef.current = 0;
    setPlaying(!playingRef.current);
  }, [ready, recording, setPlaying]);

  const restart = useCallback(() => {
    if (!ready || recording) return;
    elapsedRef.current = 0;
    setPlaying(true);
    draw();
  }, [ready, recording, setPlaying, draw]);

  const cancelRecording = useCallback(() => {
    const r = recorderRef.current;
    if (!r) return;
    r.cancelled = true;
    if (r.rec.state === "recording") r.rec.stop();
    setPlaying(false);
  }, [setPlaying]);

  /* keys: Space pauses, R restarts, C hides the controls, Esc brings them back. None is taken while something is being
     typed or a window is open over the page. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,dialog[open]")) return;
      if (recorderRef.current) {
        if (e.key === "Escape") cancelRecording();
        return;
      }
      const key = e.key.toLowerCase();
      if (e.code === "Space" && !target.closest("button,[role=button],a,summary")) {
        e.preventDefault();
        togglePlay();
      } else if (key === "r") restart();
      else if (key === "c") showClean(!page.current.clean);
      else if (e.key === "Escape") showClean(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, restart, cancelRecording, showClean]);

  /* a newly picked look plays from the top. The picker has already remembered it, for the stage and both pages. */
  useImperativeHandle(
    ref,
    () => ({
      playFromTop() {
        elapsedRef.current = 0;
        if (ready) setPlaying(true);
      },
    }),
    [ready, setPlaying],
  );

  /** Records the canvas itself at the chosen look, length and speed, then saves the file. */
  const record = () => {
    const canvas = canvasRef.current;
    if (!canvas || !ready || recording) return;
    const type = typeof MediaRecorder === "undefined" ? undefined : VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    if (!type || typeof canvas.captureStream !== "function") {
      setNote("This browser can't record the animation. Press C for the clean view and screen-record it instead.");
      return;
    }
    // Draw at the stage's own size before the stream starts, so the file keeps one size.
    canvas.width = W;
    canvas.height = H;
    elapsedRef.current = 0;
    draw();
    let stream: MediaStream;
    try {
      stream = canvas.captureStream(60);
    } catch {
      setNote("These images can't be recorded from the browser. Press C for the clean view and screen-record it instead.");
      return;
    }
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16_000_000 });
    const chunks: Blob[] = [];
    const entry = { rec, cancelled: false };
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      recorderRef.current = null;
      setRecording(false);
      setHeld(null);
      if (entry.cancelled || !chunks.length) {
        setNote(entry.cancelled ? "Recording cancelled." : "The recording came back empty. Try again, or screen-record the clean view.");
        return;
      }
      const ext = type.startsWith("video/mp4") ? "mp4" : "webm";
      const blob = new Blob(chunks, { type: type.split(";")[0] });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `ad-researcher-${look}-${portrait ? "portrait" : "wide"}-${duration}s-${speed}x.${ext}`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
      setNote(`Saved ${a.download}: ${Math.round(duration / speed)} seconds, ${(blob.size / 1e6).toFixed(1)} MB.`);
    };
    recorderRef.current = entry;
    setRecording(true);
    setHeld(look);
    setNote(null);
    rec.start(500);
    setPlaying(true);
  };

  const status = !ready
    ? "Preparing the image cache…"
    : images.length
      ? `${fmt(images.length)} ${images.length === 1 ? "image" : "images"} from ${from} · every figure on the stage is simulated · no paid calls`
      : "No images yet · the stage plays on empty frames · no paid calls";
  const ended = shown >= duration;
  const left = Math.max(0, (duration - shown) / speed);

  return (
    <>
      <span ref={monoRef} className="hidden font-mono" aria-hidden />

      <section className={cn("scroll-mt-24", !clean && "overflow-hidden rounded-card border border-line bg-paper")} aria-label="Animation player" data-stage-player="">
        <div className={cn("flex flex-wrap items-center justify-between gap-3 border-b border-line p-3", clean && "hidden")}>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              disabled={!ready || recording}
              className="min-w-[104px] rounded-full bg-forest px-4 py-1.5 text-[13px] font-bold text-ink disabled:opacity-50"
            >
              {!ready ? "Loading…" : playing ? "Ⅱ Pause" : ended ? "↺ Replay" : "▶ Play"}
            </button>
            <button type="button" onClick={restart} disabled={!ready || recording} className={stageButton} aria-label="Restart animation">
              ↺
            </button>
            <label className="flex items-center gap-2 text-[12px] text-ink-soft">
              Length
              <select
                className={field}
                value={duration}
                disabled={recording}
                onChange={(e) => {
                  elapsedRef.current = 0;
                  setDuration(Number(e.target.value));
                }}
              >
                {LENGTHS.map((d) => (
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
                disabled={recording}
                onChange={(e) => {
                  lastRef.current = performance.now();
                  setSpeed(Number(e.target.value));
                }}
              >
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {framing ? (
              <label className="flex items-center gap-2 text-[12px] text-ink-soft">
                Frame
                <select
                  className={field}
                  value={portrait ? "portrait" : "wide"}
                  disabled={look === "reference" || recording}
                  onChange={(e) => setPortrait(e.target.value === "portrait")}
                  title={look === "reference" ? "The light look is landscape only" : undefined}
                >
                  <option value="wide">Landscape</option>
                  <option value="portrait">Portrait</option>
                </select>
              </label>
            ) : null}
            {tools}
            <button type="button" className={stageButton} onClick={() => showClean(true)} disabled={recording} title="Hide the controls (C)">
              Clean view ↗
            </button>
            {!recordable ? null : recording ? (
              <button type="button" className="rounded-full bg-clay px-3.5 py-1.5 text-[13px] font-semibold text-paper" onClick={cancelRecording}>
                ■ Stop · {Math.ceil(left)}s left
              </button>
            ) : (
              <button type="button" className={stageButton} onClick={record} disabled={!ready}>
                ● Record video
              </button>
            )}
          </div>
        </div>

        <div
          className={cn(
            clean
              ? // The stage's own background, in the app's values: the page around it may be wearing a different look.
                cn(
                  "fixed inset-0 z-[70] grid place-items-center",
                  look === "reference" ? "bg-(--portal-paper-raised)" : "bg-(--ad-stage)",
                  idle && "cursor-none",
                )
              : "relative mx-auto",
          )}
          style={clean ? undefined : { maxWidth: portrait ? 810 : undefined }}
        >
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Simulated ad research animation: creatives being read, each one landing on a pattern map, and example briefs being written. Not real Jev results."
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
            disabled={!ready || recording}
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
          <span role="status">{recording ? `Recording · keep this tab in front · Esc cancels` : status}</span>
          <span>Space: pause · R: restart · C: clean view</span>
        </p>
      </section>

      {note ? (
        <p role="status" className={cn("rounded-card border border-line bg-paper-raised px-4 py-3 text-[13px] text-ink", clean && "hidden")}>
          {note}
        </p>
      ) : null}
      {empty && ready && !images.length ? (
        <p role="status" className={cn("rounded-card border border-line bg-paper-raised px-4 py-3 text-[13px] text-ink", clean && "hidden")} data-studio-empty="">
          {empty}
        </p>
      ) : null}

      {clean ? (
        <button
          type="button"
          onClick={() => showClean(false)}
          title="Back to the controls (C or Esc). It steps aside while nothing moves, so it stays out of a screen recording."
          className={cn(
            "fixed bottom-3 right-3 z-[80] rounded-full border border-line bg-paper px-3 py-1.5 text-[11px] text-ink-soft transition-opacity duration-500 hover:opacity-100 focus-visible:opacity-100",
            idle ? "opacity-0" : "opacity-40",
          )}
          data-idle={idle ? "" : undefined}
        >
          Controls · C
        </button>
      ) : null}
    </>
  );
}
