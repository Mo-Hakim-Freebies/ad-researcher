"use client";

/**
 * Ad Researcher · a batch as it stands right now. While a job runs, the page
 * asks every couple of seconds where the batch has got to and which of its
 * ads changed (`runFeed`), and puts the answer into the batch it's showing.
 * So the archive, the graph, the patterns and the counters follow the job as
 * it works, where they used to wait for it to end. When the job ends the page
 * is drawn again from the database, and what the feed brought is let go.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { LabAd } from "@/lib/ad-researcher/core";
import { mergeAds, newestChange } from "@/lib/ad-researcher/live";
import type { LabBrief, LabRun, RunCounts } from "@/lib/ad-researcher/store";
import { runFeed } from "./actions";

export type Batch = { run: LabRun; ads: LabAd[]; briefs: LabBrief[]; counts: RunCounts };

/** How often a batch at work is asked after, and how seldom at the least when the asking keeps failing. */
const EVERY_MS = 2000;
const SLOWEST_MS = 30_000;

export function useRunFeed(saved: Batch | null): { batch: Batch | null; worker: string | null } {
  const router = useRouter();
  // What the feed has brought since the page was drawn. It belongs to that drawing of the page, and no other.
  const [live, setLive] = useState<{ of: Batch; batch: Batch; worker: string | null } | null>(null);
  const current = saved && live?.of === saved ? live : null;
  const job = saved?.run.job ?? null;

  useEffect(() => {
    if (!saved || !job) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout> | undefined,
      held = saved,
      // From the newest change the page already has: nothing a job does after that is missed.
      cursor = newestChange(saved.ads, saved.run.created_at);
    let missed = 0;
    const ask = async () => {
      // A question that couldn't be put (the network, for a moment, or a page left open across a release) is put
      // again, less and less often, rather than the page giving up on the job.
      const out = await runFeed(saved.run.id, cursor).catch(() => null);
      if (stopped) return;
      missed = out?.ok ? 0 : missed + 1;
      if (out?.ok) {
        cursor = out.cursor;
        held = { run: out.run, counts: out.counts, ads: mergeAds(held.ads, out.ads), briefs: out.briefs.length >= held.briefs.length ? out.briefs : held.briefs };
        setLive({ of: saved, batch: held, worker: out.worker });
        if (!out.run.job) {
          router.refresh();
          return;
        }
      }
      timer = setTimeout(ask, Math.min(SLOWEST_MS, EVERY_MS * 2 ** Math.min(missed, 6)));
    };
    timer = setTimeout(ask, 1200);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [saved, job, router]);

  return { batch: current?.batch ?? saved, worker: current?.worker ?? null };
}
