"use client";

/**
 * Ad Researcher · Variations: pick how a batch plays.
 *
 * Five cards, one for each setup: the four motion studies (Reference / Light,
 * Control room, Creative stream, Under the lens) and the replay of the run.
 * The picked one plays below, on the batch's own creatives and saved results.
 * The address remembers the batch, the setup and the player's settings, so a
 * set-up can be bookmarked or sent to whoever is showing it. C hides
 * everything but the animation, for showing it full size or recording it.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Tense } from "@/lib/ad-researcher/core";
import { emptyLibrary, readTheme, urlLibrary, withAlpha, type Library, type Theme } from "@/lib/ad-researcher/motion";
import { SETUPS, variationSize, type Setup, type VariationFacts } from "@/lib/ad-researcher/variations";
import { paintVariation } from "@/lib/ad-researcher/variations-paint";
import { cn } from "@/lib/utils";
import { ReplayRun, type ReplayAd, type ReplaySettings } from "./replay-run";
import { VariationPlayer, type VariationSettings } from "./variation-player";

const field = "rounded-field border border-line bg-paper px-2 py-1.5 text-[13px] text-ink";
/** As many pictures as a card's preview can tell apart. */
const PREVIEW_PICTURES = 48;

export type VariationsInitial = VariationSettings & ReplaySettings & { setup: Setup; clean: boolean };

export function Variations({
  runs,
  run,
  images,
  facts,
  ads,
  tense,
  cost,
  avatar,
  initial,
}: {
  /** The batches to choose from, each named as its creator. */
  runs: { id: string; name: string }[];
  run: { id: string; name: string };
  /** The batch's analysed creatives, in the order they were analysed. */
  images: string[];
  facts: VariationFacts;
  /** Its analysed ads, for the replay. */
  ads: ReplayAd[];
  tense: Tense;
  cost: number | null;
  avatar: string | null;
  initial: VariationsInitial;
}) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup>(initial.setup);
  const [clean, setClean] = useState(initial.clean);
  const [player, setPlayer] = useState<VariationSettings>({ portrait: initial.portrait, duration: initial.duration, speed: initial.speed });
  const [replay, setReplay] = useState<ReplaySettings>({ style: initial.style, seconds: initial.seconds });

  /* the address keeps the batch, the setup and the settings */
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("run", run.id);
    url.searchParams.set("variant", setup);
    url.searchParams.set("format", player.portrait ? "portrait" : "wide");
    url.searchParams.set("duration", String(player.duration));
    url.searchParams.set("speed", String(player.speed));
    url.searchParams.set("scan", replay.style);
    url.searchParams.set("seconds", String(replay.seconds));
    if (clean) url.searchParams.set("clean", "1");
    else url.searchParams.delete("clean");
    window.history.replaceState(null, "", url);
  }, [run.id, setup, player, replay, clean]);

  /* the clean view hides the app's own bar too */
  useEffect(() => {
    document.documentElement.toggleAttribute("data-clean-view", clean);
    if (clean) window.scrollTo({ top: 0, behavior: "instant" });
    return () => document.documentElement.removeAttribute("data-clean-view");
  }, [clean]);

  const empty = !facts.ads;

  return (
    <div className="space-y-6 pb-16" data-variations="">
      <div className={cn("flex flex-wrap items-center justify-between gap-3", clean && "hidden")}>
        <div className="flex items-center gap-3">
          <span className="inline-block size-3 rounded-sm bg-forest" aria-hidden />
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Ad Researcher</h1>
          <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">/ Variations</span>
        </div>
        <Link href={`/admin/ad-researcher?run=${run.id}`} className="text-[13px] font-semibold text-ink-soft hover:text-ink">
          ← Back to research
        </Link>
      </div>

      <section className={cn(clean && "hidden")}>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-faint">Ad research / animation previews</p>
        <h2 className="mt-2 font-display text-4xl font-bold leading-[1.05] tracking-tight text-ink sm:text-5xl">Research, in motion.</h2>
        <p className="mt-2 max-w-xl text-[14px] text-ink-soft">
          {run.name}&apos;s analysed creatives and saved results. Choose a setup, then play it full size.
        </p>
        <label className="mt-4 flex w-fit items-center gap-2 text-[12px] text-ink-soft">
          Batch
          <select
            className={cn(field, "max-w-[260px]")}
            value={run.id}
            onChange={(e) => {
              const url = new URL(window.location.href);
              url.searchParams.set("run", e.target.value);
              url.searchParams.delete("clean");
              router.push(url.pathname + url.search);
            }}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      <SetupPicker setup={setup} images={images} facts={facts} onPick={setSetup} className={cn(clean && "hidden")} />

      {empty ? (
        <p role="status" className={cn("rounded-card border border-line bg-paper-raised px-4 py-3 text-[13px] text-ink", clean && "hidden")} data-variations-empty="">
          {run.name}&apos;s batch has no analysed ads yet. Analyse it on the research page and every setup here plays its results. Until then the
          studies play on empty frames.
        </p>
      ) : null}

      {setup === "replay" ? (
        <ReplayRun key={run.id} ads={ads} tense={tense} cost={cost} clean={clean} onClean={setClean} initial={replay} onSettings={setReplay} />
      ) : (
        <VariationPlayer
          key={run.id}
          variant={setup}
          images={images}
          facts={facts}
          avatar={avatar}
          initial={player}
          clean={clean}
          onClean={setClean}
          onSettings={setPlayer}
        />
      )}

      {setup === "replay" && clean ? (
        <button
          type="button"
          onClick={() => setClean(false)}
          title="Back to the controls (C or Esc)"
          className="fixed bottom-3 right-3 z-[80] rounded-full border border-line bg-paper px-3 py-1.5 text-[11px] text-ink-soft opacity-40 transition-opacity hover:opacity-100 focus-visible:opacity-100"
        >
          Controls · C
        </button>
      ) : null}

      <section className={cn("grid gap-4 text-[12px] leading-relaxed text-ink-soft md:grid-cols-2", clean && "hidden")}>
        <p>
          Every setup plays this batch&apos;s own analysed creatives and saved results: its counts, labels, dates, patterns and briefs. Nothing is
          analysed again and nothing calls a paid provider; only the pace is the player&apos;s.
        </p>
        <p>
          <strong className="text-ink">Replay the run</strong> reads the saved ads in the order they were analysed, with the wall, the counters and
          the map on one clock: 1.6 seconds an ad in close-up, or the whole run in 20, 40 or 80 seconds. Space pauses, R starts again, C hides the
          controls.
        </p>
      </section>
    </div>
  );
}

