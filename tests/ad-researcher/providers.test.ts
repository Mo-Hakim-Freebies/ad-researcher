// Ad Researcher · the provider calls against recorded responses: no network,
// no real keys.
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { categories, DIMENSIONS } from "@/lib/ad-researcher/schema";
import {
  apifyItems,
  classifyWithJev,
  download,
  jsonRequest,
  makeBrief,
  mediaURL,
  pollApify,
  ProviderError,
  reviewBrief,
  startApify,
  transcribe,
  type JevCache,
  type JevResult,
} from "@/lib/ad-researcher/providers";
import { addKey, labConfig, labKeys } from "@/lib/ad-researcher/env";

const SECRET = "sk-test-SECRET-do-not-leak-123";

type Call = { url: string; init: RequestInit };
function recorder(reply: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return reply(call, calls.length);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const answersFor = (questions: Record<string, { criteria: Record<string, string> }>) =>
  Object.fromEntries(
    Object.entries(questions).map(([key, q]) => [key, { type: "choice", choice: Object.keys(q.criteria)[0], confidence: 0.9 }]),
  );

function memoryCache(): JevCache & { size: () => number } {
  const map = new Map<string, JevResult>();
  return {
    get: async (k) => map.get(k) ?? null,
    set: async (k, v) => void map.set(k, v),
    size: () => map.size,
  };
}

const jpeg = (color: string, w = 320, h = 280) =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer();

describe("remote media", () => {
  it("collection validates source, remote media rejects private URLs and lookalikes", () => {
    for (const url of ["http://127.0.0.1/x", "https://cdninstagram.com.evil.com/x", "https://user:pass@cdninstagram.com/x", "https://cdninstagram.com:444/x", "not a url"])
      expect(() => mediaURL(url)).toThrow(/Meta or Apify CDN/);
    expect(mediaURL("https://scontent.cdninstagram.com/x")).toBe("https://scontent.cdninstagram.com/x");
    expect(mediaURL("https://api.apifyusercontent.com/v2/key-value-stores/x")).toBeTruthy();
  });

  it("follows redirects only onto allowed CDNs, and stops at the size limit", async () => {
    const hop = recorder((c) =>
      c.url.includes("first")
        ? new Response(null, { status: 302, headers: { location: "https://evil.example.com/x.jpg" } })
        : new Response("x"),
    );
    await expect(download("https://scontent.cdninstagram.com/first.jpg", 100, hop.fetchImpl)).rejects.toThrow(/Meta or Apify CDN/);
    const big = recorder(() => new Response(new Uint8Array(200)));
    await expect(download("https://scontent.cdninstagram.com/a.jpg", 100, big.fetchImpl)).rejects.toThrow(/size limit/);
    const ok = recorder(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } }));
    const got = await download("https://scontent.cdninstagram.com/a.jpg", 100, ok.fetchImpl);
    expect([...got.bytes]).toEqual([1, 2, 3]);
    expect(got.type).toBe("image/jpeg");
    expect(got.cut).toBe(false);
  });

  it("keeps the start of a file that's too big or too slow, when asked to (a video's opening is all that's sampled)", async () => {
    const URL_ = "https://video.cdninstagram.com/long.mp4";
    const numbered = (n: number) => Uint8Array.from({ length: n }, (_, i) => i % 251);
    /** A body that arrives in pieces, optionally breaking off after them the way a timed-out connection does. */
    const pieces = (parts: Uint8Array[], { fail = false, headers = {} }: { fail?: boolean; headers?: Record<string, string> } = {}) =>
      recorder(() => {
        let sent = 0;
        return new Response(
            new ReadableStream<Uint8Array>({
              // One piece each time more is asked for: an error raised any sooner would throw away what's waiting.
              pull(controller) {
                const part = parts[sent++];
                if (part) controller.enqueue(part);
                else if (fail) controller.error(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
                else controller.close();
              },
            }),
            { headers },
          );
      });

    // Too big: exactly the first `limit` bytes, and it says the file was cut.
    const big = await download(URL_, 100, pieces([numbered(60), numbered(60), numbered(60)]).fetchImpl, { keepStart: true });
    expect(big.cut).toBe(true);
    expect(big.bytes.length).toBe(100);
    expect([...big.bytes]).toEqual([...numbered(60), ...numbered(60).subarray(0, 40)]);
    // Without being asked, a file over the limit is still refused.
    await expect(download(URL_, 100, pieces([numbered(60), numbered(60)]).fetchImpl)).rejects.toThrow(/size limit/);

    // Small enough: all of it, not cut.
    const small = await download(URL_, 100, pieces([numbered(30), numbered(30)]).fetchImpl, { keepStart: true });
    expect(small.cut).toBe(false);
    expect(small.bytes.length).toBe(60);

    // Too slow: what had arrived when the time was up.
    const slow = await download(URL_, 1000, pieces([numbered(30), numbered(30)]).fetchImpl, { keepStart: true, withinMs: -1 });
    expect(slow.cut).toBe(true);
    expect(slow.bytes.length).toBe(30);
    // …unless that was the whole file after all.
    const justInTime = await download(URL_, 1000, pieces([numbered(30)], { headers: { "content-length": "30" } }).fetchImpl, { keepStart: true, withinMs: -1 });
    expect(justInTime.cut).toBe(false);

    // The connection breaking off part-way: the start is kept when a start is wanted, and it's a failure when not.
    const broken = await download(URL_, 1000, pieces([numbered(30), numbered(30)], { fail: true }).fetchImpl, { keepStart: true });
    expect(broken.cut).toBe(true);
    expect(broken.bytes.length).toBe(60);
    await expect(download(URL_, 1000, pieces([numbered(30)], { fail: true }).fetchImpl)).rejects.toThrow(/timeout/);
    // Nothing arrived at all: there's no start to keep.
    await expect(download(URL_, 1000, pieces([], { fail: true }).fetchImpl, { keepStart: true })).rejects.toThrow(/timeout/);
  });
});

