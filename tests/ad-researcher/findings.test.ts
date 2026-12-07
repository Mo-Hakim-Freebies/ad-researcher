// Ad Researcher · the patterns worth testing, the examples behind them and the copy breakdown.
import { describe, expect, it } from "vitest";
import { copyBreakdown, patternExamples, researchFindings } from "@/lib/ad-researcher/findings";
import type { LabAd } from "@/lib/ad-researcher/core";

const ad = (id: string, format: string, days: number, family = id): LabAd => ({
  id,
  family,
  brand: "Brand",
  status: "complete",
  active: true,
  text: "",
  kind: "image",
  url: null,
  source: "import",
  collectedAt: "2026-10-01T00:00:00Z",
  startDate: new Date(Date.parse("2026-10-01T00:00:00Z") - days * 864e5).toISOString(),
  labels: {
    format: { value: format, confidence: 1 },
    hook: { value: "frustration", confidence: 1 },
    offer: { value: "workshop", confidence: 1 },
    proof: { value: "numbers", confidence: 1 },
  },
});
const archive = [
  ...Array.from({ length: 30 }, (_, i) => ad(`head-${i}`, "talking_head", i < 12 ? 70 : 10)),
  ...Array.from({ length: 80 }, (_, i) => ad(`graphic-${i}`, "graphic", i < 4 ? 65 : 5)),
  ad("outlier", "product", 100),
];

describe("findings", () => {
  it("format insight excludes tiny outliers and links observed examples and facets", () => {
    const finding = researchFindings(archive).find((f) => f.dimension === "format")!;
    expect(finding.key).toBe("talking_head");
    expect(finding.n).toBe(30);
    expect(finding.old).toBe(12);
    expect(finding.share).toBe(0.4);
    expect(finding.comparison!.key).toBe("graphic");
    expect(finding.comparison!.share).toBe(0.05);
    expect(finding.facets[0]).toEqual({ dimension: "hook", key: "frustration", n: 12, total: 12 });
    expect(finding.exampleIds.every((id) => archive.find((a) => a.id === id)!.labels!.format!.value === "talking_head")).toBe(true);
  });

  it("every scoped ad remains browsable and duplicate families are ordered after distinct examples", () => {
    const rows = [ad("a", "talking_head", 80, "same"), ad("b", "talking_head", 79, "same"), ad("c", "talking_head", 70), ad("d", "graphic", 90)];
    expect(patternExamples(rows, "format", "talking_head").map((a) => a.id)).toEqual(["a", "c", "b"]);
    expect(patternExamples(rows, "format", "talking_head", { olderOnly: true })).toHaveLength(3);
    expect(patternExamples(rows, "format", "talking_head", { sort: "newest" }).map((a) => a.id)).toEqual(["c", "b", "a"]);
    expect(patternExamples(archive, "format", "talking_head", { olderOnly: true })).toHaveLength(12);
  });

  it("unknown dates and inactive ads do not enter the 60-day example filter", () => {
    const rows = [ad("old", "talking_head", 70), { ...ad("unknown", "talking_head", 80), startDate: null }, { ...ad("inactive", "talking_head", 90), active: false }];
    expect(patternExamples(rows, "format", "talking_head", { olderOnly: true }).map((a) => a.id)).toEqual(["old"]);
    expect(patternExamples(rows, "format", "talking_head").at(-1)!.id).toBe("unknown");
  });

  it("copy sections retain all saved words and never claim ad copy is a transcript", () => {
    const text = "Business owners, can I get your email?\n\nThese are the systems we use.\n\n🔗 Download the guide today.\n\nP.S. It is free.";
    const result = copyBreakdown({ text, transcript: "" });
    expect(result.source).toBe("Saved ad copy");
    expect(result.sections).toHaveLength(3);
    expect(result.sections[0].text).toBe("Business owners, can I get your email?");
    expect(result.sections[2].text).toMatch(/Download the guide/);
    const squash = (s: string) => s.replace(/\s+/g, " ").trim();
    expect(squash(result.sections.map((s) => s.text).join(" "))).toBe(squash(text));
  });

  it("text with no clear CTA is not given an invented one", () => {
    const result = copyBreakdown({ text: "This is a useful idea. Here is the supporting explanation." });
    expect(result.sections.some((s) => s.role.includes("call to action"))).toBe(false);
    expect(copyBreakdown({}).sections).toHaveLength(0);
    expect(copyBreakdown({ text: "Ad copy", transcript: "Actually spoken words." }).source).toBe("Speech transcript");
  });
});
