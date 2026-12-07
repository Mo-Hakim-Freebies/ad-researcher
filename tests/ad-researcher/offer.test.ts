// Ad Researcher · the batch card's run button (Analyse / Try again): offered on every batch at rest with ads not
// yet analysed, Partial ones included, and taken away only while a job runs or when there's nothing left.
//
// What went wrong on 28 Nov 2026: the button was hidden whenever every ad left had an expired Meta link. A
// 2,500-ad batch was left Partial, 2,443 of 2,500 analysed, with no way to run it again.
import { describe, expect, it } from "vitest";
import { runOffer } from "@/lib/ad-researcher/offer";

describe("the run button on a batch's card", () => {
  it("a collected batch waiting to be analysed: Analyse, for the ads it holds", () => {
    expect(runOffer({ busy: false, waiting: 112, failed: 0 })).toEqual({ label: "Analyse", text: "112 ads are ready to analyse.", note: null, ready: 112 });
    expect(runOffer({ busy: false, waiting: 1, failed: 0 })).toEqual({ label: "Analyse", text: "1 ad is ready to analyse.", note: null, ready: 1 });
  });

  it("a batch stopped part-way (Partial, ads still waiting): Analyse carries it on", () => {
    expect(runOffer({ busy: false, waiting: 879, failed: 7 })).toEqual({ label: "Analyse", text: "879 ads are ready to analyse.", note: null, ready: 879 });
  });

  it("a Partial batch whose ads failed for another reason: Try again", () => {
    expect(runOffer({ busy: false, waiting: 0, failed: 7 })).toEqual({ label: "Try again", text: "7 ads couldn't be analysed.", note: null, ready: 0 });
    expect(runOffer({ busy: false, waiting: 0, failed: 1 })?.text).toBe("1 ad couldn't be analysed.");
  });

  it("Harbor Fitness's batch as it stands: Partial, every ad left with an expired link, and the button is there", () => {
    const offer = runOffer({ busy: false, waiting: 0, failed: 57, gone: 57, goneWaiting: 0 });
    expect(offer).toEqual({
      label: "Try again",
      text: "57 ads are left to analyse.",
      note: "Meta's links to them have expired (see above), so they'll be set aside again.",
      ready: 0,
    });
    expect(runOffer({ busy: false, waiting: 0, failed: 1, gone: 1 })?.note).toBe("Meta's link to it has expired (see above), so it'll be set aside again.");
  });

  it("a collected batch left too long, all its links expired: Analyse is still there, and says what it will do", () => {
    expect(runOffer({ busy: false, waiting: 16, failed: 0, gone: 16, goneWaiting: 16 })).toEqual({
      label: "Analyse",
      text: "16 ads are left to analyse.",
      note: "Meta's links to them have expired (see above), so they'll be set aside again.",
      ready: 0,
    });
  });

  it("some links expired, some still good: the good ones are counted as ready, and the rest are said apart", () => {
    expect(runOffer({ busy: false, waiting: 16, failed: 0, gone: 4, goneWaiting: 4 })).toEqual({
      label: "Analyse",
      text: "12 ads are ready to analyse.",
      note: "The 4 with expired links (see above) are set aside again.",
      ready: 12,
    });
    expect(runOffer({ busy: false, waiting: 0, failed: 3, gone: 1, goneWaiting: 0 })).toEqual({
      label: "Try again",
      text: "2 ads couldn't be analysed.",
      note: "The 1 with expired links (see above) is set aside again.",
      ready: 0,
    });
    // Waiting and failed both: Analyse, as it always read, and a press runs them all.
    expect(runOffer({ busy: false, waiting: 3, failed: 2, gone: 2, goneWaiting: 0 })?.label).toBe("Analyse");
  });

  it("while a job runs, there's none (the card offers Stop); and none when every ad is analysed", () => {
    expect(runOffer({ busy: true, waiting: 879, failed: 1214 })).toBeNull();
    expect(runOffer({ busy: true, waiting: 0, failed: 57, gone: 57 })).toBeNull();
    expect(runOffer({ busy: false, waiting: 0, failed: 0 })).toBeNull();
  });

  it("is never taken away for expired links alone: any batch at rest with an ad left has it", () => {
    for (let waiting = 0; waiting <= 6; waiting++)
      for (let failed = 0; failed <= 6; failed++)
        for (let gone = 0; gone <= waiting + failed; gone++)
          for (let goneWaiting = Math.max(0, gone - failed); goneWaiting <= Math.min(gone, waiting); goneWaiting++) {
            const offer = runOffer({ busy: false, waiting, failed, gone, goneWaiting });
            expect(Boolean(offer)).toBe(waiting + failed > 0);
            if (offer) {
              expect(offer.label).toBe(waiting ? "Analyse" : "Try again");
              expect(Boolean(offer.note)).toBe(gone > 0);
              expect(offer.ready).toBe(waiting - goneWaiting);
            }
          }
  });
});
