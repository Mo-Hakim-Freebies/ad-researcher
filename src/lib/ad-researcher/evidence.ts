import "server-only";

/**
 * Ad Researcher · preparing what Jev sees: one JPEG for a still, up to four
 * sampled frames for a video, and the speech when a provider is set.
 *
 * The rules: fit within 1280 × 1280, pad with white to at least 280 × 280,
 * standard JPEG; frames at 0 s, min(1 s, ¼), min(3 s, ½) and 60% of the
 * video; mono 16 kHz FLAC up to 25 MB for speech.
 *
 * Ten minutes of a video is as much as is looked at. A longer one isn't
 * refused: its first ten minutes are sampled and listened to, as if the
 * video ended there, so the work and the cost per ad stay what they are for
 * a ten-minute video.
 *
 * Here `sharp` does the image work and a bundled FFmpeg only grabs frames
 * and audio. When FFmpeg can't run, a video falls back to its preview image
 * and says so.
 */
import { execFile } from "node:child_process";
import { access, constants, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import type { Frame } from "./providers";

const exec = promisify(execFile);

/** Bumped when the preparation changes, so old evidence is prepared again. */
export const VISUAL_VERSION = "creative-jpeg-v2";

/** How much of a video is looked at and listened to: its first ten minutes. */
export const MAX_VIDEO_SECONDS = 600;
/** Where to look when a video's length can't be read: its first seconds. */
const OPENING_TIMES = [0, 1, 3];

/** A JPEG, PNG or WebP, by its first bytes. */
export function rasterType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP")
    return "image/webp";
  return null;
}

/** The image rule, in sharp: upright, within 1280 × 1280, at least 280 × 280 on white, JPEG. */
export async function prepareImage(bytes: Uint8Array): Promise<Buffer> {
  const fitted = await sharp(bytes, { failOn: "error" })
    .rotate()
    .resize({ width: 1280, height: 1280, fit: "inside" })
    .flatten({ background: "#ffffff" })
    .toBuffer({ resolveWithObject: true });
  const { width, height } = fitted.info;
  const padX = Math.max(0, 280 - width),
    padY = Math.max(0, 280 - height);
  return sharp(fitted.data)
    .extend({
      left: Math.floor(padX / 2),
      right: Math.ceil(padX / 2),
      top: Math.floor(padY / 2),
      bottom: Math.ceil(padY / 2),
      background: "#ffffff",
    })
    .jpeg({ quality: 85, chromaSubsampling: "4:2:0", mozjpeg: false })
    .toBuffer();
}

/** The sampling times for a video of this length. A video over ten minutes is sampled as if it ended there. */
export function sampleTimes(duration: number) {
  const d = Math.min(duration, MAX_VIDEO_SECONDS);
  return [...new Set([0, Math.min(1, d / 4), Math.min(3, d / 2), Math.max(0, d * 0.6)])];
}

let ffmpegFound: Promise<string | null> | undefined;

/**
 * The bundled FFmpeg (@ffmpeg-installer's static build for this platform), if
 * it runs here. Found on disk rather than imported: the package works its own
 * path out at runtime, which a bundler can't follow, so the binary is looked
 * for in node_modules.
 *
 * It's looked for once, and everyone who asks while that is under way waits
 * for the same answer. Several ads are prepared at a time: the ones that asked
 * a moment after the first used to be told there was no FFmpeg, and had their
 * preview image analysed in place of the video.
 */
export function ffmpegPath(): Promise<string | null> {
  ffmpegFound ??= findFfmpeg().then((path) => {
    // "Not here" isn't kept: a binary that was only slow to start is looked for again by the next ad.
    if (!path) ffmpegFound = undefined;
    return path;
  });
  return ffmpegFound;
}

async function findFfmpeg(): Promise<string | null> {
  const platform = `${process.platform}-${process.arch}`;
  const roots = [process.cwd(), join(process.cwd(), "node_modules", "@ffmpeg-installer", "ffmpeg")];
  const candidates = roots.map((root) => join(root, "node_modules", "@ffmpeg-installer", platform, "ffmpeg"));
  for (const path of candidates) {
    try {
      await access(path, constants.X_OK);
      await exec(path, ["-version"], { timeout: 10000 });
      return path;
    } catch {
      // Not here, or can't run here: try the next place.
    }
  }
  return null;
}

