import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_NIGHT, isNight, LOOK_COOKIE, lookCookie, lookFrom, lookInCookies, NIGHT_KEY, NIGHT_LOOKS, nightFrom } from "@/lib/ad-researcher/look";
import { LOOKS } from "@/lib/ad-researcher/motion";

const source = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const PAGES = "src/app/admin/ad-researcher";

describe("the look Ad Researcher wears", () => {
  it("is one of the studio's looks, and Light when nothing valid is remembered", () => {
    for (const l of LOOKS) expect(lookFrom(l.key)).toBe(l.key);
    for (const bad of [undefined, null, "", "dark", "CONTROL", "control ", "reference; path=/"]) expect(lookFrom(bad)).toBe("reference");
  });

  it("is read from the browser's cookies, wherever it sits among the others", () => {
    expect(lookInCookies(`${LOOK_COOKIE}=control`)).toBe("control");
    expect(lookInCookies(`sb-token=abc=def; ${LOOK_COOKIE}=flow; theme=light`)).toBe("flow");
    expect(lookInCookies(`a=1;${LOOK_COOKIE}=scanner`)).toBe("scanner");
    expect(lookInCookies("")).toBe("reference");
    expect(lookInCookies("other=control")).toBe("reference");
    expect(lookInCookies(`${LOOK_COOKIE}=nonsense`)).toBe("reference");
    // A cookie whose name only ends the same way isn't it.
    expect(lookInCookies(`x_${LOOK_COOKIE}=control`)).toBe("reference");
  });

  it("is remembered for a year, for Ad Researcher's pages only", () => {
    const cookie = lookCookie("control", false);
    expect(cookie).toBe(`${LOOK_COOKIE}=control; path=/admin/ad-researcher; max-age=31536000; samesite=lax`);
    expect(lookCookie("flow", true)).toBe(`${LOOK_COOKIE}=flow; path=/admin/ad-researcher; max-age=31536000; samesite=lax; secure`);
    // What's written is what's read back.
    for (const l of LOOKS) expect(lookInCookies(lookCookie(l.key, true).split(";")[0])).toBe(l.key);
  });

  it("is one remembered choice: a leftover cookie from an older Light / Dark switch changes nothing", () => {
    // An older switch kept a second cookie, ad_researcher_dark, as the dark look to come back to. A browser that still has one wears the look it picked.
    for (const l of LOOKS) {
      expect(lookInCookies(`${LOOK_COOKIE}=${l.key}; ad_researcher_dark=flow`)).toBe(l.key);
      expect(lookInCookies(`ad_researcher_dark=scanner; ${LOOK_COOKIE}=${l.key}`)).toBe(l.key);
    }
    expect(lookInCookies("ad_researcher_dark=scanner")).toBe("reference");
    // Nothing reads or writes that cookie. The last dark look now lives in this browser only, under a different name.
    for (const file of ["src/lib/ad-researcher/look.ts", `${PAGES}/use-look.ts`, `${PAGES}/look-picker.tsx`, `${PAGES}/light-dark.tsx`]) {
      expect(source(file)).not.toContain("ad_researcher_dark");
    }
    expect(NIGHT_KEY).toBe("ad_researcher_night");
    expect(source("src/lib/ad-researcher/look.ts")).toContain("NIGHT_KEY");
    expect(source(`${PAGES}/use-look.ts`)).toContain("localStorage");
    expect(source(`${PAGES}/use-look.ts`)).toContain("NIGHT_KEY");
  });

  it("knows Light from the dark looks, and comes back to the last dark one", () => {
    expect(isNight("reference")).toBe(false);
    for (const l of NIGHT_LOOKS) expect(isNight(l)).toBe(true);
    expect([...NIGHT_LOOKS]).toEqual(["control", "flow", "scanner"]);
    expect(DEFAULT_NIGHT).toBe("flow");
    for (const l of NIGHT_LOOKS) expect(nightFrom(l)).toBe(l);
    for (const bad of [undefined, null, "", "reference", "dark", "DARK", "flow ", "ad_researcher_dark"]) expect(nightFrom(bad)).toBe("flow");
  });

  it("is picked with one control, the same on the research page and in the recording studio", () => {
    const picker = source(`${PAGES}/look-picker.tsx`);
    const research = source(`${PAGES}/ad-researcher-view.tsx`);
    const studio = source(`${PAGES}/studio/studio.tsx`);
    // Each page shows the picker once, wearing the look that page is wearing, and hides it in its clean view.
    const pickerIn = (page: string) => page.match(/<LookPicker\b[\s\S]*?\/>/g) ?? [];
    for (const page of [research, studio]) {
      const shown = pickerIn(page);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toContain("look={look}");
      expect(shown[0]).toContain('clean && "hidden"');
      // The cards and what a pick does are the picker's alone: a page has no copy of either.
      expect(page).not.toMatch(/\bLOOKS\b/);
      expect(page).not.toContain("rememberLook");
      expect(page).not.toContain("aria-pressed={look");
    }
    // A card for every look, pressed when it's the one worn; picking it remembers it in the browser.
    expect(picker).toContain("LOOKS.map(");
    expect(picker).toContain("aria-pressed={look === l.key}");
    expect(picker).toContain("rememberLook(l.key)");
    // A recording keeps its look: the studio locks the picker while one runs. The research page records nothing.
    expect(pickerIn(studio)[0]).toContain("disabled={recording}");
    expect(pickerIn(research)[0]).not.toContain("disabled");
    // Light and Dark, on a finished batch only: a shorthand that wears Light or the last dark look, through rememberLook.
    // The four cards stay the picker's; the studio has no shorthand of its own.
    expect(research).toContain("<LightDark look={look} />");
    expect(research).toMatch(/<a href={\`\/api\/ad-researcher\/runs\/\$\{run\.id\}\/export\`}/);
    expect(source(`${PAGES}/light-dark.tsx`)).toContain('wearShade("light")');
    expect(source(`${PAGES}/light-dark.tsx`)).toContain('wearShade("dark")');
    expect(source(`${PAGES}/use-look.ts`)).toContain('rememberLook(shade === "light" ? "reference" : nightInBrowser())');
    expect(studio).not.toContain("LightDark");
    expect(studio).not.toContain("wearShade");
  });

  it("has colours for every look but Light, which is the app as it is", () => {
    const css = source("src/app/globals.css");
    const styled = LOOKS.filter((l) => l.key !== "reference");
    expect(styled.map((l) => l.key)).toEqual(["control", "flow", "scanner"]);
    for (const l of styled) {
      // Its tokens, in the block the dark looks share, and the page behind it.
      expect(css).toContain(`[data-ad-look="${l.key}"]`);
      expect(css.match(new RegExp(`\\[data-ad-look="${l.key}"\\]`, "g"))!.length).toBeGreaterThanOrEqual(5);
    }
    // Light arranges the page (below) and that's all: no rule of its own sets a token or a colour. (How a look shows
    // the page being played is another section, further down: live.test.ts.)
    const light = rules(css.slice(0, css.indexOf(MOTION))).filter(([selector]) => selector.includes('[data-ad-look="reference"]'));
    expect(light.length).toBeGreaterThan(5);
    for (const [, body] of light) {
      expect(body).not.toMatch(/(^|[;\s])--[\w-]+\s*:/);
      expect(body).not.toMatch(/(^|[;\s])(color|background|background-color|fill|stroke|box-shadow|opacity)\s*:/);
    }
  });
});

/** The heading of the stylesheet's section after the looks and their layouts: how the page looks while it's played. */
const MOTION = "Ad Researcher — the page in motion";

/** Every rule of a stylesheet as [selector, declarations], whatever it's nested in. Comments aren't rules. */
function rules(css: string): [string, string][] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2].trim()]);
}

describe("the look arranges the research page", () => {
  const AREAS = ["wall", "ad", "live", "patterns", "examples"];
  const css = source("src/app/globals.css");
  const start = css.indexOf("Ad Researcher — the looks' layouts");
  // The section runs to the comment that opens the next one.
  const end = css.lastIndexOf("/*", css.indexOf(MOTION));
  const layouts = css.slice(css.indexOf("*/", start) + 2, end).replace(/\/\*[\s\S]*?\*\//g, "");
  const page = [`${PAGES}/ad-researcher-view.tsx`, `${PAGES}/wall.tsx`, `${PAGES}/ad-detail.tsx`, `${PAGES}/findings-panel.tsx`].map(source).join("\n");

  /** The stylesheet's width blocks, and what's left outside them. */
  function widths(sheet: string) {
    const blocks: Record<string, string> = {};
    let outside = "";
    let at = 0;
    for (const m of sheet.matchAll(/@media \(min-width: (\d+)rem\) \{/g)) {
      if (m.index! < at) continue;
      outside += sheet.slice(at, m.index);
      let depth = 1,
        i = m.index! + m[0].length;
      for (; depth > 0; i++) depth += sheet[i] === "{" ? 1 : sheet[i] === "}" ? -1 : 0;
      blocks[m[1]] = (blocks[m[1]] ?? "") + sheet.slice(m.index! + m[0].length, i - 1);
      at = i;
    }
    return { blocks, outside: outside + sheet.slice(at) };
  }
  /** The templates a stretch of the stylesheet gives each look: every row, as the panels it names. */
  function templates(sheet: string) {
    const found: Record<string, string[][]> = {};
    for (const [selector, body] of rules(sheet)) {
      const areas = body.match(/grid-template-areas:([^;]+)/)?.[1];
      if (!areas || !selector.includes("[data-ad-stage]")) continue;
      const rows = [...areas.matchAll(/"([^"]+)"/g)].map((r) => r[1].trim().split(/\s+/));
      for (const look of selector.matchAll(/\[data-ad-look="(\w+)"\]/g)) found[look[1]] = rows;
    }
    return found;
  }
  const { blocks, outside } = widths(layouts);

  it("starts where the stylesheet says it does, and runs to where the page's motion begins", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(Object.keys(blocks).sort()).toEqual(["40", "64", "80"]);
    // Nothing here hides a panel: a look only moves them.
    expect(layouts).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });

  it("every look places all five panels, wherever it lays them out", () => {
    const all = [templates(outside), templates(blocks["64"]), templates(blocks["80"])];
    for (const set of all)
      for (const [look, rows] of Object.entries(set)) {
        expect(LOOKS.map((l) => l.key)).toContain(look);
        expect([...new Set(rows.flat())].sort()).toEqual([...AREAS].sort());
        // A template is a rectangle: every row as wide as the first.
        expect(new Set(rows.map((r) => r.length)).size).toBe(1);
      }
    // Each look is laid out somewhere.
    for (const l of LOOKS) expect(all.some((set) => l.key in set)).toBe(true);
  });

  it("Light is the page as it always was until there's room for its three columns", () => {
    expect(outside).not.toContain('[data-ad-look="reference"]');
    expect(blocks["40"]).not.toContain('[data-ad-look="reference"]');
    expect(blocks["64"]).not.toContain('[data-ad-look="reference"]');
    const light = templates(blocks["80"]).reference;
    expect(light).toEqual([
      ["wall", "live", "patterns"],
      ["ad", "live", "patterns"],
      ["examples", "examples", "patterns"],
    ]);
  });

  it("the other three keep to one column on a phone, each in its own order or with its own pieces", () => {
    const narrow = templates(outside);
    expect(Object.keys(narrow).sort()).toEqual(["control", "flow", "scanner"]);
    for (const rows of Object.values(narrow)) expect(rows.every((r) => r.length === 1)).toBe(true);
    // Creative stream: the map straight after the wall.
    expect(narrow.flow.flat()).toEqual(["wall", "live", "ad", "patterns", "examples"]);
    expect(narrow.control.flat()).toEqual(["wall", "ad", "live", "patterns", "examples"]);
    expect(narrow.scanner.flat()).toEqual(["wall", "ad", "live", "patterns", "examples"]);
    // Control room's feed has bigger pictures; Under the lens has the big one.
    expect(outside).toMatch(/\[data-ad-look="control"\] \[data-ad-tiles\] \{\s*grid-template-columns: repeat\(4,/);
    expect(outside).toMatch(/\[data-ad-look="scanner"\] \[data-ad-area="ad"\] \[data-ad-picture\] \{\s*max-width: none;/);
  });

  it("at a laptop's width Control room and Creative stream have their two columns; at a desktop's, Control room its three", () => {
    const laptop = templates(blocks["64"]);
    expect(laptop.control).toEqual([
      ["wall", "live"],
      ["wall", "ad"],
      ["patterns", "patterns"],
      ["examples", "examples"],
    ]);
    expect(laptop.flow).toEqual([
      ["wall", "live"],
      ["ad", "ad"],
      ["patterns", "patterns"],
      ["examples", "examples"],
    ]);
    // Under the lens stays one panel under the other at every width; its strip is what changes.
    expect(laptop.scanner).toBeUndefined();
    expect(blocks["64"]).toMatch(/\[data-ad-look="scanner"\] \[data-ad-tiles\] \{\s*grid-template-columns: repeat\(15,/);
    const desktop = templates(blocks["80"]);
    expect(desktop.control).toEqual([
      ["wall", "live", "patterns"],
      ["wall", "ad", "patterns"],
      ["examples", "examples", "patterns"],
    ]);
    expect(desktop.flow).toBeUndefined();
  });

  it("no two looks share a layout, at a desktop's width or a laptop's", () => {
    const at = (width: "64" | "80") =>
      LOOKS.map((l) => JSON.stringify(templates(blocks[width])[l.key] ?? (width === "80" ? templates(blocks["64"])[l.key] : undefined) ?? templates(outside)[l.key] ?? "the page as it always was"));
    expect(new Set(at("80")).size).toBe(4);
    expect(new Set(at("64")).size).toBe(4);
  });

  it("every hook a layout uses is on the page, and every panel is named", () => {
    const hooks = [...new Set([...layouts.matchAll(/\[data-ad-([a-z]+)/g)].map((m) => m[1]))].filter((h) => h !== "look");
    expect(hooks.sort()).toEqual(["area", "bars", "cards", "labels", "pair", "picture", "shares", "stage", "tiles", "twoup"]);
    for (const hook of hooks) expect(page).toContain(`data-ad-${hook}=`);
    for (const area of AREAS) {
      expect(page).toContain(`data-ad-area="${area}"`);
      expect(layouts).toContain(`[data-ad-area="${area}"] { grid-area: ${area}; }`);
    }
    // The stage holds the five panels and nothing else: the briefs stay under it, in every look.
    const view = source(`${PAGES}/ad-researcher-view.tsx`);
    const stage = view.indexOf('data-ad-stage=""');
    expect(stage).toBeGreaterThan(0);
    for (const inside of ["<Wall", "<Inspector", 'data-ad-area="live"', "<Findings", "<Examples"]) expect(view.indexOf(inside)).toBeGreaterThan(stage);
    expect(view.indexOf("<Briefs")).toBeGreaterThan(view.indexOf("<Examples"));
    expect(view.slice(view.indexOf("<Examples"), view.indexOf("<Briefs"))).toMatch(/\/>\s*<\/div>/);
  });
});
