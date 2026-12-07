/**
 * Ad Researcher · the batch card's run button: whether it's offered, what it
 * says, and what it says beside it.
 *
 * It's the one quick way to start or carry on an analysis, so it's offered on
 * every batch that's at rest with ads not yet analysed, whatever state the
 * batch is in: collected and waiting, stopped part-way, or Partial with ads
 * that failed. Only a job that's running takes it away (the card offers Stop
 * then).
 *
 * Until 30 Nov 2026 it was also taken away when every ad left had an expired
 * Meta link (links.ts). That left a Partial batch with no way to run it again.
 * A run still costs nothing for those ads: the worker sets them aside without
 * asking Meta for them. So the button stays, and the line beside it says what
 * will happen to them.
 *
 * Pure, so it can be checked without a browser.
 */

export type RunOffer = {
  /** What the button reads. */
  label: "Analyse" | "Try again";
  /** The line before it: how many ads a press is for. */
  text: string;
  /** What happens to the ads whose links have expired, when there are any. */
  note: string | null;
  /** How many of the waiting ads can be fetched as they stand: the ones the "analyse them by" line is about. */
  ready: number;
};

const n = (count: number) => count.toLocaleString("en-US");

/**
 * The run button for a batch, or null when it has nothing to offer: a job is
 * running, or every ad has been analysed.
 *
 * `gone` counts the ads (waiting or failed) whose Meta links have expired, and
 * `goneWaiting` the waiting ones among them (expiredAds in links.ts).
 */
export function runOffer({
  busy,
  waiting,
  failed,
  gone = 0,
  goneWaiting = 0,
}: {
  busy: boolean;
  waiting: number;
  failed: number;
  gone?: number;
  goneWaiting?: number;
}): RunOffer | null {
  if (busy) return null;
  const left = waiting + failed;
  if (left <= 0) return null;
  const ready = Math.max(0, waiting - goneWaiting);
  const failedOther = Math.max(0, failed - (gone - goneWaiting));
  const text = ready
    ? `${n(ready)} ${ready === 1 ? "ad is" : "ads are"} ready to analyse.`
    : failedOther
      ? `${n(failedOther)} ${failedOther === 1 ? "ad" : "ads"} couldn't be analysed.`
      : `${n(left)} ${left === 1 ? "ad is" : "ads are"} left to analyse.`;
  const expired = Math.min(gone, left);
  const note = !expired
    ? null
    : expired >= left
      ? `Meta's ${left === 1 ? "link to it has" : "links to them have"} expired (see above), so ${left === 1 ? "it'll" : "they'll"} be set aside again.`
      : `The ${n(expired)} with expired links (see above) ${expired === 1 ? "is" : "are"} set aside again.`;
  return { label: waiting ? "Analyse" : "Try again", text, note, ready };
}
