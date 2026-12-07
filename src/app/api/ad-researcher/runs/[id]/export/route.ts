import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/local-db";
import { labelsOf, loadRunAds, toLabBrief } from "@/lib/ad-researcher/store";

/**
 * A run as JSON (schemaVersion 1). It leaves out file paths and signed media
 * links, and keeps ad copy, labels, briefs, source links and brand facts.
 */
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const db = await createClient();
  const { data: run } = await db.from("ad_researcher_runs").select("*").eq("id", id.data).maybeSingle();
  if (!run) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [ads, { data: briefs }] = await Promise.all([
    loadRunAds(db, run.id),
    db.from("ad_researcher_briefs").select("*").eq("run_id", run.id).order("position"),
  ]);
  const body = {
    schemaVersion: 1,
    source: "real-import-or-collection",
    exportedAt: new Date().toISOString(),
    run: { id: run.id, name: run.name, source: run.source, status: run.status, createdAt: run.created_at },
    jevEstimatedCost: Number(run.jev_cost_usd),
    apifyCost: run.apify_cost_usd === null ? null : Number(run.apify_cost_usd),
    unknownCostRequests: run.unknown_cost_requests,
    brand: run.brand,
    // Briefs name their source ad by its own id.
    briefs: (briefs ?? []).map(toLabBrief).map((b) => ({
      title: b.title,
      hook: b.hook,
      beats: b.beats,
      source: b.source,
      review: b.review,
      sourceIds: b.sourceIds.map((id) => ads.find((a) => a.id === id)?.ad_key ?? id),
    })),
    ads: ads.map((a) => ({
      id: a.ad_key,
      brand: a.brand,
      text: a.copy,
      headline: a.headline,
      transcript: a.transcript,
      ocr: a.ocr,
      visualNotes: a.visual_notes,
      startDate: a.start_date,
      endDate: a.end_date,
      collectedAt: a.collected_at,
      active: a.active,
      url: a.url,
      kind: a.kind,
      family: a.family,
      source: a.source,
      status: a.status,
      labels: a.status === "complete" ? labelsOf(a.ad_researcher_labels) : null,
      analysisProvider: a.analysis_provider,
      analysisVersion: a.analysis_version,
      visualSamples: a.visual_samples,
      sampledTimes: a.sampled_times,
      model: a.model,
      analysisCost: a.analysis_cost_usd === null ? null : Number(a.analysis_cost_usd),
      costBasis: a.cost_basis,
      error: a.error,
    })),
  };
  const day = new Date().toISOString().slice(0, 10);
  const slug = run.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "run";
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="ad-researcher-${slug}-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
