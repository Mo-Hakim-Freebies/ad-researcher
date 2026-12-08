import { redirect } from "next/navigation";
import { z } from "zod";
import { builtInKind, createClient } from "@/lib/local-db";
import { tenseOf } from "@/lib/ad-researcher/core";
import { batchDay, creatorOf, pagePictures } from "@/lib/ad-researcher/pages";
import { RUN_COLUMNS, loadRunAds, toLabAd, toLabBrief } from "@/lib/ad-researcher/store";
import { isSetup, variationFacts, REPLAY_SECONDS, VARIATION_LENGTHS, VARIATION_SPEEDS } from "@/lib/ad-researcher/variations";
import type { ReplayAd } from "./replay-run";
import { Variations } from "./variations";

/**
 * Ad Researcher · Variations: how a batch plays, picked from five setups.
 *
 * The four motion studies (Reference / Light, Control room, Creative stream,
 * Under the lens) and the replay of the run, where the wall, the counters and
 * the map share one clock. Each plays one batch's own analysed creatives and
 * saved results; nothing is analysed again and nothing calls a paid provider.
 * Agency side only, like the rest of Ad Researcher. The research page links
 * here; it has no player of its own.
 */
export const metadata = { title: "Variations · Ad Researcher" };

/** As much of an ad's words as the replay shows. */
const WORDS = 600;

export default async function VariationsPage({
  searchParams,
}: {
  searchParams: Promise<{ run?: string; variant?: string; format?: string; duration?: string; speed?: string; scan?: string; seconds?: string; clean?: string }>;
}) {
  const params = await searchParams;
  const db = await createClient();

  const BATCH = "id, name, status, created_at, apify_input";
  const { data: newest } = await db.from("ad_researcher_runs").select(BATCH).order("created_at", { ascending: false }).limit(60);
  const batches = newest ?? [];
  // Each batch is listed as its creator, as on the research page. The day only tells two batches of one creator apart.
  const listed = batches.map((b) => ({ batch: b, creator: creatorOf(b), day: batchDay(b.created_at) }));
  const sharing = new Map<string, number>();
  for (const { creator } of listed) sharing.set(creator.name.toLowerCase(), (sharing.get(creator.name.toLowerCase()) ?? 0) + 1);
  const named = (b: (typeof listed)[number]) => ((sharing.get(b.creator.name.toLowerCase()) ?? 0) > 1 && b.day ? `${b.creator.name} · ${b.day}` : b.creator.name);
  const runs = listed.map((b) => ({ id: b.batch.id, name: named(b) }));

  const runId = z.uuid().safeParse(params.run);
  const { data: run } = runId.success ? await db.from("ad_researcher_runs").select(RUN_COLUMNS).eq("id", runId.data).maybeSingle() : { data: null };

  // Nothing picked, or a batch that's gone: the newest one whose collection didn't fail, at its own address.
  if (!run) {
    // As on the research page: the built-in examples of real ads are a click away, not where it opens.
    const landing =
      batches.find((b) => b.status !== "collection_error" && builtInKind(b.id) !== "example") ??
      batches.find((b) => b.status !== "collection_error") ??
      batches[0];
    if (landing && landing.id !== params.run) {
      const to = new URLSearchParams({ run: landing.id });
      for (const key of ["variant", "format", "duration", "speed", "scan", "seconds", "clean"] as const) {
        const value = params[key];
        if (value) to.set(key, value);
      }
      redirect(`/admin/ad-researcher/variations?${to}`);
    }
    return (
      <div className="space-y-4 pb-16">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Ad Researcher · Variations</h1>
        <p className="max-w-xl text-[14px] text-ink-soft">
          No batches yet. Collect or upload ads on the research page and analyse them: every setup here plays a batch&apos;s own results.
        </p>
      </div>
    );
  }

  const [rows, { data: briefRows }] = await Promise.all([
    loadRunAds(db, run.id),
    db.from("ad_researcher_briefs").select("*").eq("run_id", run.id).order("position"),
  ]);
  const ads = rows.map(toLabAd);
  const creator = creatorOf(run);
  // An older batch than the sixty listed still gets its place in the list.
  if (!runs.some((r) => r.id === run.id)) runs.push({ id: run.id, name: creator.name });
  const name = runs.find((r) => r.id === run.id)?.name ?? creator.name;

  const cost = run.jev_cost_usd === null ? null : Number(run.jev_cost_usd);
  const { images, facts } = variationFacts({
    name: creator.name,
    ads,
    briefs: (briefRows ?? []).map(toLabBrief),
    cost,
    costUnknown: (run.unknown_cost_requests ?? 0) > 0,
  });

  // The replay's own copy of the analysed ads, in the order they were analysed: only what it shows.
  const replayAds: ReplayAd[] = ads
    .filter((ad) => ad.status === "complete")
    .map((ad) => ({
      id: ad.id,
      brand: ad.brand,
      text: ad.text.slice(0, WORDS),
      transcript: ad.transcript?.slice(0, WORDS),
      ocr: ad.ocr?.slice(0, WORDS),
      labels: ad.labels,
      frames: ad.frames,
      imageUrl: ad.imageUrl,
      kind: ad.kind,
      family: ad.family,
      startDate: ad.startDate,
      endDate: ad.endDate,
      collectedAt: ad.collectedAt,
      active: ad.active,
      url: ad.url,
      status: ad.status,
    }));

  const duration = VARIATION_LENGTHS.find((d) => String(d) === params.duration) ?? 20;
  const speed = VARIATION_SPEEDS.find((s) => String(s) === params.speed) ?? 1;
  const seconds = REPLAY_SECONDS.find((s) => String(s) === params.seconds) ?? 40;

  return (
    <Variations
      key={run.id}
      runs={runs}
      run={{ id: run.id, name }}
      images={images}
      facts={facts}
      ads={replayAds}
      tense={tenseOf(ads)}
      cost={facts.cost}
      avatar={creator.pageId ? (pagePictures({ id: creator.pageId, imageUrl: null })[0] ?? null) : null}
      initial={{
        setup: isSetup(params.variant) ? params.variant : "reference",
        portrait: params.format === "portrait",
        duration,
        speed,
        style: params.scan === "timelapse" ? "timelapse" : "close",
        seconds,
        clean: params.clean === "1",
      }}
    />
  );
}
