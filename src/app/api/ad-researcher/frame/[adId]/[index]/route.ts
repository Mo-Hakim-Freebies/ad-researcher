import { after, NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { createClient } from "@/lib/local-db";
import { BUCKET, readFrames } from "@/lib/ad-researcher/store";

/**
 * A prepared frame of an Ad Researcher ad, for the dashboard: the picture itself, read from the local file store
 * (./data/storage, or the demo's).
 *
 * With ?thumb=1 it answers with a small copy instead (128 pixels), and with ?thumb=2 a middle-sized one (320
 * pixels, for the archive's tiles and the panels' pictures). A frame is up to 1,280 pixels across, and the page
 * draws dozens of them a hundred pixels wide.
 *
 * A small copy is made once: it's kept beside the frame in the local file store, so every later request (any
 * browser, any day) reads a few kilobytes instead of the whole frame and resizing it again.
 *
 * A good small copy is kept by the reader's browser for a week. A miss, a copy that isn't a picture, or the
 * whole frame sent because the small one couldn't be made, is not: the browser must ask again, and a bad file
 * in the store is made again from the frame rather than served.
 */
export const dynamic = "force-dynamic";
/** Making a small copy reads the frame and resizes it; a page of tiles may ask for many at once. */
export const maxDuration = 30;

const params = z.object({ adId: z.uuid(), index: z.coerce.number().int().min(0).max(3) });
/** The longer side of each small copy, and its JPEG quality: twice the biggest it's shown, for sharp screens. */
const COPIES = {
  "1": { side: 128, quality: 72 },
  "2": { side: 320, quality: 78 },
} as const;
const TYPE = { "Content-Type": "image/jpeg", "Referrer-Policy": "no-referrer" };
/** A frame never changes once it's prepared, so a good copy of it can be kept for a week. */
const KEPT = { ...TYPE, "Cache-Control": "private, max-age=604800, immutable" };
/** A miss or a stand-in must be asked for again: never stored as if it were the picture. */
const FRESH = { ...TYPE, "Cache-Control": "private, max-age=0, must-revalidate" };
const MISS = { "Cache-Control": "private, max-age=0, must-revalidate" };

/** Where a frame's small copy is kept: the same workspace folder (the store's rule is by that folder), beside its frames. */
const copyPath = (framePath: string, side: number) => framePath.replace(/\/frames\/([^/]+)\/(\d+)\.jpg$/, `/thumbs/$1/$2-${side}.jpg`);

/** A JPEG the store actually held, not an empty file or an error page saved under the picture's name. */
const asJpeg = async (file: Blob | null) => {
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 32 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  return bytes;
};

const miss = (error: string, status: number) => NextResponse.json({ error }, { status, headers: MISS });

export async function GET(request: NextRequest, ctx: { params: Promise<{ adId: string; index: string }> }) {
  const parsed = params.safeParse(await ctx.params);
  if (!parsed.success) return miss("Not found", 404);
  const db = await createClient();
  const { data: ad } = await db.from("ad_researcher_ads").select("frames").eq("id", parsed.data.adId).maybeSingle();
  const frame = readFrames(ad?.frames)[parsed.data.index];
  if (!frame) return miss("Frame not found", 404);
  const copy = COPIES[request.nextUrl.searchParams.get("thumb") as keyof typeof COPIES];
  const keptAt = copy ? copyPath(frame.path, copy.side) : null;
  if (copy && keptAt && keptAt !== frame.path) {
    // Made before: a few kilobytes, no resizing. A file that isn't a JPEG is ignored and made again below.
    const { data: kept } = await db.storage.from(BUCKET).download(keptAt);
    const jpeg = await asJpeg(kept);
    if (jpeg) return new Response(jpeg, { headers: KEPT });
  }
  const { data: file } = await db.storage.from(BUCKET).download(frame.path);
  const whole = await asJpeg(file);
  if (!whole) return miss("Frame not found", 404);
  if (!copy) return new Response(whole, { headers: KEPT });
  try {
    const small = await sharp(Buffer.from(whole))
      .resize({ width: copy.side, height: copy.side, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: copy.quality })
      .toBuffer();
    if (keptAt && keptAt !== frame.path) {
      // Keep it for the next reader, after this one has been answered. A copy that can't be kept is made again next time.
      const keep = async () => {
        try {
          await db.storage.from(BUCKET).upload(keptAt, small, { contentType: "image/jpeg", upsert: true });
        } catch {}
      };
      try {
        after(keep);
      } catch {
        await keep();
      }
    }
    return new Response(new Uint8Array(small), { headers: KEPT });
  } catch {
    // The frame itself is still a picture: send that, briefly, so the page isn't left blank, and try the small copy again next time.
    return new Response(whole, { headers: FRESH });
  }
}