/** Duration and whether there's sound, read from FFmpeg's own description of the file. */
export async function probeVideo(file: string, ffmpeg: string) {
  let stderr = "";
  try {
    await exec(ffmpeg, ["-hide_banner", "-i", file], { timeout: 15000 });
  } catch (e) {
    // With no output named, FFmpeg describes the input and exits non-zero.
    stderr = String((e as { stderr?: string }).stderr ?? "");
  }
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const duration = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
  return { duration, hasAudio: /Stream #\S+.*: Audio:/.test(stderr), hasVideo: /Stream #\S+.*: Video:/.test(stderr) };
}

/** Near the start of a video, playing up to a moment costs little. Further in, only jumping there is quick enough. */
const PLAY_UP_TO_SECONDS = 5;

async function grabFrame(ffmpeg: string, file: string, time: number): Promise<Buffer> {
  const grab = async (input: string[]) => {
    const { stdout } = await exec(
      ffmpeg,
      ["-v", "error", ...input, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"],
      { timeout: 30000, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout as Buffer;
  };
  // Jump straight to the moment: as quick six minutes in as at the start.
  let frame = await grab(["-ss", String(time), "-i", file]).catch((e) => {
    if (time > PLAY_UP_TO_SECONDS) throw e;
    return null;
  });
  // Some files can't be jumped into: no index, or a clock that doesn't start at zero. Play up to the moment instead.
  if (!frame?.length && time <= PLAY_UP_TO_SECONDS) frame = await grab(["-i", file, "-ss", String(time)]);
  if (!frame?.length) throw new Error("No frame at that time.");
  return frame;
}

export type VideoEvidence = {
  frames: Frame[];
  /** The whole video's length in seconds, or null when FFmpeg couldn't read one. */
  duration: number | null;
  hasAudio: boolean;
};

/**
 * Up to four prepared frames from a video file.
 *
 * The first frame has to be there. A later one that isn't is left out rather
 * than failing the ad: that happens when only the start of a file was fetched,
 * or when the length the file states is longer than what's in it. With no
 * readable length at all, the first seconds are sampled.
 */
export async function videoFrames(file: string, ffmpeg: string): Promise<VideoEvidence> {
  const { duration, hasAudio, hasVideo } = await probeVideo(file, ffmpeg);
  if (!hasVideo) throw new Error("Could not inspect video. Upload an MP4 or MOV, or import its transcript.");
  const known = Number.isFinite(duration) && duration > 0;
  const frames: Frame[] = [];
  for (const time of known ? sampleTimes(duration) : OPENING_TIMES) {
    let raw: Buffer;
    try {
      // Seeking to the very end can land past the last frame; step back a little.
      raw = await grabFrame(ffmpeg, file, time).catch(() => grabFrame(ffmpeg, file, Math.max(0, time - 0.5)));
    } catch (e) {
      if (!frames.length) throw e;
      continue;
    }
    frames.push({ bytes: await prepareImage(raw), time });
  }
  return { frames, duration: known ? duration : null, hasAudio };
}

/** Mono 16 kHz FLAC for the speech provider, at most 25 MB: the first ten minutes of sound, or all of it if shorter. */
export async function extractAudio(file: string, ffmpeg: string, seconds = MAX_VIDEO_SECONDS): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "ad-researcher-audio-"));
  try {
    const flac = join(dir, "audio.flac");
    await exec(ffmpeg, ["-y", "-v", "error", "-t", String(seconds), "-i", file, "-vn", "-ar", "16000", "-ac", "1", flac], { timeout: 60000 });
    const audio = await readFile(flac);
    if (audio.length > 25 * 1024 * 1024) throw new Error("Extracted audio exceeds 25 MB.");
    return audio;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A scratch file for FFmpeg to read, removed afterwards. */
export async function withTempFile<T>(bytes: Uint8Array, ext: string, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "ad-researcher-"));
  try {
    const file = join(dir, "media" + ext);
    await writeFile(file, bytes, { mode: 0o600 });
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