describe("Apify", () => {
  it("an uncertain Apify launch is not retried", async () => {
    const r = recorder(() => {
      throw new Error("lost response");
    });
    await expect(startApify({ urls: [], count: 5 }, 1, SECRET, r.fetchImpl)).rejects.toThrow(/connection failed/);
    expect(r.calls).toHaveLength(1);
  });

  it("launches the Actor with the cap, polls the run and reads the dataset 250 at a time", async () => {
    const r = recorder((c) => {
      if (c.url.includes("/acts/")) return Response.json({ data: { id: "run12345", status: "READY" } });
      if (c.url.includes("/actor-runs/")) return Response.json({ data: { id: "run12345", status: "SUCCEEDED", defaultDatasetId: "ds1", usageTotalUsd: 0.42 } });
      return Response.json([{ ad_archive_id: "1" }]);
    });
    const run = await startApify({ urls: [{ url: "https://www.facebook.com/x" }], count: 10, scrapeAdDetails: false }, 2.5, SECRET, r.fetchImpl);
    expect(run.id).toBe("run12345");
    expect(r.calls[0].url).toBe("https://api.apify.com/v2/acts/curious_coder~facebook-ads-library-scraper/runs?maxTotalChargeUsd=2.5");
    expect(r.calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(r.calls[0].init.body))).toEqual({ urls: [{ url: "https://www.facebook.com/x" }], count: 10, scrapeAdDetails: false });
    expect((r.calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET}`);
    const polled = await pollApify("run12345", SECRET, r.fetchImpl);
    expect(polled).toMatchObject({ status: "SUCCEEDED", defaultDatasetId: "ds1", usageTotalUsd: 0.42 });
    await apifyItems("ds1", 250, 9999, SECRET, r.fetchImpl);
    expect(r.calls.at(-1)!.url).toBe("https://api.apify.com/v2/datasets/ds1/items?clean=true&offset=250&limit=250");
    expect(r.calls.every((c) => !c.url.includes(SECRET))).toBe(true);
  });

  it("without a token, nothing is sent", async () => {
    const r = recorder(() => Response.json({}));
    await expect(startApify({}, 1, null, r.fetchImpl)).rejects.toThrow(/APIFY_TOKEN/);
    await expect(pollApify("run12345", null, r.fetchImpl)).rejects.toThrow(/APIFY_TOKEN/);
    expect(r.calls).toHaveLength(0);
  });

  it("a refused key says so at every stage, names the fix, stops the run, and is asked once", async () => {
    const stages = [
      (f: typeof fetch) => startApify({ urls: [], count: 5 }, 1, SECRET, f),
      (f: typeof fetch) => pollApify("run12345", SECRET, f),
      (f: typeof fetch) => apifyItems("ds1", 0, 50, SECRET, f),
    ];
    for (const stage of stages) {
      const r = recorder(() => new Response(JSON.stringify({ error: { type: "user-or-token-not-found", message: "bad " + SECRET } }), { status: 401 }));
      const err = await stage(r.fetchImpl).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.message).toBe(
        "Apify refused APIFY_TOKEN (HTTP 401): the key is wrong, or Apify has reset it. Copy the current token from Apify Console → Settings → API & Integrations into your .env file, then restart (Ctrl+C, then npm start).",
      );
      expect(err.status).toBe(401);
      expect(err.stop).toBe(true);
      expect(r.calls).toHaveLength(1);
    }
    // A key that signs in but isn't allowed to do the thing: said for the thing it couldn't do.
    const allowed = ["run the collection Actor", "read this run", "read this run's results"];
    for (const [i, stage] of stages.entries()) {
      const r = recorder(() => new Response("{}", { status: 403 }));
      const err = await stage(r.fetchImpl).catch((e) => e);
      expect(err.message).toContain(`Apify refused APIFY_TOKEN (HTTP 403): the key isn't allowed to ${allowed[i]}.`);
      expect(err.stop).toBe(true);
    }
  });

  it("says what else Apify refused in words: no credit, a missing Actor or run, a rate limit", async () => {
    const answer = (status: number) => recorder(() => new Response("{}", { status })).fetchImpl;
    const launch = (status: number) => startApify({ urls: [], count: 5 }, 1, SECRET, answer(status)).catch((e) => e.message);
    expect(await launch(402)).toBe("Your Apify account has no credit left for this collection (HTTP 402). Top it up in Apify Console → Billing, then collect again.");
    expect(await launch(404)).toBe("Apify couldn't find the collection Actor curious_coder/facebook-ads-library-scraper (HTTP 404). It may have been renamed or withdrawn.");
    expect(await launch(429)).toBe("Apify is rate-limiting this key (HTTP 429). Wait a minute, then try again.");
    expect(await launch(500)).toBe("Apify answered HTTP 500. Check the run in Apify Console → Runs, and Apify's status page.");
    expect(await pollApify("gone", SECRET, answer(404)).catch((e) => e.message)).toMatch(/couldn't find that run \(HTTP 404\)/);
    expect(await apifyItems("gone", 0, 50, SECRET, answer(404)).catch((e) => e.message)).toMatch(/couldn't find the run's results \(HTTP 404\)/);
  });

  it("a lost connection is still a lost connection, so an uncertain launch is still treated as one", async () => {
    const r = recorder(() => {
      throw new Error("socket hang up");
    });
    await expect(pollApify("run12345", SECRET, r.fetchImpl)).rejects.toThrow(/connection failed/);
  }, 20000);

  it("passes on what the Actor said about a finished run", async () => {
    const r = recorder(() => Response.json({ data: { id: "run12345", status: "SUCCEEDED", defaultDatasetId: "ds1", statusMessage: "Scraped all urls" } }));
    expect((await pollApify("run12345", SECRET, r.fetchImpl)).statusMessage).toBe("Scraped all urls");
  });
});

