// Ad Researcher · the recording studio's player, and where it is shown. The stage with its play, scrub and record
// controls is the studio's. For a short while the research page showed it too, as a "Replay" of a batch; that was not
// what the page is for, and it came off again. These read the sources to hold that the page has no player of any kind.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LENGTHS, LOOKS, SPEEDS, STAGE_PICTURES } from "@/lib/ad-researcher/motion";
import { frameUrl, pictureFrame, toLabAd, type AdWithLabels } from "@/lib/ad-researcher/store";

const ROOT = process.cwd();
const PAGES = "src/app/admin/ad-researcher";
const source = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const research = source(`${PAGES}/ad-researcher-view.tsx`);
const studio = source(`${PAGES}/studio/studio.tsx`);
const player = source(`${PAGES}/stage-player.tsx`);
const engine = source("src/lib/ad-researcher/motion.ts");
/** Every source file of Ad Researcher's pages. */
const pageFiles = (readdirSync(path.join(ROOT, PAGES), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `${PAGES}/${f}`);
/** The player as the studio shows it. */
const inStudio = studio.match(/<StagePlayer\b[\s\S]*?\n {6}\/>/)?.[0] ?? "";

describe("the recording studio's player", () => {
  it("is the studio's alone: the research page has no player, replay or recording controls", () => {
    expect(studio).toMatch(/import \{[^}]*\bStagePlayer\b[^}]*\} from "\.\.\/stage-player";/);
    expect(studio.match(/<StagePlayer\b/g)).toHaveLength(1);
    expect(research).not.toMatch(/StagePlayer|stage-player|stageFacts|stage-facts/);
    expect(research).not.toMatch(/▶ Replay|↺ Replay|Record video|Clean view ↗[\s\S]{0,200}Record|type="range"|MediaRecorder|captureStream|<canvas\b|\bpaint\(|requestAnimationFrame\(draw/);
    // The page's keys are C and Esc, for its clean view, R to play the analysis again and Space to hold it while it plays.
    // None of them is the studio's: no `e.key === "r"` here, and Space does nothing unless a replay is playing.
    expect(research).not.toMatch(/e\.key === "r"/);
    expect(research).toContain('e.code === "Space" && status.get().playing');
    expect(research).toContain('if (e.key.toLowerCase() === "c") setClean((c) => !c);');
    // Nor does any other file of the research page hold one.
    for (const file of pageFiles.filter((f) => !f.includes("/studio/") && !f.endsWith("stage-player.tsx") && !f.endsWith("look-picker.tsx")))
      expect(source(file), file).not.toMatch(/StagePlayer|MediaRecorder|captureStream|\bpaint\(/);
    // The engine is asked to draw by the player, and by the look picker for its still previews. By nothing else.
    expect(pageFiles.filter((f) => /\bpaint\(/.test(source(f))).sort()).toEqual([`${PAGES}/look-picker.tsx`, `${PAGES}/stage-player.tsx`]);
  });

  it("plays the look being worn, with the studio's own framing and recording", () => {
    expect(studio).toContain("const worn = useLook(pageLook);");
    expect(inStudio).toContain("look={worn}");
    expect(inStudio).toMatch(/\n\s+framing\n\s+recordable\n/);
    expect(inStudio).not.toMatch(/\bfacts\b/);
    expect(LOOKS.map((l) => l.key)).toEqual(["reference", "control", "flow", "scanner"]);
    // A look picked there plays the stage from the top in that look.
    expect(studio).toContain("onPick={() => stage.current?.playFromTop()}");
    expect(research).not.toContain("playFromTop");
  });

  it("has the lengths, speeds, scrubber and keys", () => {
    expect(studio).not.toMatch(/\bLENGTHS\b|\bSPEEDS\b|type="range"|MediaRecorder/);
    expect(player).toContain("{LENGTHS.map((d) => (");
    expect(player).toContain("{SPEEDS.map((s) => (");
    expect(player).toContain('aria-label="Animation position"');
    expect(player).toContain("<span>Space: pause · R: restart · C: clean view</span>");
    expect([LENGTHS[0], SPEEDS[0]]).toEqual([20, 1]);
  });

  it("leaves nothing of the research page's old replays behind", () => {
    // The replay of the run is on its own page, Variations, which the research page only links to.
    expect(existsSync(path.join(ROOT, "src/lib/ad-researcher/replay.ts"))).toBe(true);
    for (const file of pageFiles.filter((f) => !f.includes("/variations/"))) {
      const text = source(file);
      expect(text, file).not.toMatch(/ScanPanel|replayFrame|replayDuration|Reading the ad|Skip to the end|One ad at a time/);
      expect(text, file).not.toMatch(/from "@\/lib\/ad-researcher\/replay"/);
    }
  });

  it("says its figures are simulated, in the picture and under it", () => {
    expect(player).toContain("every figure on the stage is simulated · no paid calls");
    expect(player).toContain("Not real Jev results.");
    for (const said of ["SIMULATED LABELS, DATES & SCORES", "Simulated run", "ILLUSTRATIVE PATTERNS", '"SIMULATION"', '"SIMULATED"']) expect(engine).toContain(said);
  });
});

describe("the picture that stands for an ad", () => {
  const frames = (...times: (number | null)[]) => times.map((time, i) => ({ path: `ws/run/frames/ad/${i}.jpg`, time }));

  it("is a frame after the opening when there is one, else its only one", () => {
    expect(pictureFrame(frames(0, 1.5, 3, 4.5))).toBe(1);
    expect(pictureFrame(frames(0))).toBe(0);
    expect(pictureFrame(frames(null))).toBe(0);
    // A video whose frames all sit at the start: the first.
    expect(pictureFrame(frames(0, 0))).toBe(0);
    expect(pictureFrame([])).toBeNull();
  });

  it("is the same picture on the research page and on the studio's stage", () => {
    const row = (saved: unknown) =>
      ({ id: "ad-1", ad_key: "k", brand: "B", copy: "", headline: "", transcript: "", ocr: "", visual_notes: "", status: "complete", frames: saved, image_url: "https://cdn.example/a.jpg", ad_researcher_labels: [] }) as unknown as AdWithLabels;
    expect(toLabAd(row(frames(0, 1.5))).imageUrl).toBe(frameUrl("ad-1", 1));
    expect(toLabAd(row(frames(0))).imageUrl).toBe(frameUrl("ad-1", 0));
    // Not prepared: the page shows the source's picture, and the stage has none for it.
    expect(toLabAd(row(null)).imageUrl).toBe("https://cdn.example/a.jpg");
    // The studio goes by that rule, and by one number for how many a stage is handed.
    const studioPage = source(`${PAGES}/studio/page.tsx`);
    expect(studioPage).toContain("const frame = pictureFrame(readFrames(ad.frames));");
    expect(studioPage).toContain("const MAX_IMAGES = STAGE_PICTURES;");
    expect(STAGE_PICTURES).toBe(600);
  });
});
