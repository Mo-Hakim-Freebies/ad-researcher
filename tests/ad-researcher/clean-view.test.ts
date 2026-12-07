// Ad Researcher · the clean view: the controls hidden, for a screen recording. On the research page there was no
// plain way back out of it. These read the pages' sources; the walk-through in a browser does the pressing.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const research = source("src/app/admin/ad-researcher/ad-researcher-view.tsx");
const studio = source("src/app/admin/ad-researcher/studio/studio.tsx");
/** The stage and its player: the one both pages show. Its clean view is the stage alone. */
const player = source("src/app/admin/ad-researcher/stage-player.tsx");

describe("the research page's clean view", () => {
  const exit = research.match(/\{clean \? \(\s*<button[\s\S]*?<\/button>\s*\) : null\}/)?.[0] ?? "";

  it("has a button that leaves it, shown whenever the clean view is on", () => {
    expect(exit).toContain("Exit clean view");
    expect(exit).toContain("onClick={() => setClean(false)}");
    // It's the only way out the page draws, and it isn't a faint one.
    expect(research.match(/Exit clean view/g)).toHaveLength(1);
    expect(research).not.toContain("Controls · C");
    expect(exit).not.toMatch(/opacity-|text-ink-faint/);
  });

  it("stays in the corner of the window however far the page is scrolled, above the page and under nothing", () => {
    expect(exit).toMatch(/className="fixed right-3 top-3 z-50 /);
    // Dark words on the page's own paper, in every look: tokens only.
    expect(exit).toContain("bg-paper");
    expect(exit).toContain("text-ink");
    expect(exit).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("names its key, and the key works", () => {
    expect(exit).toMatch(/<kbd[^>]*>Esc<\/kbd>/);
    expect(research).toContain('if (e.key === "Escape") setClean(false);');
    // C still goes in and out; neither key is taken while something is being typed or an ad's details are open.
    expect(research).toContain('if (e.key.toLowerCase() === "c") setClean((c) => !c);');
    expect(research).toContain('if (e.key.toLowerCase() === "r") replay();');
    expect(research).toContain('if (t.closest("input,textarea,select,dialog[open]")) return;');
    // The button that goes in says how to come back.
    expect(research).toMatch(/title="Hide the controls, for a screen recording \(C\)\. Esc brings them back\."/);
  });

  it("gives Esc to the graph first while the arrow keys hold a creative there", () => {
    const graph = source("src/app/admin/ad-researcher/creative-graph.tsx");
    expect(graph).toMatch(/e\.key === "Escape" && activeKey\) \{[\s\S]{0,200}e\.stopPropagation\(\);\s*setActiveKey\(null\);/);
  });
});

describe("the stage's clean view, in the recording studio", () => {
  it("is drawn by the studio's player; the research page has no stage to show alone", () => {
    expect(studio.match(/<StagePlayer\b/g)).toHaveLength(1);
    expect(research).not.toContain("<StagePlayer");
    // Neither page lays a stage over the window itself.
    for (const page of [research, studio]) expect(page).not.toContain("fixed inset-0");
    expect(player).toContain('"fixed inset-0 z-[70] grid place-items-center"');
  });

  it("draws nothing over its stage but the faint way back: the stage is what gets recorded", () => {
    expect(player).toContain("Controls · C");
    expect(player).not.toContain("Exit clean view");
    expect(studio).not.toContain("Exit clean view");
    // C goes in and out, and Esc comes back out.
    expect(player).toContain('else if (key === "c") showClean(!page.current.clean);');
    expect(player).toContain('else if (e.key === "Escape") showClean(false);');
    // The player can't be put away: it is the studio's, and the studio is built round it.
    expect(player).not.toContain("onClose");
    expect(studio).not.toContain("onClose");
  });

  it("lets the way back and the pointer step aside while nothing moves, and brings them back on any movement or key", () => {
    // Only in the clean view, after a pause…
    expect(player).toMatch(/if \(!clean\) return;\s*let timer = setTimeout\(\(\) => setIdle\(true\), 2500\);/);
    // …and any of these wakes it.
    for (const event of ["pointermove", "pointerdown", "keydown"]) expect(player).toContain(`window.addEventListener("${event}", wake);`);
    // The button fades rather than goes: it can still be reached by keyboard and pressed.
    expect(player).toMatch(/idle \? "opacity-0" : "opacity-40"/);
    expect(player).toContain("focus-visible:opacity-100");
    expect(player).not.toMatch(/idle[^\n]*pointer-events-none/);
    expect(player).toContain('idle && "cursor-none"');
    // Going into or out of the clean view always starts with the way back in sight.
    expect(player).toMatch(/const showClean = useCallback\(\(next: boolean\) => \{\s*setIdle\(false\);\s*page\.current\.onClean\(next\);/);
  });

  it("stands the stage on its own colour, so no band of another grey shows beside a dark look", () => {
    expect(player).toContain('look === "reference" ? "bg-(--portal-paper-raised)" : "bg-(--ad-stage)"');
    expect(source("src/app/globals.css")).toMatch(/--ad-stage: #[0-9a-f]{6};/);
    expect(source("src/lib/ad-researcher/motion.ts")).toContain('stage: v("ad-stage") || v("ink"),');
  });
});
