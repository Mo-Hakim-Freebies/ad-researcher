// Ad Researcher · preparing evidence with sharp and the bundled FFmpeg.
import { describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import {
  extractAudio,
  ffmpegPath,
  prepareImage,
  probeVideo,
  rasterType,
  sampleTimes,
  videoFrames,
  withTempFile,
} from "@/lib/ad-researcher/evidence";

const exec = promisify(execFile);
const size = async (bytes: Uint8Array) => {
  const m = await sharp(bytes).metadata();
  return { w: m.width!, h: m.height!, format: m.format };
};
const solid = (w: number, h: number, format: "png" | "jpeg" | "webp" = "png", alpha = false) =>
  sharp({ create: { width: w, height: h, channels: alpha ? 4 : 3, background: alpha ? { r: 0, g: 0, b: 255, alpha: 0 } : "#0000ff" } })
    [format]()
    .toBuffer();

describe("images", () => {
  it("fits within 1280 × 1280, pads to at least 280 × 280, and is a JPEG", async () => {
    const small = await size(await prepareImage(await solid(320, 180)));
    expect(small).toEqual({ w: 1280, h: 720, format: "jpeg" }); // FFmpeg's scale filter enlarges to fit, and so does this
    const large = await size(await prepareImage(await solid(4000, 3000, "jpeg")));
    expect(large.w).toBe(1280);
    expect(large.h).toBe(960);
    const banner = await size(await prepareImage(await solid(2560, 100, "webp")));
    expect(banner).toEqual({ w: 1280, h: 280, format: "jpeg" }); // 1280 × 50, padded with white to 280
    for (const s of [small, large, banner]) {
      expect(s.w).toBeGreaterThanOrEqual(280);
      expect(s.h).toBeGreaterThanOrEqual(280);
      expect(s.w).toBeLessThanOrEqual(1280);
      expect(s.h).toBeLessThanOrEqual(1280);
    }
  });

  it("transparent pixels become white, not black", async () => {
    const out = await prepareImage(await solid(400, 400, "png", true));
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]].every((v) => v > 240)).toBe(true);
  });

  it("knows a JPEG, PNG and WebP by their bytes, and nothing else", async () => {
    expect(rasterType(await solid(10, 10, "jpeg"))).toBe("image/jpeg");
    expect(rasterType(await solid(10, 10, "png"))).toBe("image/png");
    expect(rasterType(await solid(10, 10, "webp"))).toBe("image/webp");
    expect(rasterType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    await expect(prepareImage(new TextEncoder().encode("not an image"))).rejects.toThrow();
  });
});

