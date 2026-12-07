import { NextResponse, type NextRequest } from "next/server";
import { addKey, labConfig, labKeys } from "@/lib/ad-researcher/env";
import { pageMatches, type PageMatch } from "@/lib/ad-researcher/pages";
import { PAGE_SEARCH_ACTOR, ProviderError, searchPages } from "@/lib/ad-researcher/providers";

/**
 * The pages Meta's Ad Library suggests for a typed name: one small paid lookup
 * on Apify (under a cent).
 *
 * A route rather than a server action because a lookup takes a few seconds and
 * the browser sends server actions one at a time: as an action it would hold up
 * Collect, and a running batch's progress, until it answered. It's a POST so
 * that nothing which merely follows a link can spend money. It changes nothing
 * here, so it writes no event.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export type PageSearchReply = { ok: true; pages: PageMatch[] } | { ok: false; error: string };

const reply = (body: PageSearchReply, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { q?: unknown } | null;
  const q = (typeof body?.q === "string" ? body.q : "").trim().replace(/\s+/g, " ");
  if (q.length < 2 || q.length > 80) return reply({ ok: false, error: "Type 2 to 80 characters of a brand or page name." }, 400);

  const cfg = labConfig();
  if (!cfg.apify) return reply({ ok: false, error: "Apify key missing. " + addKey("APIFY_TOKEN") });
  try {
    const rows = await searchPages(q, labKeys().apify, { actor: cfg.pageSearchActor ?? PAGE_SEARCH_ACTOR });
    return reply({ ok: true, pages: pageMatches(rows) });
  } catch (e) {
    // searchPages words its own failures, and never includes the token; anything else stays unsaid.
    return reply({
      ok: false,
      error: e instanceof ProviderError ? e.message : "The page search failed. Try again, or paste the page's Facebook link instead.",
    });
  }
}
