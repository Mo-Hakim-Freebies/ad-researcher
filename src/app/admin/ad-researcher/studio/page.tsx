import { cookies } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/local-db";
import { frameUrl, pictureFrame, readFrames, type AdRow } from "@/lib/ad-researcher/store";
import { LOOK_COOKIE, lookFrom } from "@/lib/ad-researcher/look";
import { LENGTHS, SPEEDS, STAGE_PICTURES } from "@/lib/ad-researcher/motion";
import { batchDay, creatorOf } from "@/lib/ad-researcher/pages";
import { Studio } from "./studio";

/**
 * Ad Researcher · the recording studio: the research animated, for screen
 * recordings and social clips. Agency side only, like the rest of Ad
 * Researcher. Four looks over the creatives that have been analysed: every
 * creator's together, or one creator's. Every count, label, date and score in
 * it is simulated, and nothing here calls a paid provider.
 *
 * The look picked here is also the look Ad Researcher's own pages wear, this
 * one included: it's remembered in a cookie (src/lib/ad-researcher/look.ts),
 * and the research page has the same picker, which changes the same one. The
 * stage always opens on it, whatever the address says.
 */
export const metadata = { title: "Recording studio · Ad Researcher" };

const MAX_IMAGES = STAGE_PICTURES;
/** As many ads as are read to find them. */
const MAX_ADS = 3000;

type Pictured = Pick<AdRow, "id" | "run_id" | "frames">;

/**
 * One image per ad: a video's later frame, a still's only one. Nothing for an ad that hasn't been prepared. It's the
 * picture the research page shows for the ad too (pictureFrame), so a creator's stage is the same on both pages.
 */
function pictureOf(ad: Pictured): string | null {
  const frame = pictureFrame(readFrames(ad.frames));
  return frame === null ? null : frameUrl(ad.id, frame);
}

/** Every creator's pictures, dealt in turn, so a long batch doesn't crowd a short one off the stage. */
function dealt(ads: Pictured[], order: string[]): string[] {
  const piles = new Map<string, string[]>(order.map((id) => [id, []]));
  for (const ad of ads) {
    const picture = pictureOf(ad);
    if (picture) piles.get(ad.run_id)?.push(picture);
  }
  const out: string[] = [];
  for (let turn = 0; out.length < MAX_IMAGES; turn++) {
    let any = false;
    for (const pile of piles.values()) {
      if (turn >= pile.length) continue;
      any = true;
      out.push(pile[turn]);
      if (out.length >= MAX_IMAGES) break;
    }
    if (!any) break;
  }
  return out;
}

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ format?: string; duration?: string; speed?: string; clean?: string; run?: string }>;
}) {
  const params = await searchParams;
  const db = await createClient();

  const { data: batches } = await db
    .from("ad_researcher_runs")
    .select("id, name, created_at")
    .order("created_at", { ascending: false })
    .limit(60);
  // Each batch is listed as its creator, as on the research page. The day is only there to tell two batches of one creator apart.
  const listed = (batches ?? []).map((b) => ({ id: b.id, creator: creatorOf(b).name, day: batchDay(b.created_at) }));
  const sharing = new Map<string, number>();
  for (const b of listed) sharing.set(b.creator.toLowerCase(), (sharing.get(b.creator.toLowerCase()) ?? 0) + 1);
  const runs = listed.map((b) => ({
    id: b.id,
    name: (sharing.get(b.creator.toLowerCase()) ?? 0) > 1 && b.day ? `${b.creator} · ${b.day}` : b.creator,
  }));

  const runId = z.uuid().safeParse(params.run);
  const run = runId.success ? (runs.find((r) => r.id === runId.data) ?? null) : null;
  let images: string[] = [];
  if (run) {
    const { data: ads } = await db
      .from("ad_researcher_ads")
      .select("id, run_id, frames")
      .eq("run_id", run.id)
      .order("position", { ascending: true })
      .limit(2000);
    images = (ads ?? [])
      .flatMap((ad) => pictureOf(ad) ?? [])
      .slice(0, MAX_IMAGES);
  } else if (runs.length) {
    // No creator picked: everyone's creatives together, the most variety a wall can have.
    const { data: ads } = await db
      .from("ad_researcher_ads")
      .select("id, run_id, frames")
      .in(
        "run_id",
        runs.map((r) => r.id),
      )
      .order("position", { ascending: true })
      .limit(MAX_ADS);
    images = dealt(
      ads ?? [],
      runs.map((r) => r.id),
    );
  }

  // The look Ad Researcher is wearing: the stage's, and this page's around it.
  const worn = lookFrom((await cookies()).get(LOOK_COOKIE)?.value);
  const duration = LENGTHS.find((d) => String(d) === params.duration) ?? 20;
  const speed = SPEEDS.find((s) => String(s) === params.speed) ?? 1;

  return (
    <Studio
      key={run?.id ?? "all"}
      runs={runs}
      run={run}
      images={images}
      pageLook={worn}
      initial={{ portrait: params.format === "portrait", duration, speed, clean: params.clean === "1" }}
    />
  );
}
