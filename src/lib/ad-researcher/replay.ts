/**
 * Ad Researcher · the replay clock. One clock drives the reader, the completed
 * thumbnails, the counters and the map, so they never disagree.
 *
 * Replay plays saved results back; it makes no provider calls and its timer
 * is not API speed.
 */

export const CLOSEUP_SECONDS = 1.6;

export type ReplayStyle = "close" | "timelapse";

export function replayDuration(total: number, style: ReplayStyle = "timelapse", seconds = 40) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return style === "close" ? total * CLOSEUP_SECONDS : Math.max(1, Number(seconds) || 40);
}

export function replayFrame(total: number, elapsed: number, style: ReplayStyle = "timelapse", seconds = 40) {
  const duration = replayDuration(total, style, seconds);
  if (!duration) return { duration: 0, completed: 0, active: null as number | null, phase: 1 };
  const position = Math.min(total, (Math.max(0, elapsed) / duration) * total);
  const completed = Math.min(total, Math.floor(position + 1e-9));
  return {
    duration,
    completed,
    active: completed < total ? completed : null,
    phase: completed < total ? Math.max(0, position - completed) : 1,
  };
}

export function revealedLabels(phase: number, total: number) {
  return Math.min(total, Math.max(0, Math.floor(((phase - 0.25) / 0.6) * total + 1e-9)));
}

export function visualFrame(phase: number, total: number) {
  return total ? Math.min(total - 1, Math.floor((Math.max(0, phase) / 0.28) * total)) : 0;
}
