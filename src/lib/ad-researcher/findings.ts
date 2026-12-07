/**
 * Ad Researcher · the patterns worth testing, the examples behind them, and a
 * copy breakdown that only ever re-reads saved words.
 *
 * All figures come from the batch on screen. The 60+ day share describes how
 * long ads ran: up to the day they were collected for the ones still running,
 * to their last day for the ones that had stopped. It is not profitability or
 * a prediction.
 */
import { ageDays, ranDays, summarize, tenseOf, title, type LabAd, type PatternRow, type Tense } from "./core";

type Example = Pick<LabAd, "id" | "family" | "status" | "labels" | "active" | "startDate" | "endDate" | "collectedAt">;

const valueOf = (ad: Pick<LabAd, "labels">, dimension: string) =>
  (ad.labels as Record<string, { value?: string } | undefined> | null)?.[dimension]?.value;

export function patternExamples<T extends Example>(
  ads: T[],
  dimension: string,
  key: string | null,
  { olderOnly = false, sort = "distinct" }: { olderOnly?: boolean; sort?: "distinct" | "oldest" | "newest" } = {},
): T[] {
  const rows = ads.filter(
    (a) =>
      a.status === "complete" &&
      (!key || valueOf(a, dimension) === key) &&
      (!olderOnly || (ranDays(a) ?? -1) >= 60),
  );
  rows.sort((a, b) => {
    const aa = ageDays(a),
      bb = ageDays(b);
    if (aa === null || bb === null) return aa === bb ? a.id.localeCompare(b.id) : aa === null ? 1 : -1;
    return (sort === "newest" ? aa - bb : bb - aa) || a.id.localeCompare(b.id);
  });
  if (sort !== "distinct") return rows;
  const seen = new Set<string>(),
    first: T[] = [],
    repeats: T[] = [];
  for (const ad of rows) {
    const family = ad.family || ad.id;
    if (seen.has(family)) repeats.push(ad);
    else {
      seen.add(family);
      first.push(ad);
    }
  }
  return [...first, ...repeats];
}

export type CopySection = { role: string; text: string };

// These sections preserve saved words. They are reading aids based on text
// boundaries, not new model annotations or an inferred video transcript.
export function copyBreakdown(ad: { text?: string | null; transcript?: string | null }) {
  const speech = Boolean(ad.transcript?.trim());
  const text = String(speech ? ad.transcript : ad.text || "").trim();
  if (!text) return { source: "No saved text", text: "", sections: [] as CopySection[] };
  const boundary = /[!?](?=\s|$)|\.(?=\s+[A-Z]|$)|\n\s*\n/.exec(text);
  const hookEnd = boundary ? boundary.index + boundary[0].length : text.length;
  const ctaPattern =
    /(^|\n\s*\n|[.!?]\s+)[\p{P}\p{S}\s]*(?:click|tap|download|book|register|sign\s?up|join|grab|get started|claim|apply|learn more|watch|visit|shop|buy|message|comment)\b/giu;
  let ctaStart = text.length;
  for (const match of text.matchAll(ctaPattern)) {
    const start = match.index! + match[1].length;
    if (start >= hookEnd) {
      ctaStart = start;
      break;
    }
  }
  const sections = [
    { role: "Opening", text: text.slice(0, hookEnd).trim() },
    { role: "Body", text: text.slice(hookEnd, ctaStart).trim() },
    { role: "Close / call to action", text: text.slice(ctaStart).trim() },
  ].filter((section) => section.text);
  return { source: speech ? "Speech transcript" : "Saved ad copy", text, sections };
}