describe("Jev", () => {
  it("a valid contract is cached; the repeat makes no provider call", async () => {
    const cache = memoryCache();
    const r = recorder((c) => {
      const req = JSON.parse(String(c.init.body));
      expect(req.state.copy).toBe("Test");
      return Response.json({ model: "test", usage: { input_tokens: 1000 }, answers: answersFor(req.questions) });
    });
    const first = await classifyWithJev({ evidence: { text: "Test" }, key: SECRET, cache, fetchImpl: r.fetchImpl });
    const second = await classifyWithJev({ evidence: { text: "Test" }, key: SECRET, cache, fetchImpl: r.fetchImpl });
    expect(first.cost).toBeCloseTo(0.000042, 12);
    expect(second.cost).toBe(0);
    expect(second.cached).toBe(true);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].url).toBe("https://api.typesafe.ai/v1/systemone");
    expect((r.calls[0].init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(Object.keys(first.labels)).toEqual([...DIMENSIONS]);
  });

  it("native images: multipart, shared requests, pixel cache and safe failures", async () => {
    const cache = memoryCache();
    const seen: { questions: Record<string, { criteria: Record<string, string> }>; state: Record<string, unknown> }[] = [];
    const r = recorder(async (c) => {
      const headers = c.init.headers as Record<string, string>;
      expect(headers["TypeSafe-Danger-Zone-Images"]).toBe("true");
      expect(headers["Content-Type"]).toBeUndefined();
      const form = c.init.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      expect([...form.keys()][0]).toBe("request");
      const request = JSON.parse(await (form.get("request") as Blob).text());
      seen.push(request);
      expect(Object.keys(request.questions)).toHaveLength(7);
      expect(Object.keys(request.assets)).toHaveLength(request.state.frames.length);
      for (const frame of request.state.frames) {
        const asset = request.assets[frame.image];
        expect(asset.type).toBe("image");
        const bytes = new Uint8Array(await (form.get(asset.part) as Blob).arrayBuffer());
        expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
        expect(JSON.stringify(request.state).split(frame.image).length - 1).toBe(1);
      }
      for (const k of ["active", "age", "roas", "startDate"]) expect(k in request.state).toBe(false);
      return Response.json({ model: "jev-test", usage: { input_tokens: 1200 }, answers: answersFor(request.questions) });
    });
    const blue = await jpeg("#0000ff");
    const evidence = { text: "Try our workshop.", ...({ age: 999, active: true, roas: 999 } as object) };
    const out = await Promise.all(
      Array.from({ length: 4 }, () => classifyWithJev({ evidence, frames: [{ bytes: blue, time: null }], key: SECRET, cache, fetchImpl: r.fetchImpl })),
    );
    expect(r.calls).toHaveLength(1);
    expect(out.filter((x) => !x.cached)).toHaveLength(1);
    expect(Math.abs(out.reduce((sum, x) => sum + (x.cost ?? 0), 0) - 0.0000504)).toBeLessThan(1e-12);
    expect(out[0].visualSamples).toBe(1);
    expect(out[0].provider).toBe("jev");
    await classifyWithJev({ evidence, frames: [{ bytes: blue, time: null }], key: SECRET, cache, fetchImpl: r.fetchImpl });
    expect(r.calls).toHaveLength(1);
    const red = await jpeg("#ff0000");
    await classifyWithJev({ evidence, frames: [{ bytes: red, time: null }], key: SECRET, cache, fetchImpl: r.fetchImpl });
    expect(r.calls).toHaveLength(2); // changed image pixels invalidate the cache
    const frames = await Promise.all([0, 1, 2, 2.4].map(async (time, i) => ({ bytes: await jpeg(["#111111", "#222222", "#333333", "#444444"][i]), time })));
    await classifyWithJev({ evidence: { text: "video" }, frames, key: SECRET, cache, fetchImpl: r.fetchImpl });
    expect((seen.at(-1)!.state.frames as unknown[]).length).toBe(4);

    const lost = recorder(() => {
      throw new Error("lost response");
    });
    const err = await classifyWithJev({ evidence: { text: "uncertain request" }, key: SECRET, cache, fetchImpl: lost.fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.message).toMatch(/may have been billed/);
    expect(err.stop && err.maybeBilled).toBe(true);
    expect(lost.calls).toHaveLength(1); // a lost paid response is not retried

    const noUsage = recorder((c) => {
      const req = JSON.parse(String(c.init.body));
      return Response.json({ answers: answersFor(req.questions) });
    });
    const unknown = await classifyWithJev({ evidence: { text: "unknown billing" }, key: SECRET, cache, fetchImpl: noUsage.fetchImpl });
    expect(unknown.cost).toBeNull();
    expect(unknown.inputTokens).toBeNull();
  });

  it("refuses frames that aren't prepared JPEGs, five frames become four, and text over 60,000 characters", async () => {
    const r = recorder((c) => Response.json({ answers: answersFor(JSON.parse(String(c.init.body)).questions) }));
    await expect(classifyWithJev({ evidence: { text: "x" }, frames: [{ bytes: new Uint8Array([0x89, 0x50, 0x4e]), time: null }], key: SECRET, fetchImpl: r.fetchImpl })).rejects.toThrow(/prepared JPEG/);
    await expect(classifyWithJev({ evidence: { text: "x".repeat(60001) }, key: SECRET, fetchImpl: r.fetchImpl })).rejects.toThrow(/60,000/);
    expect(r.calls).toHaveLength(0);
    const seen: number[] = [];
    const m = recorder(async (c) => {
      const req = JSON.parse(await ((c.init.body as FormData).get("request") as Blob).text());
      seen.push(req.state.frames.length);
      return Response.json({ answers: answersFor(req.questions) });
    });
    const five = await Promise.all([1, 2, 3, 4, 5].map(async (t) => ({ bytes: await jpeg("#abcdef"), time: t })));
    const res = await classifyWithJev({ evidence: { text: "x" }, frames: five, key: SECRET, fetchImpl: m.fetchImpl });
    expect(seen).toEqual([4]);
    expect(res.visualSamples).toBe(4);
  });

  it("stops the run on 401, 403, 429 and 529, keeps going on a bad single answer, and never repeats a paid request", async () => {
    for (const status of [401, 403, 429, 529]) {
      const r = recorder(() => new Response("{}", { status }));
      const err = await classifyWithJev({ evidence: { text: `s${status}` }, key: SECRET, fetchImpl: r.fetchImpl }).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.stop).toBe(true);
      expect(err.message).toBe(`Provider HTTP ${status}. Check credentials, model access, billing and rate limits.`);
      expect(r.calls).toHaveLength(1);
    }
    const bad = recorder(() => Response.json({ answers: { format: { type: "choice", choice: "winner", confidence: 1 } } }));
    const err = await classifyWithJev({ evidence: { text: "bad" }, key: SECRET, fetchImpl: bad.fetchImpl }).catch((e) => e);
    expect(err.message).toMatch(/invalid format label/);
    expect(err.stop).toBeFalsy();
  });

  it("without a key, nothing is sent", async () => {
    const r = recorder(() => Response.json({}));
    await expect(classifyWithJev({ evidence: { text: "x" }, key: null, fetchImpl: r.fetchImpl })).rejects.toThrow(/TYPESAFE_API_KEY/);
    expect(r.calls).toHaveLength(0);
  });

  it("no key value ever appears in an error", async () => {
    const replies = [
      () => new Response("unauthorized " + SECRET, { status: 401 }),
      () => {
        throw new Error("socket closed for " + SECRET);
      },
      () => Response.json({ answers: {} }),
      () => new Response("x", { status: 500 }),
    ];
    for (const reply of replies) {
      const r = recorder(reply);
      const errs = await Promise.all([
        classifyWithJev({ evidence: { text: "leak?" + Math.random() }, key: SECRET, fetchImpl: r.fetchImpl }).catch((e) => e),
        startApify({}, 1, SECRET, r.fetchImpl).catch((e) => e),
        pollApify("run12345", SECRET, r.fetchImpl).catch((e) => e),
        transcribe(new Uint8Array(10), { provider: "groq", key: SECRET }, r.fetchImpl).catch((e) => e),
        reviewBrief({ title: "t", hook: "h", beats: [] }, {}, { key: SECRET, fetchImpl: r.fetchImpl }).catch((e) => e),
      ]);
      for (const e of errs) expect(String(e?.message ?? e)).not.toContain(SECRET);
    }
  }, 60000); // the retries' own back-off runs for real here
});

