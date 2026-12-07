"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Library, Look } from "@/lib/ad-researcher/motion";
import { LookPicker } from "../look-picker";
import { StagePlayer, type StageHandle, type StageSettings } from "../stage-player";
import { useLook } from "../use-look";
import { cn } from "@/lib/utils";

type Settings = StageSettings & { clean: boolean };

const field = "rounded-field border border-line bg-paper px-2 py-1.5 text-[13px] text-ink disabled:opacity-50";

/**
 * The recording studio: the stage's player (stage-player.tsx, the one the research page plays a batch on too) with
 * what only the studio has round it: portrait, any creator's images or everyone's, and recording to a file.
 */
export function Studio({
  runs,
  run,
  images,
  initial,
  pageLook,
}: {
  /** The batches whose images can be used, each named as its creator. */
  runs: { id: string; name: string }[];
  /** The creator whose images are on the stage; none, and it's every creator's together. */
  run: { id: string; name: string } | null;
  /** The stage's pictures: prepared frames of analysed ads. None until a batch has been analysed. */
  images: string[];
  initial: Settings;
  /** The remembered look, as the server found it: the stage's, and the pages' around it. */
  pageLook: Look;
}) {
  const router = useRouter();
  // One look, for the stage and for the pages around it: the remembered one. The look picker below changes it, and
  // so does the same picker on the research page, so the two can't disagree.
  const worn = useLook(pageLook);
  const wornRef = useRef(worn);
  useEffect(() => {
    wornRef.current = worn;
  }, [worn]);
  // A recording keeps the look it started in, whatever is switched elsewhere meanwhile: the stage, and the page round it.
  const [held, setHeld] = useState<Look | null>(null);
  const look = held ?? worn;
  const [recording, setRecording] = useState(false);
  const onRecording = useCallback((on: boolean) => {
    setRecording(on);
    setHeld(on ? wornRef.current : null);
  }, []);

  const stage = useRef<StageHandle>(null);
  const [clean, setClean] = useState(initial.clean);
  const [settings, setSettings] = useState<StageSettings>({ portrait: initial.portrait, duration: initial.duration, speed: initial.speed });
  // What the look picker's previews are painted from: the stage's own images, once they're in.
  const [library, setLibrary] = useState<Library | null>(null);
  const [repaint, setRepaint] = useState(0);
  const onRepaint = useCallback(() => setRepaint((n) => n + 1), []);

  /* the address keeps the settings, so a recording set-up can be bookmarked. Not the look: that's the one remembered
     in the browser, and an address naming another would put the stage and the pages out of step. */
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("look");
    url.searchParams.set("format", settings.portrait ? "portrait" : "wide");
    url.searchParams.set("duration", String(settings.duration));
    url.searchParams.set("speed", String(settings.speed));
    if (clean) url.searchParams.set("clean", "1");
    else url.searchParams.delete("clean");
    window.history.replaceState(null, "", url);
  }, [settings, clean]);

  /* the clean view hides the app's own bar too */
  useEffect(() => {
    document.documentElement.toggleAttribute("data-clean-view", clean);
    return () => document.documentElement.removeAttribute("data-clean-view");
  }, [clean]);

  return (
    <div className="space-y-6 pb-16" data-ad-look={look}>
      <div className={cn("flex flex-wrap items-center justify-between gap-3", clean && "hidden")}>
        <div className="flex items-center gap-3">
          <span className="inline-block size-3 rounded-sm bg-forest" aria-hidden />
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Ad Researcher</h1>
          <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">/ Recording studio</span>
        </div>
        <Link href="/admin/ad-researcher" className="text-[13px] font-semibold text-ink-soft hover:text-ink">
          ← Back to research
        </Link>
      </div>

      <section className={cn(clean && "hidden")}>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-faint">Ad research / animation</p>
        <h2 className="mt-2 font-display text-4xl font-bold leading-[1.05] tracking-tight text-ink sm:text-5xl">
          Research, <em className="text-ink">in motion.</em>
        </h2>
        <p className="mt-2 max-w-xl text-[14px] text-ink-soft">
          Real creative images, simulated analysis. Pick a look, set the length and speed, then record it or press C and
          screen-record it full size.
        </p>
      </section>

      {/* A newly picked look plays from the top. The picker has already remembered it, for the stage and both pages. */}
      <LookPicker look={look} library={library} repaint={repaint} disabled={recording} onPick={() => stage.current?.playFromTop()} className={cn(clean && "hidden")} />

      <StagePlayer
        ref={stage}
        look={worn}
        images={images}
        from={run?.name ?? (runs.length === 1 ? runs[0].name : "every creator")}
        initial={initial}
        clean={clean}
        onClean={setClean}
        framing
        recordable
        onSettings={setSettings}
        onLibrary={setLibrary}
        onRepaint={onRepaint}
        onRecording={onRecording}
        empty={
          (run
            ? `${run.name} has no prepared images yet. Analyse the batch on the research page and its creatives appear here.`
            : "No creatives to show yet. Collect or upload a batch on the research page, analyse it, and its creatives appear here.") +
          " Until then the stage plays on empty frames."
        }
        tools={
          <label className="flex items-center gap-2 text-[12px] text-ink-soft">
            Images
            <select
              className={cn(field, "max-w-[220px]")}
              value={run?.id ?? ""}
              disabled={recording}
              onChange={(e) => {
                const url = new URL(window.location.href);
                if (e.target.value) url.searchParams.set("run", e.target.value);
                else url.searchParams.delete("run");
                router.push(url.pathname + url.search);
              }}
            >
              <option value="">All creators</option>
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        }
      />

      <section className={cn("grid gap-4 text-[12px] leading-relaxed text-ink-soft md:grid-cols-2", clean && "hidden")}>
        <p>
          Every look uses the same images: your analysed creatives, every creator&apos;s together or one creator&apos;s. No
          provider calls, no credits. The counts, labels, dates and scores are illustrative, and the clip says so in its own
          footer.
        </p>
        <p>
          <strong className="text-ink">Record video</strong> saves the animation at the look, length and speed you picked:
          20 seconds at 2× is a 10-second clip. Each clip opens on an empty desk, fills, and eases to a stop with every step
          ticked off, so it can be used whole. Keep this tab in front while it records, and record at the final speed rather
          than speeding a clip up later, which makes the movement jumpy.
        </p>
      </section>
    </div>
  );
}
