// Ad Researcher · a video ad that is long, or big. A collected batch had 22 of its 97 ads fail with "Use a video
// between 0 and 600 seconds." and one with "Media exceeds size limit": long-form videos run as ads. Neither is a
// reason not to analyse an ad. Only a video's opening is looked at, so a long one is analysed from its first ten
// minutes, and one too big to fetch whole from the start of its file.
//
// These prepare real videos with the bundled FFmpeg, as the worker does; the network is a stand-in.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { hash } from "@/lib/ad-researcher/data";
import { ffmpegPath, probeVideo } from "@/lib/ad-researcher/evidence";
import type { AdRow, Db } from "@/lib/ad-researcher/store";
import { prepareEvidence, videoLength, videoNote, type FetchLimits } from "@/lib/ad-researcher/worker";
import { batch } from "./fake-db";

const exec = promisify(execFile);
const VIDEO = "https://video.cdninstagram.com/v/creative.mp4";
const PREVIEW = "https://scontent.cdninstagram.com/v/preview.jpg";
const SPEECH = "https://api.groq.com/openai/v1/audio/transcriptions";
const USUAL = "Visual decisions cover four sampled frames, not the entire video.";

let dir = "";
let ffmpeg = "";
/** Twelve minutes, with sound; its index at the front, as a CDN serves a video. */
let long: Buffer;
/** The same video with its index at the end: unreadable from its start alone. */
let longIndexLast: Buffer;
/** Twenty seconds, with sound. */
let short: Buffer;
let preview: Buffer;

beforeAll(async () => {
  ffmpeg = (await ffmpegPath())!;
  expect(ffmpeg).toBeTruthy();
  dir = await mkdtemp(join(tmpdir(), "ad-researcher-long-"));
  const make = (seconds: number, file: string, flags: string[]) =>
    exec(ffmpeg, [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", `testsrc=s=320x240:r=2:d=${seconds}`,
      "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
      "-c:v", "libx264", "-preset", "ultrafast", "-g", "4", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "32k", "-shortest", ...flags, join(dir, file),
    ]);
  await make(720, "long.mp4", ["-movflags", "+faststart"]);
  await exec(ffmpeg, ["-y", "-v", "error", "-i", join(dir, "long.mp4"), "-c", "copy", join(dir, "long-index-last.mp4")]);
  await make(20, "short.mp4", ["-movflags", "+faststart"]);
  long = await readFile(join(dir, "long.mp4"));
  longIndexLast = await readFile(join(dir, "long-index-last.mp4"));
  short = await readFile(join(dir, "short.mp4"));
  preview = await sharp({ create: { width: 640, height: 360, channels: 3, background: "#224466" } }).jpeg().toBuffer();
  // Big enough that a cut copy still has more than the megabyte it's told apart by.
  expect(long.length).toBeGreaterThan(2.5 * 1024 * 1024);
}, 120000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** The CDN and the speech provider. Keeps the sound it was sent, to see how much of the video that was. */
function network(
  video: Uint8Array,
  {
    speech = "The words spoken in the ad.",
    previewStatus = 200,
    busy = [],
  }: { speech?: string; previewStatus?: number; /** "Try again in this many seconds", for the first speech requests. */ busy?: number[] } = {},
) {
  const heard: Uint8Array[] = [];
  const asked: string[] = [];
  const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
    asked.push(String(url));
    if (String(url) === VIDEO) return new Response(new Uint8Array(video));
    if (String(url) === PREVIEW) return previewStatus === 200 ? new Response(new Uint8Array(preview)) : new Response(null, { status: previewStatus });
    if (String(url) === SPEECH) {
      const file = (init.body as FormData).get("file") as Blob;
      heard.push(new Uint8Array(await file.arrayBuffer()));
      const wait = busy[heard.length - 1];
      if (wait !== undefined) return new Response("too many requests", { status: 429, headers: { "retry-after": String(wait) } });
      return Response.json({ text: speech });
    }
    throw new Error(`unexpected request to ${url}`);
  }) as typeof fetch;
  return { fetchImpl, heard, asked };
}