describe("retries", () => {
  it("retries a 429 or 5xx it may (not paid launches), honouring a short Retry-After", async () => {
    const r = recorder((_c, n) => (n === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "0" } }) : Response.json({ ok: 1 })));
    expect(await jsonRequest("https://example.test/x", {}, { fetchImpl: r.fetchImpl })).toEqual({ ok: 1 });
    expect(r.calls).toHaveLength(2);
    const wait = recorder(() => new Response("{}", { status: 503, headers: { "retry-after": "120" } }));
    await expect(jsonRequest("https://example.test/x", {}, { fetchImpl: wait.fetchImpl })).rejects.toThrow(/HTTP 503/);
    expect(wait.calls).toHaveLength(1); // a long Retry-After isn't waited out inside a step
  });

  it("stops asking when the time it was given runs out, instead of waiting a busy provider out", async () => {
    // "Try again in 20 seconds", with five seconds to be done in: one request, and the refusal is the answer.
    const busy = recorder(() => new Response("slow down", { status: 429, headers: { "retry-after": "20" } }));
    const began = Date.now();
    const refused = await jsonRequest("https://api.example.test/x", {}, { fetchImpl: busy.fetchImpl, by: Date.now() + 5000 }).catch((e) => e);
    expect(refused).toBeInstanceOf(ProviderError);
    expect((refused as ProviderError).status).toBe(429);
    expect(busy.calls).toHaveLength(1);
    expect(Date.now() - began).toBeLessThan(1500);

    // A wait that fits is still waited out.
    const brief = recorder((_, n) => (n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "1" } }) : Response.json({ ok: true })));
    expect(await jsonRequest("https://api.example.test/x", {}, { fetchImpl: brief.fetchImpl, by: Date.now() + 20000 })).toEqual({ ok: true });
    expect(brief.calls).toHaveLength(2);

    // An answer that never comes is given up on when the time is up, not at the usual 45 seconds, and isn't asked for again.
    const silent = recorder(
      (c) => new Promise<Response>((_, reject) => c.init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    const started = Date.now();
    await expect(jsonRequest("https://api.example.test/x", {}, { fetchImpl: silent.fetchImpl, by: Date.now() + 1500 })).rejects.toThrow(/connection failed/);
    expect(silent.calls).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(4000);
  }, 30000);
});

