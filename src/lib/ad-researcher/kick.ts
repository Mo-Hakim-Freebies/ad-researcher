import "server-only";

/**
 * Ad Researcher · handing a run on to its next step (see ./worker.ts).
 *
 * The worker does a job (a collection, an analysis, the briefs) as a chain of short steps. Here the chain runs in
 * the app's own process, in the background: a step, then the next, for as long as the run has more to do. Nothing
 * waits for it: the page follows the run's progress by asking for it (runFeed in the actions).
 *
 * A chain that stops (the app was closed mid-job, or a step failed) is started again from where the run's last
 * saved ad left it: by the schedule below, every minute while the app is open, and by the batch's own page.
 *
 * Kept apart from the worker so the pages and actions that start a step don't load the worker's media tools
 * (sharp, the bundled FFmpeg) until a step actually runs.
 */
/** How long a step may be asked to wait before the next one, at most. */
const LONGEST_WAIT_MS = 8000;

/**
 * Steps of a run, one after another, for as long as a whole one still fits in the request they run in: `roomMs` is
 * how far into the request a step may still be started. Locally the room is unlimited:
 * the chain goes on until the run is done.
 *
 * Says whether the run has more to do once the room is used up, and how many steps were done.
 */
export async function advanceWhile(
  step: () => Promise<{ more: boolean; waitMs?: number }>,
  { roomMs, now = Date.now, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { roomMs: number; now?: () => number; sleep?: (ms: number) => Promise<void> },
): Promise<{ more: boolean; steps: number }> {
  const began = now();
  for (let steps = 1; ; steps++) {
    const out = await step();
    if (!out.more) return { more: false, steps };
    if (out.waitMs) await sleep(Math.min(out.waitMs, LONGEST_WAIT_MS));
    if (now() - began > roomMs) return { more: true, steps };
  }
}

/** A step still holds the run: its lease hasn't run out. */
export const stillStepping = (run: { lease_until: string | null }, now = Date.now()) =>
  Boolean(run.lease_until && Date.parse(run.lease_until) > now);

/**
 * Has the run's chain of steps stopped? A live chain touches the run at least
 * every few seconds (a step waits at most 8 s before handing on), so only a
 * run that has gone quiet with no step holding it is started again. Kicking
 * in the short gap between two live steps would start a second chain.
 */
export const QUIET_MS = 20_000;
export const stalled = (run: { lease_until: string | null; updated_at: string }, now = Date.now()) =>
  !stillStepping(run, now) && now - Date.parse(run.updated_at) > QUIET_MS;

type Step = (runId: string) => Promise<{ more: boolean; waitMs?: number }>;

/** One step of a run, against the local store. */
const workerStep: Step = async (runId) => {
  const [{ advanceRun }, { localDb }] = await Promise.all([import("./worker"), import("@/lib/local-db")]);
  return advanceRun(runId, { db: localDb() });
};

const shared = globalThis as typeof globalThis & { __adResearcherChains?: Set<string>; __adResearcherSchedule?: ReturnType<typeof setInterval> };
/** The runs whose chain is going in this process. */
const chains = (shared.__adResearcherChains ??= new Set<string>());

/** Whether a run's chain is going here right now. */
export const chainRunning = (runId: string) => chains.has(runId);

/**
 * Start a run's chain of steps in the background, unless it's already going. Answers at once.
 *
 * Steps run one after another until the run has nothing more to do. A step that finds another holding the run (its
 * lease) ends the chain; a step that fails ends it too, with the reason in the terminal, and the schedule starts it
 * again once the run has gone quiet.
 */
export async function kickWorker(
  runId: string,
  { step = workerStep, sleep }: { step?: Step; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (chains.has(runId)) return { ok: true };
  chains.add(runId);
  void (async () => {
    try {
      await advanceWhile(() => step(runId), { roomMs: Infinity, ...(sleep ? { sleep } : {}) });
    } catch (e) {
      // The schedule, or the run's page, sees the run stall and starts it again; the reason goes to the terminal.
      console.error("ad-researcher worker step failed:", e instanceof Error ? e.message : e);
    } finally {
      chains.delete(runId);
    }
  })();
  return { ok: true };
}

/** More jobs than this at once has never happened; the rest are seen the minute after. */
const AT_MOST = 25;

/**
 * Look for batches with a job whose chain has stopped, and start them again. It only restarts: the steps do the work,
 * and a batch a step is still holding is left alone. Says how many it started.
 */
export async function resumeStalled(): Promise<number> {
  const { localDb } = await import("@/lib/local-db");
  const { data: working, error } = await localDb()
    .from("ad_researcher_runs")
    .select("id, lease_until, updated_at")
    .not("job", "is", null)
    .order("updated_at", { ascending: true })
    .limit(AT_MOST);
  if (error) {
    console.error("ad-researcher: couldn't read the working batches:", error.message);
    return 0;
  }
  const stopped = ((working ?? []) as { id: string; lease_until: string | null; updated_at: string }[]).filter(
    (run) => !chains.has(run.id) && stalled(run),
  );
  for (const run of stopped) await kickWorker(run.id);
  if (stopped.length) console.log(`ad-researcher: started ${stopped.length} stopped job${stopped.length === 1 ? "" : "s"} again.`);
  return stopped.length;
}

/** The schedule: every minute while the app runs (and once soon after it starts), resumeStalled. Started once. */
export function startSchedule(everyMs = 60_000) {
  if (shared.__adResearcherSchedule) return;
  const tick = () => void resumeStalled().catch((e) => console.error("ad-researcher schedule:", e instanceof Error ? e.message : e));
  shared.__adResearcherSchedule = setInterval(tick, everyMs);
  shared.__adResearcherSchedule.unref?.();
  setTimeout(tick, 5_000).unref?.();
}
