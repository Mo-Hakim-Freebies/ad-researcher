/**
 * Runs once when the app starts: begins Ad Researcher's schedule, which every minute starts again any job whose
 * chain of steps has stopped (a collection or an analysis that was going when the app was last closed, say).
 * See src/lib/ad-researcher/kick.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { startSchedule } = await import("@/lib/ad-researcher/kick");
  startSchedule();
}
