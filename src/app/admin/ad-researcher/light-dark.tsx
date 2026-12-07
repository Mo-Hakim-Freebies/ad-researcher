"use client";

/**
 * Ad Researcher · Light and Dark, on a finished batch.
 *
 * A shorthand for the look picker: Light wears the Light look, Dark wears the
 * last dark look this browser wore (Control room, Creative stream or Under the
 * lens). It invents no new styles. The four cards above the page still pick
 * any look; this only switches the shade, and only in this browser.
 */
import { isNight } from "@/lib/ad-researcher/look";
import type { Look } from "@/lib/ad-researcher/motion";
import { cn } from "@/lib/utils";
import { quietButton } from "./art";
import { wearShade } from "./use-look";

export function LightDark({ look, className }: { look: Look; className?: string }) {
  const dark = isNight(look);
  return (
    <div className={cn("flex items-center gap-1", className)} role="group" aria-label="Light or dark look">
      <button
        type="button"
        aria-pressed={!dark}
        title="Wear the Light look"
        className={cn(quietButton, !dark && "bg-forest hover:bg-forest")}
        onClick={() => wearShade("light")}
      >
        Light
      </button>
      <button
        type="button"
        aria-pressed={dark}
        title="Wear the dark look you last used"
        className={cn(quietButton, dark && "bg-forest hover:bg-forest")}
        onClick={() => wearShade("dark")}
      >
        Dark
      </button>
    </div>
  );
}
