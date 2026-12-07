/**
 * Ad Researcher · the look it wears.
 *
 * The recording studio's four looks are also the looks of Ad Researcher's own
 * pages: Light, and three dark ones. The look is one choice, remembered in the
 * browser. The look picker (src/app/admin/ad-researcher/look-picker.tsx) still
 * picks any of the four, on the research page and in the studio. On a finished
 * batch, Light and Dark buttons wear Light or the last dark look that was worn
 * (src/app/admin/ad-researcher/light-dark.tsx). The look itself is kept in a
 * cookie so the server can render the page in it from the first paint. The last
 * dark look is kept only in this browser (localStorage), so another person or
 * a client is never affected. The colours themselves are in globals.css, under
 * "Ad Researcher — the looks".
 */
import { LOOKS, type Look } from "./motion";

/** The cookie that remembers the look. It only travels with Ad Researcher's own pages. */
export const LOOK_COOKIE = "ad_researcher_look";
const PATH = "/admin/ad-researcher";

/** A look's key, or Light when there's none or it isn't one. */
export const lookFrom = (value: string | null | undefined): Look => LOOKS.find((l) => l.key === value)?.key ?? "reference";

/** The look in a cookie header, such as document.cookie: "a=1; ad_researcher_look=control". */
export function lookInCookies(header: string): Look {
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === LOOK_COOKIE) return lookFrom(part.slice(at + 1).trim());
  }
  return "reference";
}

/** What to give document.cookie to remember a look for a year. */
export function lookCookie(look: Look, secure: boolean): string {
  return `${LOOK_COOKIE}=${look}; path=${PATH}; max-age=31536000; samesite=lax${secure ? "; secure" : ""}`;
}

/** The three dark looks: Control room, Creative stream, Under the lens. */
export const NIGHT_LOOKS = ["control", "flow", "scanner"] as const;
/** Where this browser keeps the last dark look, so Dark can come back to it. Not a cookie, and never sent to the server. */
export const NIGHT_KEY = "ad_researcher_night";
/** When none has been worn, Dark comes back to Creative stream: the look whose pictures leave the wall for the map. */
export const DEFAULT_NIGHT: Look = "flow";

/** Whether a look is one of the dark ones. */
export const isNight = (look: Look) => look !== "reference";

/** A stored last dark look, or Creative stream when there's none or it isn't one. */
export const nightFrom = (value: string | null | undefined): Look =>
  NIGHT_LOOKS.find((l) => l === value) ?? DEFAULT_NIGHT;

