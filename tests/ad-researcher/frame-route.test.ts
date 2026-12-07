// Ad Researcher · an ad's prepared picture, as the dashboard asks for it. The graph draws each creative's picture a
// few pixels wide, so it asks for a small copy (?thumb=1) instead of the whole frame. No database and no file store
// here: both are stood in for, and the pictures are made on the spot.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { pictured, thumbUrl } from "@/app/admin/ad-researcher/art";

const AD = "51701f6f-8fd9-4b8f-843f-1f4393fd3ad8";
const PATH = "ws-1/run-1/frames/ad-1/0.jpg";

const world = vi.hoisted(() => ({
  frames: null as unknown,
  file: null as Uint8Array | null,
  signed: "https://files.example/object/sign/ad-researcher/frame.jpg?token=abc" as string | null,
  asked: [] as string[],
  /** Small copies already kept in the file store, by path. */
  kept: new Map<string, Uint8Array>(),
}));

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (task: () => Promise<void>) => void task() }));

vi.mock("@/lib/local-db", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (column: string, value: string) => ({
          maybeSingle: async () => {
            world.asked.push(`${table}.${columns} where ${column} = ${value}`);
            return { data: world.frames === null ? null : { frames: world.frames } };
          },
        }),
      }),
    }),
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          world.asked.push(`download ${bucket}/${path}`);
          const kept = world.kept.get(path);
          if (kept) return { data: new Blob([kept as BlobPart]) };
          if (path.includes("/thumbs/")) return { data: null };
          return { data: world.file ? new Blob([world.file as BlobPart]) : null };
        },
        upload: async (path: string, body: Uint8Array) => {
          world.asked.push(`upload ${bucket}/${path}`);
          world.kept.set(path, body);
          return { data: { path }, error: null };
        },
        createSignedUrl: async (path: string, seconds: number) => {
          world.asked.push(`sign ${bucket}/${path} for ${seconds}s`);
          return { data: world.signed ? { signedUrl: world.signed } : null };
        },
      }),
    },
  }),
}));

/** A frame as the engine prepares one: a JPEG, up to 1,280 pixels across. */
const frame = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 90, b: 40 } } })
    .jpeg({ quality: 85 })
    .toBuffer();

async function ask(address: string, at: { adId?: string; index?: string } = {}) {
  const { GET } = await import("@/app/api/ad-researcher/frame/[adId]/[index]/route");
  return GET(new NextRequest(`http://127.0.0.1:3777${address}`), { params: Promise.resolve({ adId: at.adId ?? AD, index: at.index ?? "0" }) });
}

beforeEach(async () => {
  world.frames = [{ path: PATH, time: 0 }, { path: "ws-1/run-1/frames/ad-1/1.jpg", time: 1.5 }];
  world.file = new Uint8Array(await frame(1024, 1280));
  world.signed = "https://files.example/object/sign/ad-researcher/frame.jpg?token=abc";
  world.asked = [];
  world.kept = new Map();
});