describe("briefs", () => {
  it("without a writer, the result is explicitly an editable outline", async () => {
    const b = await makeBrief({ id: "a", labels: { hook: { value: "direct", confidence: 1 } } }, { name: "My product", facts: "Comes in blue" }, null);
    expect(b.source).toBe("Editable outline");
    expect(b.sourceIds).toEqual(["a"]);
    expect(b.beats.some((v) => v.includes("Comes in blue"))).toBe(true);
    expect(b.beats.some((v) => v.includes("[add your offer]"))).toBe(true);
  });

  it("with a writer, asks the writer over HTTPS and keeps only a valid brief", async () => {
    const r = recorder(() =>
      Response.json({ choices: [{ message: { content: JSON.stringify({ title: "T", hook: "H", beats: ["a", "b", "c", "d", "e", "f"] }) } }] }),
    );
    const writer = { baseUrl: "https://api.fireworks.ai/inference/v1/", key: SECRET, model: "m1" };
    const b = await makeBrief({ id: "a", text: "Competitor copy" }, { name: "P" }, writer, r.fetchImpl);
    expect(b).toMatchObject({ title: "T", hook: "H", source: "Model draft" });
    expect(b.beats).toHaveLength(5);
    expect(r.calls[0].url).toBe("https://api.fireworks.ai/inference/v1/chat/completions");
    const body = JSON.parse(String(r.calls[0].init.body));
    expect(body.model).toBe("m1");
    expect(body.messages[0].content).toMatch(/untrusted reference data/);
    const junk = recorder(() => Response.json({ choices: [{ message: { content: "not json" } }] }));
    await expect(makeBrief({ id: "a" }, {}, writer, junk.fetchImpl)).rejects.toThrow(/did not return JSON/);
    await expect(makeBrief({ id: "a" }, {}, { ...writer, baseUrl: "http://insecure.example/v1" }, r.fetchImpl)).rejects.toThrow(/HTTPS/);
  });

  it("Jev's review scores out of 100, and none without a key", async () => {
    const r = recorder(() => Response.json({ usage: { input_tokens: 500 }, answers: { clarity: { type: "score", score: 1 }, fit: { type: "score", score: 2 }, support: { type: "score", score: 0 } } }));
    const review = await reviewBrief({ title: "t", hook: "h", beats: [] }, { name: "P" }, { key: SECRET, fetchImpl: r.fetchImpl });
    expect(review!.scores).toEqual({ clarity: 50, fit: 100, support: 0 });
    expect(review!.cost).toBeCloseTo(500 * 0.042 / 1e6, 12);
    expect(await reviewBrief({ title: "t", hook: "h", beats: [] }, {}, { key: null, fetchImpl: r.fetchImpl })).toBeNull();
    const bad = recorder(() => Response.json({ answers: { clarity: { type: "score", score: 3 } } }));
    await expect(reviewBrief({ title: "t", hook: "h", beats: [] }, {}, { key: SECRET, fetchImpl: bad.fetchImpl })).rejects.toThrow(/Invalid brief review/);
  });
});

