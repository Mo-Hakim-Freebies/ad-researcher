import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { builtInKind, createClient } from "@/lib/local-db";
import { labConfig } from "@/lib/ad-researcher/env";
import {
  RUN_COLUMNS,
  countAds,
  loadRunAds,
  toLabAd,
  toLabBrief,
  type LabBrief,
  type LabRun,
  type RunCounts,
} from "@/lib/ad-researcher/store";
import type { LabAd } from "@/lib/ad-researcher/core";
import { PLAYED_COOKIE, playedFrom, playsIn } from "@/lib/ad-researcher/live";
import { LOOK_COOKIE, lookFrom } from "@/lib/ad-researcher/look";
import { batchDay, creatorOf, nothingRunning, pagePictures } from "@/lib/ad-researcher/pages";
import { AdResearcherView, type LabConnections } from "./ad-researcher-view";
import type { LabCreator } from "./creators";

/**
 * Ad Researcher — competitor ad research, on your own computer.
 *
 * A batch's page shows its saved ads, labels, findings and briefs, and each
 * batch is listed as the creator it belongs to. With no batch picked (or one
 * that isn't there) it opens the newest, at that batch's own address, so the
 * page a refresh comes back to is the one that was being read. Before there
 * are any, it says how to start. The page wears the remembered look: Light or
 * one of the dark ones, picked with the look picker here or in the studio.
 *
 * A batch is played in the first time it's opened in a visit (live-stage.tsx).
 * Which batches have been is in a cookie, so the page can be drawn ready for
 * it: what will be played is held back from the start.
 */
export const metadata = { title: "Ad Researcher" };

/**
 * The moment this request is answered at. Whether Meta's link to a creative has run out is asked against it, and it
 * goes to the browser with the page, so what the server drew and what the browser first draws agree.
 */
const answeredAt = () => Date.now();
// Actions here hand slow work to the background worker and only wait for it to answer.
export const maxDuration = 60;

export default async function AdResearcherPage({ searchParams }: { searchParams: Promise<{ run?: string; mode?: string; clean?: string }> }) {
  const params = await searchParams;
  const db = await createClient();
  const jar = await cookies();
  // The remembered look: the page is drawn in it from the start.
  const look = lookFrom(jar.get(LOOK_COOKIE)?.value);

  // The row of creators needs little of each batch: its name, its day, the page it was collected from, and how its
  // collection ended.
  const BATCH = "id, name, job, status, created_at, apify_input, apify_status, apify_run_id, error";
  const { data: newest } = await db.from("ad_researcher_runs").select(BATCH).order("created_at", { ascending: false }).limit(60);
  const batches = newest ?? [];

  let selected: { run: LabRun; ads: LabAd[]; briefs: LabBrief[]; counts: RunCounts } | null = null;
  const runId = z.uuid().safeParse(params.run);
  if (runId.success) {
    const { data: run } = await db.from("ad_researcher_runs").select(RUN_COLUMNS).eq("id", runId.data).maybeSingle();
    if (run) {
      const [rows, { data: briefs }] = await Promise.all([
        loadRunAds(db, run.id),
        db.from("ad_researcher_briefs").select("*").eq("run_id", run.id).order("position"),
      ]);
      // Counted from the ads just loaded, rather than by asking the database to go through them again.
      selected = { run, ads: rows.map(toLabAd), briefs: (briefs ?? []).map(toLabBrief), counts: countAds(rows) };
      // An older batch than the sixty in the row still gets its place in it.
      if (!batches.some((b) => b.id === run.id)) {
        const { data: older } = await db.from("ad_researcher_runs").select(BATCH).eq("id", run.id).maybeSingle();
        if (older) batches.push(older);
      }
    }
  }

  // Nothing picked, or a batch that's gone: the newest one, by name in the address. A collection that failed or came
  // back empty isn't where the page should keep opening, so the newest batch without that is preferred; the failed
  // one stays in the row, a click away. The built-in examples of real ads aren't landed on either: the app opens on the
  // demo brand, with the examples beside it in the row.
  const landing =
    batches.find((b) => b.status !== "collection_error" && builtInKind(b.id) !== "example") ??
    batches.find((b) => b.status !== "collection_error") ??
    batches[0];
  if (!selected && landing && landing.id !== params.run) {
    const to = new URLSearchParams({ run: landing.id });
    if (params.mode === "import" || params.mode === "collect") to.set("mode", params.mode);
    if (params.clean === "1") to.set("clean", "1");
    redirect(`/admin/ad-researcher?${to}`);
  }

  const listed = batches.map((batch) => ({ batch, creator: creatorOf(batch) }));
  const sharing = new Map<string, number>();
  for (const { creator } of listed) sharing.set(creator.name.toLowerCase(), (sharing.get(creator.name.toLowerCase()) ?? 0) + 1);
  const creators: LabCreator[] = listed.map(({ batch, creator }) => ({
    id: batch.id,
    name: creator.name,
    day: batchDay(batch.created_at),
    sameName: (sharing.get(creator.name.toLowerCase()) ?? 0) > 1,
    pictures: creator.pageId ? pagePictures({ id: creator.pageId, imageUrl: null }) : [],
    working: Boolean(batch.job),
    // Said in the row, since the page no longer opens on such a batch by itself.
    ended: batch.status !== "collection_error" ? undefined : nothingRunning(batch) ? "quiet" : "failed",
  }));

  const cfg = labConfig();
  const connections: LabConnections = {
    jev: cfg.jev,
    apify: cfg.apify,
    speech: cfg.speech.provider === "none" ? "off" : cfg.speech.configured ? cfg.speech.provider : "missing",
    speechKey: cfg.speech.keyName,
    writer: cfg.writer,
    writerKind: cfg.writerKind,
    providerSupported: cfg.provider === "jev",
  };

  return (
    <AdResearcherView
      key={selected?.run.id ?? "none"}
      creators={creators}
      selected={selected}
      connections={connections}
      look={look}
      initialPanel={params.mode === "import" || params.mode === "collect" ? params.mode : null}
      initialClean={params.clean === "1"}
      now={answeredAt()}
      demo={selected ? builtInKind(selected.run.id) === "demo" : false}
      example={selected ? builtInKind(selected.run.id) === "example" : false}
      armed={
        selected
          ? playsIn(selected.run, selected.counts.complete, { clean: params.clean === "1", played: playedFrom(jar.get(PLAYED_COOKIE)?.value) })
          : false
      }
    />
  );
}