const ad = (over: Partial<AdRow> = {}) =>
  ({
    ...batch({ id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Long form", ads: 1 }).ads[0],
    kind: "video",
    media_url: VIDEO,
    image_url: PREVIEW,
    copy: "Watch now: the full training.",
    transcript: "",
    status: "pending",
    error: null,
    ...over,
  }) as unknown as AdRow;

const prepare = (
  net: ReturnType<typeof network>,
  row: AdRow,
  limits: FetchLimits = {},
  env: Record<string, string> = { GROQ_API_KEY: "test-key" },
  timeLeft?: () => number,
) => prepareEvidence({ db: {} as Db, env, fetchImpl: net.fetchImpl, ffmpeg: async () => ffmpeg, timeLeft }, row, limits);

/** How long a piece of sound runs, in seconds. */
async function seconds(sound: Uint8Array) {
  const file = join(dir, `heard-${Math.random().toString(36).slice(2)}.flac`);
  await writeFile(file, sound);
  return (await probeVideo(file, ffmpeg)).duration;
}

describe("a video ad longer than ten minutes", () => {
  it("is analysed from its first ten minutes: four frames, the speech, and a note saying so", async () => {
    const net = network(long);
    const got = await prepare(net, ad());
    // 0 s, 1 s, 3 s and six minutes: 60% of the ten that are looked at.
    expect(got.frames.map((f) => f.time)).toEqual([0, 1, 3, 360]);
    for (const f of got.frames) expect([f.bytes[0], f.bytes[1]]).toEqual([0xff, 0xd8]);
    expect(got.transcript).toBe("The words spoken in the ad.");
    expect(got.warning).toBe(
      "This video is 12 min long, so only its first 10 minutes were analysed. Visual decisions cover four sampled frames from that part, not the entire video. The speech is from that part too.",
    );
    // The speech provider was sent ten minutes of sound, not twelve: what a ten-minute video costs.
    expect(net.heard).toHaveLength(1);
    expect(await seconds(net.heard[0])).toBeCloseTo(600, 0);
    expect(got.mediaHash).toBe(hash(long));
  }, 60000);

  it("is never refused for its length: the old message is gone", async () => {
    await expect(prepare(network(long), ad())).resolves.toBeTruthy();
    const source = await readFile(join(process.cwd(), "src", "lib", "ad-researcher", "evidence.ts"), "utf8");
    expect(source).not.toContain("Use a video between 0 and 600 seconds");
  }, 60000);

  it("says what it skipped when speech is switched off or has no key", async () => {
    const off = await prepare(network(long), ad(), {}, { GROQ_API_KEY: "test-key", TRANSCRIPTION_PROVIDER: "none" });
    expect(off.warning).toMatch(/^This video is 12 min long, so only its first 10 minutes were analysed\..* Speech skipped for this batch/);
    expect(off.warning).not.toContain("The speech is from that part too");
    const none = await prepare(network(long), ad(), {}, {});
    expect(none.warning).toMatch(/only its first 10 minutes were analysed\..* Speech skipped: no speech key configured\./);
  }, 60000);

  it("a video of ten minutes or less keeps its usual note, and all of its sound", async () => {
    const net = network(short);
    const got = await prepare(net, ad());
    expect(got.frames.map((f) => f.time).slice(0, 3)).toEqual([0, 1, 3]);
    expect(got.frames[3].time).toBeCloseTo(12, 1); // 60% of its twenty seconds
    expect(got.warning).toBe(USUAL);
    expect(await seconds(net.heard[0])).toBeCloseTo(20, 0);
  }, 60000);
});

describe("a video ad too big to fetch whole", () => {
  it("is analysed from the start of its file: the frames that are there, and the speech up to the cut", async () => {
    // Under half the file: the frame at six minutes is past the cut.
    const limit = Math.floor(long.length * 0.45);
    const net = network(long);
    const got = await prepare(net, ad(), { bytes: limit });
    expect(got.frames.map((f) => f.time)).toEqual([0, 1, 3]);
    expect(got.warning).toMatch(/^Only the start of this video could be fetched \(the file is larger than \d+ MB, or was slow to arrive\), so its opening was analysed\. Visual decisions cover three sampled frames from that part, not the entire video\. The speech is from that part too\.$/);
    expect(got.transcript).toBe("The words spoken in the ad.");
    const heard = await seconds(net.heard[0]);
    expect(heard).toBeGreaterThan(120);
    expect(heard).toBeLessThan(600);
  }, 60000);

  it("is the same creative however much of it arrived: told apart by its first megabyte", async () => {
    const a = await prepare(network(long), ad(), { bytes: Math.floor(long.length * 0.45) });
    const b = await prepare(network(long), ad(), { bytes: Math.floor(long.length * 0.6) });
    expect(a.mediaHash).toBe(hash(long.subarray(0, 1024 * 1024)));
    expect(b.mediaHash).toBe(a.mediaHash);
    expect(b.family).toBe(a.family);
    // A whole file is still told apart by all of it.
    expect((await prepare(network(long), ad())).mediaHash).toBe(hash(long));
  }, 60000);

  it("falls back to its preview image when the start alone can't be read", async () => {
    const net = network(longIndexLast);
    const got = await prepare(net, ad(), { bytes: Math.floor(longIndexLast.length * 0.45) });
    expect(got.frames).toHaveLength(1);
    expect(got.frames[0].time).toBeNull();
    expect([got.frames[0].bytes[0], got.frames[0].bytes[1]]).toEqual([0xff, 0xd8]);
    expect(got.warning).toBe(
      "This video is too big to read here: only the start of it could be fetched, and it can't be read from its start alone. Its preview image was analysed instead. Add a transcript or visual notes if the spoken message matters.",
    );
    expect(got.transcript).toBeUndefined();
    expect(net.heard).toHaveLength(0);
  }, 60000);

  it("says so plainly when there is no preview image to fall back to", async () => {
    const limit = Math.floor(longIndexLast.length * 0.45);
    const message = "This video is too big to read here, and it has no preview image to analyse instead. Add its transcript or visual notes.";
    await expect(prepare(network(longIndexLast), ad({ image_url: null }), { bytes: limit })).rejects.toThrow(message);
    await expect(prepare(network(longIndexLast, { previewStatus: 403 }), ad(), { bytes: limit })).rejects.toThrow(message);
  }, 60000);

  it("a picture is still refused when it's over the limit: there's no opening to a picture", async () => {
    await expect(prepare(network(long), ad({ kind: "image" }), { bytes: 1000 })).rejects.toThrow(/size limit/);
  });
});

describe("the speech of a video, inside a step's time", () => {
  // Six steps were stopped at the function's 60 seconds while two batches were analysed at once: the speech
  // provider kept answering "too many requests, try again in a while", and each ad waited it out.
  it("a busy provider is asked again only while there's time: waiting it out no longer holds the step", async () => {
    const net = network(short, { busy: [30, 30, 30] });
    const began = Date.now();
    const got = await prepare(net, ad(), {}, { GROQ_API_KEY: "test-key" }, () => 20_000);
    expect(Date.now() - began).toBeLessThan(8000); // it used to sleep 30 seconds, twice
    expect(net.heard).toHaveLength(1);
    expect(got.warning).toBe(
      "Visual decisions cover four sampled frames, not the entire video. Speech unavailable: Provider HTTP 429. Check credentials, model access, billing and rate limits.",
    );
    expect(got.transcript).toBe("");
    expect(got.frames).toHaveLength(4); // the ad is still analysed, from its pictures and words
  }, 30000);

  it("a short wait that fits is still waited out", async () => {
    const net = network(short, { busy: [1] });
    const got = await prepare(net, ad(), {}, { GROQ_API_KEY: "test-key" }, () => 20_000);
    expect(net.heard).toHaveLength(2);
    expect(got.transcript).toBe("The words spoken in the ad.");
    expect(got.warning).toBe(USUAL);
  }, 30000);

  it("with no time left for it, the speech isn't asked for, and the ad's note says so", async () => {
    const net = network(short);
    const got = await prepare(net, ad(), {}, { GROQ_API_KEY: "test-key" }, () => 5000);
    expect(net.heard).toHaveLength(0);
    expect(got.frames).toHaveLength(4);
    expect(got.warning).toBe(
      "Visual decisions cover four sampled frames, not the entire video. Speech skipped: fetching and sampling this video left no time to read its speech.",
    );
  }, 30000);
});

describe("a video that can't be read at all", () => {
  it("still fails, as it did: the whole file is here, so the preview image isn't passed off as the video", async () => {
    const net = network(new TextEncoder().encode("not a video at all ".repeat(200)));
    await expect(prepare(net, ad())).rejects.toThrow(/Could not inspect video/);
    expect(net.asked).toEqual([VIDEO]);
  }, 30000);
});

describe("the note on a video", () => {
  it("says the length the way a person would", () => {
    expect(videoLength(601)).toBe("10 min 1 s");
    expect(videoLength(620.4)).toBe("10 min 20 s");
    expect(videoLength(720)).toBe("12 min");
    expect(videoLength(2531)).toBe("42 min");
    expect(videoLength(3600)).toBe("1 h");
    expect(videoLength(3900)).toBe("1 h 5 min");
  });

  it("keeps the usual words for a whole video of ten minutes or less, and names what was left out otherwise", () => {
    const four = [1, 2, 3, 4];
    expect(videoNote({ frames: four, duration: 30 }, false)).toBe(USUAL);
    expect(videoNote({ frames: four, duration: 600 }, false)).toBe(USUAL);
    expect(videoNote({ frames: four, duration: 601 }, false)).toMatch(/^This video is 10 min 1 s long, so only its first 10 minutes were analysed\./);
    expect(videoNote({ frames: [1], duration: null }, false)).toBe(
      "This video's length couldn't be read, so its opening was analysed. Visual decisions cover one sampled frame from its first seconds, not the entire video.",
    );
    expect(videoNote({ frames: [1, 2], duration: 2400 }, true)).toMatch(/^Only the start of this video could be fetched \(the file is larger than 80 MB, or was slow to arrive\).* two sampled frames /);
  });
});