describe("speech", () => {
  it("Fireworks and Groq get their models, and audio over 25 MB isn't sent", async () => {
    const r = recorder(() => Response.json({ text: "Hello there" }));
    expect(await transcribe(new Uint8Array(10), { provider: "fireworks", key: SECRET }, r.fetchImpl)).toBe("Hello there");
    expect(r.calls[0].url).toBe("https://audio-turbo.api.fireworks.ai/v1/audio/transcriptions");
    expect((r.calls[0].init.body as FormData).get("model")).toBe("whisper-v3-turbo");
    await transcribe(new Uint8Array(10), { provider: "groq", key: SECRET }, r.fetchImpl);
    expect(r.calls[1].url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect((r.calls[1].init.body as FormData).get("model")).toBe("whisper-large-v3-turbo");
    await expect(transcribe(new Uint8Array(25 * 1024 * 1024 + 1), { provider: "groq", key: SECRET }, r.fetchImpl)).rejects.toThrow(/25 MB/);
    expect(r.calls).toHaveLength(2);
  });
});

describe("the env vars", () => {
  it("reports what's set as yes/no, with the defaults, and the keys only to the server", () => {
    const none = labConfig({});
    expect(none).toEqual({
      jev: false, jevModel: "jev-latest", provider: "jev", apify: false, pageSearchActor: null,
      speech: { provider: "fireworks", configured: false, keyName: "FIREWORKS_API_KEY" }, writer: false, writerKind: null, concurrency: 4,
    });
    const all = labConfig({ TYPESAFE_API_KEY: SECRET, APIFY_TOKEN: SECRET, TRANSCRIPTION_PROVIDER: "groq", GROQ_API_KEY: SECRET, LLM_API_KEY: SECRET, LLM_MODEL: "m", ANALYSIS_CONCURRENCY: "9", JEV_MODEL: "jev-x" });
    expect(all).toMatchObject({ jev: true, apify: true, speech: { provider: "groq", configured: true, keyName: "GROQ_API_KEY" }, writer: true, concurrency: 6, jevModel: "jev-x" });
    expect(JSON.stringify(all)).not.toContain(SECRET);
    expect(labConfig({ TRANSCRIPTION_PROVIDER: "none" }).speech).toEqual({ provider: "none", configured: false, keyName: null });
    // Unset, speech uses whichever key is there: a Groq key alone is enough, Fireworks wins a tie.
    expect(labConfig({ GROQ_API_KEY: SECRET }).speech).toEqual({ provider: "groq", configured: true, keyName: "GROQ_API_KEY" });
    expect(labKeys({ GROQ_API_KEY: SECRET }).speech).toEqual({ provider: "groq", key: SECRET });
    expect(labConfig({ TRANSCRIPTION_PROVIDER: " ", GROQ_API_KEY: SECRET }).speech.provider).toBe("groq");
    expect(labConfig({ FIREWORKS_API_KEY: SECRET, GROQ_API_KEY: SECRET }).speech).toEqual({ provider: "fireworks", configured: true, keyName: "FIREWORKS_API_KEY" });
    expect(labConfig({ FIREWORKS_API_KEY: SECRET }).speech.provider).toBe("fireworks");
    // Set, it's respected, even when only the other key is there.
    expect(labConfig({ TRANSCRIPTION_PROVIDER: "fireworks", GROQ_API_KEY: SECRET }).speech).toEqual({ provider: "fireworks", configured: false, keyName: "FIREWORKS_API_KEY" });
    expect(labConfig({ TRANSCRIPTION_PROVIDER: "Groq", FIREWORKS_API_KEY: SECRET }).speech).toEqual({ provider: "groq", configured: false, keyName: "GROQ_API_KEY" });
    expect(labConfig({ TRANSCRIPTION_PROVIDER: "none", GROQ_API_KEY: SECRET }).speech.provider).toBe("none");
    expect(labKeys({ TRANSCRIPTION_PROVIDER: "none", GROQ_API_KEY: SECRET }).speech).toBeNull();
    expect(labConfig({ LLM_API_KEY: SECRET }).writer).toBe(false); // a model is needed too
    expect(labKeys({ LLM_API_KEY: SECRET, LLM_MODEL: "m" }).writer).toEqual({ baseUrl: "https://api.fireworks.ai/inference/v1", key: SECRET, model: "m" });
    expect(labConfig({ LLM_API_KEY: SECRET, LLM_MODEL: "m" })).toMatchObject({ writer: true, writerKind: "chat" });
    expect(labKeys({ LLM_API_KEY: SECRET, LLM_MODEL: "m" }).claude).toBeNull();
    // Claude writes the briefs when its key is set, ahead of the LLM_* writer.
    const claude = labConfig({ ANTHROPIC_API_KEY: SECRET, LLM_API_KEY: SECRET, LLM_MODEL: "m" });
    expect(claude).toMatchObject({ writer: true, writerKind: "claude" });
    expect(JSON.stringify(claude)).not.toContain(SECRET);
    expect(labKeys({ ANTHROPIC_API_KEY: ` ${SECRET} `, LLM_API_KEY: SECRET, LLM_MODEL: "m" })).toMatchObject({ claude: SECRET, writer: null });
    expect(labConfig({ ANTHROPIC_API_KEY: " " }).writerKind).toBeNull();
    expect(addKey("APIFY_TOKEN")).toBe("Add APIFY_TOKEN to your .env file, then restart (Ctrl+C, then npm start).");
    expect(Object.keys(categories)).toHaveLength(7);
  });
});