/** The five cards: a preview of each setup on the batch's own creatives, its number, name and a line about it. */
function SetupPicker({
  setup,
  images,
  facts,
  onPick,
  className,
}: {
  setup: Setup;
  images: string[];
  facts: VariationFacts;
  onPick: (setup: Setup) => void;
  className?: string;
}) {
  const previews = useRef<Partial<Record<Setup, HTMLCanvasElement | null>>>({});
  const mono = useRef<HTMLSpanElement>(null);
  const [arrived, setArrived] = useState(0);
  const listed = images.slice(0, PREVIEW_PICTURES).join("\n");
  const lib = useMemo<Library>(() => {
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
  }, [listed]);

  /* each preview is one moment of its setup, in the app's own colours */
  useEffect(() => {
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (cancelled || !mono.current) return;
      const theme = readTheme(document.documentElement, mono.current);
      for (const s of SETUPS) {
        const canvas = previews.current[s.key];
        const ctx = canvas?.getContext("2d", { alpha: false });
        if (!canvas || !ctx) continue;
        canvas.width = 480;
        if (s.key === "replay") {
          canvas.height = 333;
          paintReplayPreview(ctx, canvas.width, canvas.height, theme, lib, facts.ads);
          continue;
        }
        const size = variationSize(s.key, false);
        canvas.height = Math.round((480 * size.H) / size.W);
        paintVariation(ctx, canvas.width, canvas.height, { variant: s.key, portrait: false, elapsed: 9, duration: 20 }, theme, lib, facts);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lib, facts, arrived]);

  return (
    <nav className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-5", className)} aria-label="Animation variations" data-variations-picker="">
      <span ref={mono} className="hidden font-mono" aria-hidden />
      {SETUPS.map((s) => (
        <button
          key={s.key}
          type="button"
          aria-pressed={setup === s.key}
          onClick={() => onPick(s.key)}
          data-setup={s.key}
          className={cn(
            "overflow-hidden rounded-card border text-left transition-colors",
            setup === s.key ? "border-ink bg-paper shadow-card" : "border-line bg-paper-raised hover:border-line-strong",
          )}
        >
          <canvas
            ref={(el) => {
              previews.current[s.key] = el;
            }}
            className="block aspect-[1.44] w-full bg-paper-sunken object-cover"
            aria-hidden
          />
          <div className="flex items-start gap-3 p-3">
            <span className={cn("rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold text-ink", setup === s.key ? "bg-forest" : "bg-paper-sunken")}>{s.num}</span>
            <span className="min-w-0">
              <span className="block font-display text-[16px] font-bold text-ink">{s.name}</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-ink-soft">{s.blurb}</span>
            </span>
            <span className="ml-auto text-[13px] text-ink-faint" aria-hidden>
              ↗
            </span>
          </div>
        </button>
      ))}
    </nav>
  );
}

/** The replay's card: the counters' strip over a wall of the batch's creatives, half of them read. */
function paintReplayPreview(ctx: CanvasRenderingContext2D, w: number, h: number, theme: Theme, lib: Library, ads: number) {
  const { paper, paperSunken: sunken, line, forest: lime, ink } = theme;
  lib.frame();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, h);
  // the counters' strip
  ctx.fillStyle = withAlpha(ink, 0.04);
  ctx.fillRect(12, 12, w - 24, 44);
  ctx.strokeStyle = line;
  ctx.strokeRect(12.5, 12.5, w - 25, 43);
  for (let i = 1; i < 4; i++) {
    ctx.fillStyle = line;
    ctx.fillRect(12 + ((w - 24) * i) / 4, 12, 1, 44);
  }
  ctx.fillStyle = ink;
  ctx.font = `600 18px ${theme.sans}`;
  ctx.fillText(Math.round(ads / 2).toLocaleString("en-US"), 22, 41);
  // the wall: eight across, read up to the middle, the one being read in lime
  const cols = 8,
    gap = 3,
    left = 12,
    top = 70,
    cw = (w * 0.56 - left - gap * (cols - 1)) / cols,
    ch = cw * 1.5;
  let n = 0;
  for (let row = 0; top + row * (ch + gap) < h - 16; row++)
    for (let col = 0; col < cols; col++, n++) {
      const x = left + col * (cw + gap),
        y = top + row * (ch + gap);
      const read = n < 22;
      ctx.save();
      ctx.globalAlpha = read || n === 22 ? 1 : 0.35;
      ctx.beginPath();
      ctx.rect(x, y, cw, ch);
      ctx.clip();
      ctx.fillStyle = sunken;
      ctx.fillRect(x, y, cw, ch);
      if (lib.size) {
        if (!read && n !== 22) ctx.filter = "grayscale(1)";
        lib.draw(ctx, n, x, y, cw, ch);
      }
      ctx.restore();
      if (n === 22) {
        ctx.strokeStyle = lime;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, cw - 2, ch - 2);
      }
    }
  // the map beside it: the read ones landed, in lime
  const mx = w * 0.6,
    my = 70,
    mw = w - mx - 12,
    mh = h - my - 16;
  ctx.fillStyle = withAlpha(ink, 0.03);
  ctx.fillRect(mx, my, mw, mh);
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.strokeRect(mx + 0.5, my + 0.5, mw - 1, mh - 1);
  for (let i = 0; i < 22; i++) {
    const r = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    const u = r - Math.floor(r),
      v = Math.abs(Math.sin(i * 78.233)) % 1;
    ctx.fillStyle = i === 21 ? lime : withAlpha(ink, 0.55);
    ctx.fillRect(mx + 10 + u * (mw - 30), my + 10 + v * (mh - 30), 10, 13);
  }
  ctx.fillStyle = lime;
  ctx.fillRect(12, h - 8, (w - 24) * 0.5, 3);
}
