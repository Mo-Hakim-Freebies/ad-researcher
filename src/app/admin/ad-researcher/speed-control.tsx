"use client";

/**
 * Ad Researcher · how fast the analysis is played, and holding it.
 *
 * Four speeds (0.5×, 1×, 2×, 4×) and Pause, beside Play again and in the same
 * pills as Light and Dark. A speed can be changed while it plays: the page
 * runs its own clock at that speed (live-stage.tsx), so nothing jumps. The last
 * speed is remembered in this browser.
 */
import { useSyncExternalStore, type MouseEvent } from "react";
import { SPEED_KEY, SPEEDS, speedFrom, speedLabel, type Speed } from "@/lib/ad-researcher/live";
import { cn } from "@/lib/utils";
import { quietButton } from "./art";
import type { PlayStatus } from "./live-stage";

const listeners = new Set<() => void>();
const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
};
function stored(): Speed {
  try {
    return speedFrom(localStorage.getItem(SPEED_KEY));
  } catch {
    return 1;
  }
}

/** The speed this browser last used (1 on the server and before it is read), and a way to change it. */
export function useSpeed(): [Speed, (speed: Speed) => void] {
  const speed = useSyncExternalStore(subscribe, stored, (): Speed => 1);
  const set = (next: Speed) => {
    try {
      localStorage.setItem(SPEED_KEY, String(next));
    } catch {
      // Private mode: it holds for this visit only.
    }
    for (const listener of listeners) listener();
  };
  return [speed, set];
}

/** After a click (not a key), the button lets go of the keyboard, so Space is the page's (it holds the replay) and not the button's again. */
const letGo = (e: MouseEvent<HTMLButtonElement>) => {
  if (e.detail > 0) e.currentTarget.blur();
};

export function SpeedControl({
  speed,
  onSpeed,
  status,
  onPause,
  className,
}: {
  speed: Speed;
  onSpeed: (speed: Speed) => void;
  status: PlayStatus;
  onPause: () => void;
  className?: string;
}) {
  // Only this is drawn again when the replay starts, is held, or ends.
  const { playing, paused } = useSyncExternalStore(status.subscribe, status.get, status.get);
  return (
    // data-ad-replay: a click here changes how it plays; it doesn't end it, as a click elsewhere does.
    <div className={cn("flex items-center gap-1", className)} role="group" aria-label="Playback speed" data-ad-replay="" data-ad-speeds="">
      <button
        type="button"
        data-ad-pause=""
        aria-pressed={playing && paused}
        disabled={!playing}
        title={playing ? (paused ? "Carry on (Space)" : "Hold the analysis where it is (Space)") : "Pause or carry on while the analysis plays (Space)"}
        className={cn(quietButton, "tabular-nums", playing && paused && "bg-forest hover:bg-forest")}
        onClick={(e) => {
          onPause();
          letGo(e);
        }}
      >
        {paused ? "Resume" : "Pause"}
      </button>
      {SPEEDS.map((value) => (
        <button
          key={value}
          type="button"
          data-ad-speed={value}
          aria-pressed={speed === value}
          title={`Play the analysis at ${speedLabel(value)} speed. Can be changed while it plays.`}
          className={cn(quietButton, "min-w-[3.1rem] tabular-nums", speed === value && "bg-forest hover:bg-forest")}
          onClick={(e) => {
            onSpeed(value);
            letGo(e);
          }}
        >
          {speedLabel(value)}
        </button>
      ))}
    </div>
  );
}
