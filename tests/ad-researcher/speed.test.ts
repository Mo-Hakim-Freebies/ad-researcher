import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SPEED_KEY, SPEEDS, speedFrom, speedLabel } from "@/lib/ad-researcher/live";

const source = (file: string) => readFileSync(file, "utf8");

describe("the speed the analysis is played at", () => {
  it("is one of 0.5×, 1×, 2×, 4×, and 1× for anything else that was remembered", () => {
    expect([...SPEEDS]).toEqual([0.5, 1, 2, 4]);
    expect(SPEEDS.map(speedLabel)).toEqual(["0.5×", "1×", "2×", "4×"]);
    for (const speed of SPEEDS) expect(speedFrom(String(speed))).toBe(speed);
    for (const bad of [null, undefined, "", "3", "fast", "0", "-1", "NaN"]) expect(speedFrom(bad)).toBe(1);
    expect(SPEED_KEY).toBe("ad_researcher_speed");
  });

  it("is remembered in this browser, and set beside Play again in the same pills", () => {
    const control = source("src/app/admin/ad-researcher/speed-control.tsx");
    expect(control).toContain("localStorage.setItem(SPEED_KEY, String(next));");
    expect(control).toContain("useSyncExternalStore(subscribe, stored, (): Speed => 1)");
    expect(control).toContain("quietButton");
    // A click here changes how it plays; it doesn't end it, as a click elsewhere does.
    expect(control).toContain('data-ad-replay=""');
    const view = source("src/app/admin/ad-researcher/ad-researcher-view.tsx");
    expect(view.indexOf("<SpeedControl")).toBeGreaterThan(view.indexOf("Play again"));
    expect(view.indexOf("<SpeedControl")).toBeLessThan(view.indexOf("<LightDark"));
  });

  it("runs on the page's own clock: a change of speed or a pause is taken up as it goes, from where it is", () => {
    const live = source("src/app/admin/ad-researcher/live-stage.tsx");
    expect(live).toContain("virt += (real - lastReal) * (held ? 0 : faster.current);");
    expect(live).toContain("const now = advance(real);");
    expect(live).toContain('el.toggleAttribute("data-ad-paused", held);');
    const css = source("src/app/globals.css");
    expect(css).toMatch(/\[data-ad-paused\] \*,[\s\S]*?animation-play-state: paused;/);
  });
});

describe("the graph and the counters keep their size while the analysis plays", () => {
  it("holds the graph's height from when the analysis begins, and draws its axes to the whole batch", () => {
    const graph = source("src/app/admin/ad-researcher/creative-graph.tsx");
    expect(graph).toContain('attributeFilter: ["data-ad-play"]');
    expect(graph).toContain("minHeight: still ? height : minHeight");
    expect(graph).toContain("graphLayout(groups, bounds, { width, height })");
    expect(source("src/app/admin/ad-researcher/ad-researcher-view.tsx")).toContain("axesFrom={allAds}");
  });

  it("gives a counter the room of its final figure from the start", () => {
    const css = source("src/app/globals.css");
    expect(css).toMatch(/\[data-ad-count\] > \[data-ad-roll\]:not\(:empty\) \+ \[data-ad-rest\] \{\s*opacity: 0;/);
    expect(css).toMatch(/\[data-ad-count\] > \[data-ad-roll\] \{\s*position: absolute;/);
  });
});