describe("an ad's small picture", () => {
  it("is a JPEG no bigger than 128 pixels, the shape the frame is", async () => {
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const bytes = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 102, 128]);
    // A frame is some hundred times the size of what the graph needs of it.
    expect(bytes.length).toBeLessThan(world.file!.length / 4);
    expect(bytes.length).toBeLessThan(6000);
    // It read the ad's frames, looked for a small copy kept before, made one from that frame and kept it: nothing was signed.
    expect(world.asked).toEqual([
      `ad_researcher_ads.frames where id = ${AD}`,
      "download ad-researcher/ws-1/run-1/thumbs/ad-1/0-128.jpg",
      `download ad-researcher/${PATH}`,
      "upload ad-researcher/ws-1/run-1/thumbs/ad-1/0-128.jpg",
    ]);
  });

  it("is made once: the next reader gets the kept copy, and the frame isn't read or resized again", async () => {
    const first = Buffer.from(await (await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`)).arrayBuffer());
    world.asked = [];
    const again = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(again.status).toBe(200);
    expect(Buffer.from(await again.arrayBuffer()).equals(first)).toBe(true);
    expect(again.headers.get("cache-control")).toBe("private, max-age=604800, immutable");
    expect(world.asked).toEqual([`ad_researcher_ads.frames where id = ${AD}`, "download ad-researcher/ws-1/run-1/thumbs/ad-1/0-128.jpg"]);
  });

  it("has a middle size (?thumb=2) of 320 pixels, kept apart from the small one", async () => {
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=2`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 256, 320]);
    expect(bytes.length).toBeLessThan(world.file!.length / 2);
    expect([...world.kept.keys()]).toEqual(["ws-1/run-1/thumbs/ad-1/0-320.jpg"]);
  });

  it("is still sent when it can't be kept", async () => {
    world.kept = new Map();
    const original = world.kept.set.bind(world.kept);
    world.kept.set = () => {
      throw new Error("store is full");
    };
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(res.status).toBe(200);
    world.kept.set = original;
  });

  it("is kept by the reader's own browser for a week, and by nothing in between", async () => {
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(res.headers.get("cache-control")).toBe("private, max-age=604800, immutable");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("keeps a wide frame wide, and never makes a small one bigger", async () => {
    world.file = new Uint8Array(await frame(1280, 720));
    let meta = await sharp(Buffer.from(await (await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`)).arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([128, 72]);
    world.file = new Uint8Array(await frame(60, 80));
    world.kept = new Map();
    meta = await sharp(Buffer.from(await (await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`)).arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([60, 80]);
  });

  it("is of the frame that was asked for", async () => {
    await ask(`/api/ad-researcher/frame/${AD}/1?thumb=1`, { index: "1" });
    expect(world.asked).toContain("download ad-researcher/ws-1/run-1/frames/ad-1/1.jpg");
    expect(world.asked).toContain("upload ad-researcher/ws-1/run-1/thumbs/ad-1/1-128.jpg");
  });

  it("isn't there for an ad with no such frame, a missing file or a file that isn't a picture", async () => {
    expect((await ask(`/api/ad-researcher/frame/${AD}/3?thumb=1`, { index: "3" })).status).toBe(404);
    world.frames = [];
    expect((await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`)).status).toBe(404);
    world.frames = null; // no such ad, or not one this workspace may see
    expect((await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`)).status).toBe(404);
    world.frames = [{ path: PATH, time: 0 }];
    world.file = null;
    expect((await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`)).status).toBe(404);
    world.file = new TextEncoder().encode("<html>not a picture</html>");
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("private, max-age=0, must-revalidate");
  });

  it("a kept file that isn't a picture is ignored and made again from the frame", async () => {
    world.kept.set("ws-1/run-1/thumbs/ad-1/0-128.jpg", new TextEncoder().encode("<html>empty</html>"));
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(res.status).toBe(200);
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.format, meta.height]).toEqual(["jpeg", 128]);
    expect(world.asked).toContain(`download ad-researcher/${PATH}`);
    expect(res.headers.get("cache-control")).toBe("private, max-age=604800, immutable");
  });

  it("a kept file that is empty is ignored too", async () => {
    world.kept.set("ws-1/run-1/thumbs/ad-1/0-128.jpg", new Uint8Array());
    const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(res.status).toBe(200);
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).format).toBe("jpeg");
  });

  it("when the small copy can't be made, the frame itself is sent and not kept for a week", async () => {
    const resize = sharp.prototype.resize;
    sharp.prototype.resize = function () {
      throw new Error("cannot resize");
    };
    try {
      const res = await ask(`/api/ad-researcher/frame/${AD}/0?thumb=2`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, max-age=0, must-revalidate");
      expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(world.file!))).toBe(true);
      expect([...world.kept.keys()]).toEqual([]);
    } finally {
      sharp.prototype.resize = resize;
    }
  });

  it("a miss is not kept by the browser", async () => {
    const res = await ask(`/api/ad-researcher/frame/${AD}/3?thumb=1`, { index: "3" });
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("private, max-age=0, must-revalidate");
  });

  it("an address that isn't an ad's is refused before anything is read", async () => {
    for (const at of [{ adId: "not-an-id" }, { adId: "../../etc/passwd" }, { index: "4" }, { index: "-1" }, { index: "1.5" }, { index: "x" }]) {
      expect((await ask(`/api/ad-researcher/frame/x/0?thumb=1`, at)).status).toBe(404);
    }
    expect(world.asked).toEqual([]);
  });
});

describe("the whole frame", () => {
  it("is sent as it is, kept by the browser for a week, whatever else the address says", async () => {
    for (const address of [`/api/ad-researcher/frame/${AD}/0`, `/api/ad-researcher/frame/${AD}/0?thumb=0`, `/api/ad-researcher/frame/${AD}/0?thumb=yes`, `/api/ad-researcher/frame/${AD}/0?size=1`]) {
      world.asked = [];
      const res = await ask(address);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      expect(res.headers.get("cache-control")).toBe("private, max-age=604800, immutable");
      expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(world.file!))).toBe(true);
      expect(world.asked).toEqual([`ad_researcher_ads.frames where id = ${AD}`, `download ad-researcher/${PATH}`]);
    }
    world.file = null;
    expect((await ask(`/api/ad-researcher/frame/${AD}/0`)).status).toBe(404);
  });
});

describe("where a creative's small picture comes from", () => {
  it("a prepared frame has a small copy; any other picture is used as it is", () => {
    expect(thumbUrl(`/api/ad-researcher/frame/${AD}/0`)).toBe(`/api/ad-researcher/frame/${AD}/0?thumb=1`);
    expect(thumbUrl(`/api/ad-researcher/frame/${AD}/0`, 2)).toBe(`/api/ad-researcher/frame/${AD}/0?thumb=2`);
    expect(thumbUrl("https://scontent.example/v/t39/ad.jpg?stp=dst-jpg&oh=1")).toBe("https://scontent.example/v/t39/ad.jpg?stp=dst-jpg&oh=1");
    expect(thumbUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(thumbUrl(null)).toBeNull();
    expect(thumbUrl(undefined)).toBeNull();
    expect(thumbUrl("")).toBeNull();
  });

  it("a creative has a picture when it has a frame or a link; otherwise it's a dot", () => {
    expect(pictured({ imageUrl: `/api/ad-researcher/frame/${AD}/0` })).toBe(true);
    expect(pictured({ imageUrl: "https://scontent.example/ad.jpg" })).toBe(true);
    expect(pictured({})).toBe(false);
    expect(pictured({ imageUrl: null })).toBe(false);
    expect(pictured({ imageUrl: "" })).toBe(false);
  });

  it("a small copy that wouldn't load falls back to the frame itself, and a picture in a dialog is asked for at once", () => {
    const art = readFileSync("src/app/admin/ad-researcher/art.tsx", "utf8");
    expect(art).toContain("const src = small && missed !== small ? small : full && missed !== full ? full : null;");
    expect(art).toContain("setMissed(src)");
    expect(art).toContain('loading={eager ? "eager" : "lazy"}');
    const detail = readFileSync("src/app/admin/ad-researcher/ad-detail.tsx", "utf8");
    expect(detail).toContain('<Art ad={ad} thumb="medium" eager />');
  });
});