describe("videos", () => {
  it("samples at 0 s, min(1 s, ¼), min(3 s, ½) and 60%, without repeats", () => {
    expect(sampleTimes(4)).toEqual([0, 1, 2, 2.4]);
    expect(sampleTimes(30)).toEqual([0, 1, 3, 18]);
    expect(sampleTimes(1)).toEqual([0, 0.25, 0.5, 0.6]);
    expect(sampleTimes(0)).toEqual([0]);
  });

  it("samples a video over ten minutes as if it ended at ten", () => {
    expect(sampleTimes(600)).toEqual([0, 1, 3, 360]);
    expect(sampleTimes(601)).toEqual([0, 1, 3, 360]);
    expect(sampleTimes(2531)).toEqual([0, 1, 3, 360]);
  });

  it("everyone who asks for FFmpeg while it's being looked for gets it (ads are prepared four at a time)", async () => {
    // A fresh copy of the module, as a server that has just started has: nothing looked for yet.
    vi.resetModules();
    const fresh = await import("@/lib/ad-researcher/evidence");
    const asked = await Promise.all([fresh.ffmpegPath(), fresh.ffmpegPath(), fresh.ffmpegPath(), fresh.ffmpegPath()]);
    expect(asked[0]).toBeTruthy();
    // The three that asked a moment later used to be told there was none, and their videos' preview images were analysed instead.
    expect(asked).toEqual([asked[0], asked[0], asked[0], asked[0]]);
    expect(await fresh.ffmpegPath()).toBe(asked[0]);
  });

  it("the bundled FFmpeg runs, takes four prepared frames, finds the sound and extracts it as FLAC", async () => {
    const ffmpeg = await ffmpegPath();
    expect(ffmpeg).toBeTruthy();
    const dir = await mkdtemp(join(tmpdir(), "ad-researcher-test-"));
    try {
      const silent = join(dir, "silent.mp4");
      await exec(ffmpeg!, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=green:s=320x240:d=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", silent]);
      const v = await videoFrames(silent, ffmpeg!);
      expect(v.frames.map((f) => f.time)).toEqual([0, 1, 2, 2.4]);
      expect(v.hasAudio).toBe(false);
      expect(v.duration).toBeCloseTo(4, 0);
      for (const f of v.frames) {
        expect([f.bytes[0], f.bytes[1]]).toEqual([0xff, 0xd8]);
        const s = await size(f.bytes);
        expect(s.w).toBeGreaterThanOrEqual(280);
        expect(s.h).toBeGreaterThanOrEqual(280);
      }
      const talking = join(dir, "talking.mp4");
      await exec(ffmpeg!, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", talking]);
      expect((await probeVideo(talking, ffmpeg!)).hasAudio).toBe(true);
      const flac = await extractAudio(talking, ffmpeg!);
      expect(flac.subarray(0, 4).toString("ascii")).toBe("fLaC");
      await expect(videoFrames(join(dir, "missing.mp4"), ffmpeg!)).rejects.toThrow(/Could not inspect video/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60000);

  it("takes the frames that are there from a file cut short, and the opening of one with no stated length", async () => {
    const ffmpeg = await ffmpegPath();
    const dir = await mkdtemp(join(tmpdir(), "ad-researcher-test-"));
    try {
      // Twenty seconds with its index at the front, as a CDN serves it, then only the first 40% of the file.
      const whole = join(dir, "whole.mp4");
      await exec(ffmpeg!, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x240:r=5:d=20", "-f", "lavfi", "-i", "sine=frequency=440:duration=20", "-c:v", "libx264", "-preset", "ultrafast", "-g", "5", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", whole]);
      const bytes = await readFile(whole);
      const cut = join(dir, "cut.mp4");
      await writeFile(cut, bytes.subarray(0, Math.floor(bytes.length * 0.4)));
      const v = await videoFrames(cut, ffmpeg!);
      expect(v.duration).toBeCloseTo(20, 0); // the index still states the whole length
      expect(v.frames.map((f) => f.time)).toEqual([0, 1, 3]); // the frame at twelve seconds is past the cut
      expect(v.hasAudio).toBe(true);
      // The sound that's there comes out, and FFmpeg doesn't call the missing rest a failure.
      const flac = await extractAudio(cut, ffmpeg!);
      expect(flac.subarray(0, 4).toString("ascii")).toBe("fLaC");

      // No more than the seconds asked for.
      const five = join(dir, "five.flac");
      await writeFile(five, await extractAudio(whole, ffmpeg!, 5));
      expect((await probeVideo(five, ffmpeg!)).duration).toBeCloseTo(5, 0);

      // A bare H.264 stream states no length: its first seconds are sampled.
      const bare = join(dir, "bare.h264");
      await exec(ffmpeg!, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x240:d=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "h264", bare]);
      const b = await videoFrames(bare, ffmpeg!);
      expect(b.duration).toBeNull();
      expect(b.frames.length).toBeGreaterThanOrEqual(1);
      expect(b.frames[0].time).toBe(0);

      // With its index at the end, the start of a file can't be read at all.
      const last = join(dir, "last.mp4");
      await exec(ffmpeg!, ["-y", "-v", "error", "-i", whole, "-c", "copy", last]);
      const lastCut = join(dir, "last-cut.mp4");
      await writeFile(lastCut, (await readFile(last)).subarray(0, Math.floor(bytes.length * 0.4)));
      await expect(videoFrames(lastCut, ffmpeg!)).rejects.toThrow(/Could not inspect video/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60000);

  it("hands FFmpeg a scratch file and removes it afterwards", async () => {
    let seen = "";
    const n = await withTempFile(new Uint8Array([1, 2, 3]), ".mp4", async (file) => {
      seen = file;
      return 7;
    });
    expect(n).toBe(7);
    await expect(exec("test", ["-e", seen])).rejects.toBeTruthy();
  });
});
