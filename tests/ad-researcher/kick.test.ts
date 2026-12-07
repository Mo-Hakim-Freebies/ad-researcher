// Ad Researcher · handing a run on to its next step. Locally the steps run in the app's own process, one after
// another, in the background: no request, no secret. The steps here are stand-ins; the clock is the test's.
import { describe, expect, it } from "vitest";
import { advanceWhile, chainRunning, kickWorker } from "@/lib/ad-researcher/kick";

const RUN = "6f1c1f0e-3a55-4c8e-9d0e-6b8f2c1d9a10";

/** Wait until something is true, a few milliseconds at a time. */
async function until(test: () => boolean, ms = 2000) {
  const began = Date.now();
  while (!test()) {
    if (Date.now() - began > ms) throw new Error("waited too long");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("kickWorker: a run's chain of steps, in this process", () => {
  it("answers at once, then does step after step in the background until the run has nothing more to do", async () => {
    const asked: string[] = [];
    let left = 4;
    const out = await kickWorker(RUN, {
      step: async (runId) => {
        asked.push(runId);
        left--;
        return { more: left > 0, waitMs: 3000 };
      },
      sleep: async () => {},
    });
    expect(out).toEqual({ ok: true });
    expect(chainRunning(RUN)).toBe(true);
    await until(() => !chainRunning(RUN));
    expect(asked).toEqual([RUN, RUN, RUN, RUN]);
  });

  it("never starts a second chain for a run whose chain is going", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let steps = 0;
    const step = async () => {
      steps++;
      await gate;
      return { more: false };
    };
    await kickWorker(RUN, { step });
    await kickWorker(RUN, { step });
    await kickWorker(RUN, { step });
    await until(() => steps === 1);
    release();
    await until(() => !chainRunning(RUN));
    expect(steps).toBe(1);
  });

  it("a step that fails ends the chain, and the run can be started again afterwards", async () => {
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    try {
      await kickWorker(RUN, {
        step: async () => {
          throw new Error("Couldn't claim the run: disk full");
        },
      });
      await until(() => !chainRunning(RUN));
      expect(String(errors[0])).toContain("Couldn't claim the run: disk full");
      let again = 0;
      await kickWorker(RUN, { step: async () => (again++, { more: false }) });
      await until(() => !chainRunning(RUN));
      expect(again).toBe(1);
    } finally {
      console.error = original;
    }
  });
});

describe("advanceWhile: the steps one request does", () => {
  // A clock the test moves: each step takes as long as it's told to.
  function world(steps: { more: boolean; waitMs?: number; takes: number }[]) {
    let t = 1_000_000,
      i = 0;
    const waits: number[] = [];
    return {
      waits,
      done: () => i,
      now: () => t,
      sleep: async (ms: number) => {
        waits.push(ms);
        t += ms;
      },
      step: async () => {
        const s = steps[Math.min(i, steps.length - 1)];
        i++;
        t += s.takes;
        return { more: s.more, waitMs: s.waitMs };
      },
    };
  }

  it("goes on, step after step, while a whole one still fits, and says there's more when the room is used up", async () => {
    const w = world([{ more: true, takes: 40_000 }]);
    // Five minutes of function, a step of up to 65 seconds: steps may start until 235 seconds in.
    const out = await advanceWhile(w.step, { roomMs: 235_000, now: w.now, sleep: w.sleep });
    expect(out).toEqual({ more: true, steps: 6 });
    expect(w.done()).toBe(6);
  });

  it("stops at once when the run has nothing more to do", async () => {
    const w = world([
      { more: true, takes: 3000 },
      { more: true, takes: 3000 },
      { more: false, takes: 500 },
    ]);
    expect(await advanceWhile(w.step, { roomMs: 235_000, now: w.now, sleep: w.sleep })).toEqual({ more: false, steps: 3 });
  });

  it("with no room for a second step, does one and hands on: a function of sixty seconds, as before", async () => {
    const w = world([{ more: true, takes: 2000 }]);
    expect(await advanceWhile(w.step, { roomMs: -5000, now: w.now, sleep: w.sleep })).toEqual({ more: true, steps: 1 });
  });

  it("waits as a step asks before the next, eight seconds at most, and the wait counts against the room", async () => {
    const w = world([{ more: true, waitMs: 5000, takes: 1000 }]);
    const out = await advanceWhile(w.step, { roomMs: 20_000, now: w.now, sleep: w.sleep });
    // 6 s a turn: over 20 s after the fourth.
    expect(out).toEqual({ more: true, steps: 4 });
    expect(w.waits).toEqual([5000, 5000, 5000, 5000]);
    const long = world([{ more: true, waitMs: 60_000, takes: 1000 }]);
    await advanceWhile(long.step, { roomMs: 5_000, now: long.now, sleep: long.sleep });
    expect(long.waits).toEqual([8000]);
  });

  it("a step that fails is the caller's to hear of: nothing is swallowed here", async () => {
    await expect(
      advanceWhile(
        async () => {
          throw new Error("Couldn't claim the run: connection refused");
        },
        { roomMs: 235_000 },
      ),
    ).rejects.toThrow("Couldn't claim the run");
  });
});
