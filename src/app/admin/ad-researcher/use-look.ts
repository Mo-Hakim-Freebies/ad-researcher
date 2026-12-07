"use client";

/**
 * Ad Researcher · the look the page is wearing, kept in step with the browser.
 *
 * The server renders the page in the remembered look. This follows the cookie
 * from there, so a page shown again by the Back button, or left open in another
 * tab, changes as soon as the look does, without asking the server.
 *
 * When a dark look is remembered, this browser also keeps which one it was, so
 * the Light and Dark buttons can come back to it. That never leaves this
 * browser, and is not the look the page wears (that's still the cookie).
 */
import { useSyncExternalStore } from "react";
import { DEFAULT_NIGHT, isNight, lookCookie, lookInCookies, NIGHT_KEY, nightFrom } from "@/lib/ad-researcher/look";
import type { Look } from "@/lib/ad-researcher/motion";

const CHANGED = "ad-researcher-look";

function subscribe(notify: () => void) {
  window.addEventListener(CHANGED, notify);
  window.addEventListener("pageshow", notify);
  document.addEventListener("visibilitychange", notify);
  return () => {
    window.removeEventListener(CHANGED, notify);
    window.removeEventListener("pageshow", notify);
    document.removeEventListener("visibilitychange", notify);
  };
}

/** The remembered look; `rendered` is the one the server drew the page in. */
export function useLook(rendered: Look): Look {
  return useSyncExternalStore(
    subscribe,
    () => lookInCookies(document.cookie),
    () => rendered,
  );
}

function nightInBrowser(): Look {
  try {
    return nightFrom(localStorage.getItem(NIGHT_KEY));
  } catch {
    return DEFAULT_NIGHT;
  }
}

function keepNight(look: Look) {
  if (!isNight(look)) return;
  try {
    localStorage.setItem(NIGHT_KEY, look);
  } catch {
    /* a full or locked store just means Dark comes back to the default */
  }
}

/** Remember a look, and tell every page in this tab that's wearing one. */
export function rememberLook(look: Look) {
  document.cookie = lookCookie(look, window.location.protocol === "https:");
  keepNight(look);
  window.dispatchEvent(new Event(CHANGED));
}

/** Wear Light, or the last dark look this browser wore. */
export function wearShade(shade: "light" | "dark") {
  rememberLook(shade === "light" ? "reference" : nightInBrowser());
}