const tests: Record<string, string> = {
  talking_head:
    "Open with one specific business problem, teach one actionable step and end with a relevant next step.",
  free_resource:
    "Offer one useful framework or guide for a clearly named problem. State what people receive and how to get it.",
  workshop: "Name who the event is for, the skill they will practice and the actual registration step.",
  course: "Explain the skill and audience clearly. Use supported course details and a clear next step.",
  creator_demo:
    "Show the product solving one frustrating step in the first shot. Explain it after the demonstration.",
  comparison: "Put two routines side by side. Compare one useful difference, then make the choice easy.",
  testimonial:
    "Start with a specific customer situation. Use a real, supported quote and show the routine behind it.",
  founder: "Explain the problem that made you build the product. Show one choice you made differently.",
  graphic: "Make one benefit readable at a glance. Keep the product and next step in the same frame.",
  product: "Show the product in context. Answer one objection instead of listing every feature.",
  frustration: "Open on a problem your customer already recognizes, then show the step that changes it.",
  curiosity: "Ask a specific unanswered question, then show the answer in the creative.",
  contradiction: "Challenge one familiar assumption and demonstrate the alternative.",
  result: "Name a specific outcome you can support and show what the product actually does.",
  direct: "Introduce the product and the use case clearly, then show it in action.",
  offer: "State the actual deal early and keep the conditions readable.",
  bundle: "Explain why the items belong together. Test the routine as the offer, not just the discount.",
  discount: "Test the deal against a version led by the customer problem, using the same product and audience.",
  none: "Test a product demonstration without a promotional lead. Keep a clear next step.",
  trial:
    "Lead with a low-commitment way to try the product. State the actual sample price and conditions clearly.",
  subscription:
    "Explain what arrives, how often and how to cancel. Test convenience against a price-led version.",
  guarantee:
    "Show the exact guarantee and its conditions. Test whether addressing the objection helps your own campaign.",
};

export type Finding = PatternRow & {
  dimension: "format" | "hook" | "offer";
  baseline: number | null;
  minimumGroupSize: number;
  facets: { dimension: string; key: string; n: number; total: number }[];
  comparison: PatternRow | null;
  exampleIds: string[];
  lift: number | null;
  heading: string;
  observation: string;
  nextTest: string;
};

/**
 * All figures are derived from the ads handed in: the batch on screen. `tense`
 * is how the batch is spoken of (tenseOf): "ran" once it holds stopped ads,
 * which count by how long they ran.
 */
export function researchFindings<T extends Example & Pick<LabAd, "brand">>(ads: T[], tense: Tense = tenseOf(ads)): Finding[] {
  const dated = ads.filter((a) => a.status === "complete" && ranDays(a) !== null);
  const baseline = dated.length ? dated.filter((a) => ranDays(a)! >= 60).length / dated.length : null;
  const minimumGroupSize = Math.max(5, Math.ceil(dated.length * 0.02));
  return (["format", "hook", "offer"] as const)
    .map((dimension): Finding | null => {
      const ranked = summarize(ads, dimension);
      const row = ranked.find((r) => r.dated >= minimumGroupSize && r.key !== "unknown");
      if (!row) return null;
      const examples = patternExamples(ads, dimension, row.key);
      const older = examples.filter((a) => (ranDays(a) ?? -1) >= 60);
      const facets = (dimension === "format" ? ["hook", "offer"] : ["format", "proof"])
        .map((key) => {
          const counts = new Map<string, number>();
          for (const ad of older) {
            const value = valueOf(ad, key);
            if (value && value !== "unknown") counts.set(value, (counts.get(value) || 0) + 1);
          }
          const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
          return top ? { dimension: key, key: top[0], n: top[1], total: older.length } : null;
        })
        .filter((f): f is NonNullable<typeof f> => Boolean(f));
      const comparison =
        ranked
          .filter((r) => r.key !== row.key && r.key !== "unknown" && r.dated >= minimumGroupSize)
          .sort((a, b) => b.n - a.n)[0] || null;
      return {
        ...row,
        dimension,
        baseline,
        minimumGroupSize,
        facets,
        comparison,
        exampleIds: examples.slice(0, 4).map((a) => a.id),
        lift: baseline ? row.share! / baseline : null,
        heading:
          tense === "ran"
            ? row.key === "none"
              ? `Ads with no ${dimension} ran the longest`
              : `${title(row.key)} is the ${dimension} that ran the longest`
            : row.key === "none"
              ? `Ads with no ${dimension} stay live the longest`
              : `${title(row.key)} is the ${dimension} that stays live the longest`,
        observation:
          tense === "ran"
            ? `${row.old.toLocaleString()} of its ${row.dated.toLocaleString()} dated ads ran 60 days or more${row.live ? ` (${row.live.toLocaleString()} of the ${row.dated.toLocaleString()} are still running)` : ""}. The typical one ran ${Math.round(row.medianAge ?? 0)} days.`
            : `${row.old.toLocaleString()} of its ${row.dated.toLocaleString()} running ads started 60 or more days ago. The typical one has run ${Math.round(row.medianAge ?? 0)} days.`,
        nextTest:
          tests[row.key] ||
          `Test an original ${title(row.key).toLowerCase()} approach using your product facts and compare it with your current creative.`,
      };
    })
    .filter((f): f is Finding => Boolean(f));
}
