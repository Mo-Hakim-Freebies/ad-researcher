/**
 * Ad Researcher · the words for how long ads have run.
 *
 * A batch of running ads is spoken of in the present: what's "running" 60 days
 * on, what "stays live". Once a batch holds stopped ads, they count by how
 * long they ran, and the present would be untrue of them: the same figures are
 * then worded in the past. Every panel takes its words from here, by the
 * batch's tense (tenseOf in core.ts), so they change together.
 */
import type { Tense } from "./core";
import { OLD_DAYS } from "./graph";

export type RunWords = {
  /** The summary tile: its label, and what it counts. */
  tile: readonly [label: string, hint: string];
  /** The graph's card. */
  graphTitle: string;
  /** Over the pattern shares, beside the graph. */
  share: string;
  /** The graph's key, for creatives past the line. */
  legendOld: string;
  /** Under the graph's days axis. */
  axis: string;
  /** In the graph's description for screen readers: "creatives by …". */
  by: string;
  /** Under the graph: the creatives it can't place. */
  unplotted: (creatives: number) => string;
  /** Under "Patterns worth testing". */
  findingsIntro: string;
  /** Beside a finding's percentage. */
  findingsStat: string;
  /** When there are no patterns to show yet. */
  noFindings: string;
  /** Which groups are ranked, given the smallest size that counts. */
  ranked: (minimum: number) => string;
  /** The tick box over a pattern's ads. */
  olderOnly: string;
  /** When that box leaves nothing. */
  noneOlder: string;
};

const WORDS: Record<Tense, RunWords> = {
  running: {
    tile: [`Running ${OLD_DAYS}+ days`, `Creatives still live ${OLD_DAYS} days or more after they started.`],
    graphTitle: "What stays live",
    share: `Share running ${OLD_DAYS}+ days`,
    legendOld: `Running ${OLD_DAYS}+ days`,
    axis: "Days running →",
    by: "days running",
    unplotted: (n) => ` ${n.toLocaleString("en-US")} without a live start date aren't plotted.`,
    findingsIntro: "The format, hook and offer that stay live the longest in these ads.",
    findingsStat: `still running after ${OLD_DAYS} days`,
    noFindings: "Patterns show up once at least five running ads with start dates share a format, hook or offer.",
    ranked: (minimum) => `Only groups with at least ${minimum} running, dated ads are ranked. `,
    olderOnly: `Only ads running ${OLD_DAYS}+ days`,
    noneOlder: `None of these have run ${OLD_DAYS} days yet. Untick the box to see them all.`,
  },
  ran: {
    tile: [`Ran ${OLD_DAYS}+ days`, `Creatives that ran ${OLD_DAYS} days or more: still live, or stopped after that long.`],
    graphTitle: "What ran the longest",
    share: `Share that ran ${OLD_DAYS}+ days`,
    legendOld: `Ran ${OLD_DAYS}+ days`,
    axis: "Days it ran →",
    by: "the days they ran",
    unplotted: (n) => ` ${n.toLocaleString("en-US")} without the dates to tell how long they ran aren't plotted.`,
    findingsIntro: "The format, hook and offer that ran the longest in these ads.",
    findingsStat: `ran ${OLD_DAYS} days or more`,
    noFindings: "Patterns show up once at least five ads with their dates share a format, hook or offer.",
    ranked: (minimum) => `Only groups with at least ${minimum} dated ads are ranked. `,
    olderOnly: `Only ads that ran ${OLD_DAYS}+ days`,
    noneOlder: `None of these ran ${OLD_DAYS} days. Untick the box to see them all.`,
  },
};

export const runWords = (tense: Tense): RunWords => WORDS[tense];
