"use client";

/**
 * Ad Researcher · bringing ads in: finding a brand's page and collecting its
 * ads from Meta, uploading your own, asking for briefs, and the live progress
 * of a batch. The work itself goes to the background worker.
 */
import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { LabRun, RunCounts } from "@/lib/ad-researcher/store";
import { title } from "@/lib/ad-researcher/core";
import {
  AD_COUNTS,
  WHICH,
  WHICH_LABEL,
  againRequest,
  collectionCost,
  collectionReason,
  dollars,
  linkSource,
  logTime,
  nothingRunning,
  pagePictures,
  sameSource,
  sourceLabel,
  sourceUrl,
  type PageMatch,
  type QuietSource,
  type Source,
  type Which,
} from "@/lib/ad-researcher/pages";
import {
  attachApifyRun,
  collectAgain,
  finishUploads,
  importAds,
  refreshLinks,
  startAnalysis,
  startCollection,
  startUploads,
  stopRun,
  writeBriefs,
} from "./actions";
import { LINK_LIFE, refreshOf, refreshedOf } from "@/lib/ad-researcher/links";
import { dayOf, fmt, useAwake } from "./art";
import { CreatorPicture } from "./creators";
import { cn } from "@/lib/utils";

export type LabConnections = {
  jev: boolean;
  apify: boolean;
  speech: "fireworks" | "groq" | "off" | "missing";
  speechKey: string | null;
  writer: boolean;
  writerKind: "claude" | "chat" | null;
  providerSupported: boolean;
};

const field = "w-full rounded-field border border-line bg-paper px-3 py-2 text-[13px] text-ink placeholder:text-ink-faint";
const labelCls = "flex flex-col gap-1 text-[12px] font-medium text-ink-soft";
const primary =
  "inline-flex items-center justify-center rounded-full bg-forest px-4 py-2 text-[13px] font-semibold text-ink hover:bg-forest-deep disabled:opacity-50";
const secondary =
  "inline-flex items-center justify-center rounded-full border border-line-strong bg-paper px-4 py-2 text-[13px] font-semibold text-ink hover:bg-paper-raised disabled:opacity-50";

const addKey = (name: string) => `Add ${name} to your .env file, then restart (Ctrl+C, then npm start).`;

/**
 * What still needs a key. Says nothing once everything is connected; the
 * optional keys are only mentioned while someone is bringing ads in.
 */
export function Setup({ c, optional = true }: { c: LabConnections; optional?: boolean }) {
  const required = [!c.jev && "TYPESAFE_API_KEY, to analyse ads", !c.apify && "APIFY_TOKEN, to collect from Meta"].filter(Boolean);
  const extras = optional
    ? [
        c.speech === "missing" && "GROQ_API_KEY or FIREWORKS_API_KEY adds what's said in videos",
        !c.writer && "ANTHROPIC_API_KEY writes the briefs out in full",
      ].filter(Boolean)
    : [];
  if (!required.length && !extras.length && c.providerSupported) return null;
  return (
    <div className="space-y-1.5 text-[12px]" role="group" aria-label="Setup">
      {required.length ? (
        <p className="rounded-field bg-ochre-tint px-3 py-2 text-ochre">
          Still to set up: {required.join(" · ")}. Add {required.length === 1 ? "it" : "them"} to your .env file, then restart (Ctrl+C, then
          npm start).
        </p>
      ) : null}
      {extras.length ? <p className="text-ink-faint">Optional: {extras.join(" · ")}.</p> : null}
      {!c.providerSupported ? (
        <p className="text-clay">ANALYSIS_PROVIDER is set to something other than jev. Ad Researcher analyses with Jev: set it to jev, or remove it.</p>
      ) : null}
    </div>
  );
}

/** Long JSON imports go in chunks small enough for one request each. */
function chunks(rows: unknown[], maxBytes = 700_000) {
  const out: unknown[][] = [];
  let current: unknown[] = [],
    size = 0;
  for (const r of rows) {
    const n = JSON.stringify(r).length + 1;
    if (current.length && (size + n > maxBytes || current.length >= 500)) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push(r);
    size += n;
  }
  if (current.length) out.push(current);
  return out;
}

const isJson = (f: File) => f.type === "application/json" || /\.json$/i.test(f.name);

export function ImportPanel({
  run,
  connections,
  onMessage,
}: {
  run: LabRun | null;
  connections: LabConnections;
  onMessage: (m: string) => void;
}) {
  const router = useRouter();
  const [brand, setBrand] = useState("");
  const [copy, setCopy] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [, startTransition] = useTransition();
  const importRun = run && run.source === "import" && !run.job ? run : null;
  // Files join the uploaded batch that's open, unless a new one is asked for. (The page always has a batch open now,
  // so without the choice there'd be no way to start a second batch of uploads.)
  const [fresh, setFresh] = useState(false);
  const joining = fresh ? null : importRun;

  const go = (runId: string) => startTransition(() => router.push(`/admin/ad-researcher?run=${runId}`, { scroll: false }));

  async function importCopy() {
    if (!copy.trim()) return onMessage("Paste some ad copy first.");
    setBusy("Adding…");
    const out = await importAds({ name: brand, rows: [{ brand: brand || undefined, text: copy }] });
    setBusy(null);
    if (!out.ok) return onMessage(out.error);
    setCopy("");
    onMessage("Added 1 ad.");
    go(out.runId);
  }

  async function importJson(file: File) {
    let rows: unknown[];
    try {
      const data = JSON.parse(await file.text());
      rows = Array.isArray(data) ? data : Array.isArray(data?.ads) ? data.ads : [];
    } catch {
      return onMessage("That file isn't valid JSON.");
    }
    if (!rows.length || rows.length > 10000) return onMessage("A JSON file needs between 1 and 10,000 ads.");
    let runId: string | null = null,
      done = 0;
    for (const part of chunks(rows)) {
      setBusy(`Importing ${fmt(done)} of ${fmt(rows.length)}…`);
      const out = await importAds({ name: file.name.replace(/\.json$/i, ""), rows: part, runId });
      if (!out.ok) {
        setBusy(null);
        if (runId) go(runId);
        return onMessage(out.error);
      }
      runId = out.runId;
      done += part.length;
    }
    setBusy(null);
    onMessage(`Imported ${fmt(rows.length)} ads.`);
    if (runId) go(runId);
  }

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(`Uploading ${files.length} file${files.length === 1 ? "" : "s"}…`);
    const plan = await startUploads({
      runId: joining?.id ?? null,
      files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
    });
    if (!plan.ok) {
      setBusy(null);
      return onMessage(plan.error);
    }
    const done: typeof plan.uploads = [];
    const failed: string[] = [];
    await Promise.all(
      plan.uploads.map(async (u, i) => {
        // Each file goes to the app's own upload route, which keeps it in ./data.
        const error = await fetch(`/api/ad-researcher/upload?path=${encodeURIComponent(u.path)}`, {
          method: "PUT",
          headers: { "Content-Type": u.type },
          body: files[i],
        })
          .then(async (r) => (r.ok ? null : (((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`)))
          .catch(() => "didn't upload");
        if (error) failed.push(`${u.name}: ${/exceed|too large|maximum/i.test(error) ? "too big to upload here" : "didn't upload"}`);
        else done.push(u);
      }),
    );
    if (done.length) {
      const out = await finishUploads({ runId: plan.runId, uploads: done });
      if (!out.ok) failed.push(out.error);
    }
    setBusy(null);
    onMessage(failed.length ? failed.join(" · ") : `Uploaded ${done.length} file${done.length === 1 ? "" : "s"}.`);
    go(plan.runId);
  }

  /** One box takes everything: a JSON file of ads is imported, images and videos are uploaded. */
  function take(files: File[]) {
    const json = files.filter(isJson),
      media = files.filter((f) => !isJson(f));
    if (json.length && media.length) return onMessage("Add the JSON file and the images or videos separately.");
    if (json.length > 1) return onMessage("Add one JSON file at a time.");
    if (json.length) return void importJson(json[0]);
    void upload(media);
  }

  return (
    <div className="space-y-3">
      <div className="pr-8">
        <h2 className="font-display text-xl font-bold text-ink">Upload your own ads</h2>
        <p className="mt-1 text-[13px] text-ink-soft">
          Add the creatives you already have. Jev reads the pictures, the copy and what&apos;s said in videos.
          {connections.jev ? "" : " " + addKey("TYPESAFE_API_KEY")}
        </p>
      </div>
      {importRun ? (
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-soft" role="group" aria-label="Where the files go">
          Files go to
          {(
            [
              [false, importRun.name],
              [true, "A new batch"],
            ] as const
          ).map(([value, text]) => (
            <button
              key={text}
              type="button"
              aria-pressed={fresh === value}
              disabled={Boolean(busy)}
              onClick={() => setFresh(value)}
              className={cn(
                "rounded-full border px-3 py-1 text-[12px] font-semibold text-ink disabled:opacity-60",
                fresh === value ? "border-forest bg-forest" : "border-line-strong bg-paper hover:bg-paper-raised",
              )}
            >
              {text}
            </button>
          ))}
        </div>
      ) : null}
      <label
        className={cn(
          "flex cursor-pointer flex-col items-center gap-1 rounded-card border border-dashed border-line-strong bg-paper px-4 py-7 text-center hover:border-ink",
          dragging && "border-ink bg-forest-tint",
          busy && "pointer-events-none opacity-60",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          take(Array.from(e.dataTransfer.files));
        }}
      >
        <span className="text-[14px] font-semibold text-ink">Choose files, or drop them here</span>
        <span className="text-[12px] text-ink-soft">
          Images and videos up to 60 MB each (a video&apos;s first 10 minutes are analysed), or one JSON file of ads
          {joining ? `. Files join ${joining.name}` : importRun ? ". Files start a new batch" : ""}
        </span>
        <input
          className="sr-only"
          type="file"
          multiple
          accept=".json,application/json,image/png,image/jpeg,image/webp,video/mp4,video/quicktime"
          aria-label="Choose files to upload"
          disabled={Boolean(busy)}
          onChange={(e) => {
            take(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </label>
      {busy ? <p className="text-[12px] text-ink" role="status">{busy}</p> : null}
      <details className="text-[13px]">
        <summary className="cursor-pointer font-semibold text-ink-soft hover:text-ink">Or paste an ad&apos;s copy</summary>
        <div className="mt-3 grid gap-3 md:grid-cols-[200px_minmax(0,1fr)_auto] md:items-end">
          <label className={labelCls}>
            Brand
            <input className={field} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Who runs the ad" />
          </label>
          <label className={labelCls}>
            Ad copy
            <textarea className={cn(field, "min-h-[70px]")} value={copy} onChange={(e) => setCopy(e.target.value)} placeholder="Paste the ad's words here…" />
          </label>
          <button type="button" className={secondary} onClick={importCopy} disabled={Boolean(busy)}>
            Add ad
          </button>
        </div>
      </details>
    </div>
  );
}

/**
 * Collect a failed batch again, in one press: the same pages and the same
 * size. The page only offers it for an attempt that left nothing in Apify to
 * load (canCollectAgain), and the new batch takes the failed one's place.
 *
 * Where the attempt found nothing because nothing is running, the press that
 * helps is the other one: the same pages, with their stopped ads too.
 */
export function CollectAgain({ run, connections, onMessage }: { run: LabRun; connections: LabConnections; onMessage: (m: string) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Which of the two was pressed, for the one that says "Starting…".
  const [asked, setAsked] = useState<"same" | "stopped" | null>(null);
  const request = againRequest(run.apify_input);
  if (!request) return null;
  const cost = collectionCost(request.perSource, request.urls.length);
  const quiet = Boolean(nothingRunning(run));
  const collect = (stopped: boolean) => {
    setAsked(stopped ? "stopped" : "same");
    start(async () => {
      const out = await collectAgain(run.id, stopped);
      if (!out.ok) return onMessage(out.error);
      onMessage(`${stopped ? "Collecting the stopped ads too." : "Collecting again."}${out.warning ? " " + out.warning : ""}`);
      router.push(`/admin/ad-researcher?run=${out.runId}`, { scroll: false });
    });
  };
  const size = `up to ${fmt(cost.ads)} ads, about ${dollars(cost.estimate)} on Apify. It stops at ${dollars(cost.cap)}.`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {quiet ? (
        <button
          type="button"
          className={primary}
          disabled={pending || !connections.apify}
          title={connections.apify ? "Ask Meta for the ads that have stopped as well as any running" : addKey("APIFY_TOKEN")}
          onClick={() => collect(true)}
          data-collect-stopped=""
        >
          {pending && asked === "stopped" ? "Starting…" : "Collect stopped ads too"}
        </button>
      ) : null}
      <button
        type="button"
        className={quiet ? secondary : primary}
        disabled={pending || !connections.apify}
        title={connections.apify ? "Ask Meta for the same ads again" : addKey("APIFY_TOKEN")}
        onClick={() => collect(false)}
      >
        {pending && asked === "same" ? "Starting…" : "Collect again"}
      </button>
      <p className="text-[12px] text-ink-soft">
        {connections.apify
          ? quiet
            ? `Either one takes this attempt's place: ${size} Collect again asks for running ads only, as this attempt did.`
            : `The same request, in place of this attempt: ${size}`
          : addKey("APIFY_TOKEN")}
      </p>
    </div>
  );
}

export function AnalyzeButton({
  run,
  connections,
  onMessage,
  label = "Analyse",
}: {
  run: LabRun | null;
  connections: LabConnections;
  onMessage: (m: string) => void;
  label?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={primary}
      disabled={pending || !run || Boolean(run.job)}
      title={!run ? "Collect or upload ads first" : undefined}
      onClick={() =>
        start(async () => {
          if (!run) return onMessage("Collect or upload ads first.");
          if (!connections.jev) return onMessage(addKey("TYPESAFE_API_KEY"));
          const out = await startAnalysis(run.id);
          if (!out.ok) return onMessage(out.error);
          onMessage(`Analysing ${fmt(out.queued)} ads.${out.warning ? " " + out.warning : ""}`);
          router.refresh();
        })
      }
    >
      {label}
    </button>
  );
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

type PageLookup = { ok: true; pages: PageMatch[] } | { ok: false; error: string };
const LOOKUP_FAILED = "The page search failed. Try again, or paste the page's Facebook link instead.";

/**
 * The Ad Library's pages for a name, from the app's own route. A plain
 * request rather than a server action: those go one at a time, and a lookup
 * takes a few seconds, so Collect would have to wait behind it.
 */
async function findPages(name: string): Promise<PageLookup> {
  let r: Response;
  try {
    r = await fetch("/api/ad-researcher/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: name }),
    });
  } catch {
    return { ok: false, error: "Couldn't reach the app. Check it's still running, then search again." };
  }
  const out = (await r.json().catch(() => null)) as { ok?: unknown; pages?: unknown; error?: unknown } | null;
  if (out?.ok === true && Array.isArray(out.pages)) return { ok: true, pages: out.pages as PageMatch[] };
  if (out?.ok === false && typeof out.error === "string" && out.error) return { ok: false, error: out.error };
  if (r.status === 404) return { ok: false, error: "You've been signed out, or no longer have Ad Researcher. Reload the page." };
  return { ok: false, error: LOOKUP_FAILED };
}

/** What a collection will bring, said under the button. */
const WHICH_NOTE: Record<Which, string> = {
  active: "Only ads running now are collected.",
  inactive: "Only ads that have stopped are collected: each counts by how long it ran.",
  all: "Ads running now and ads that have stopped are collected: a stopped one counts by how long it ran.",
};

export function CollectPanel({ connections, onMessage }: { connections: LabConnections; onMessage: (m: string) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [perSource, setPerSource] = useState<number>(AD_COUNTS[0]);
  // Which of a page's ads to ask for: the ones running now unless said otherwise.
  const [which, setWhich] = useState<Which>("active");
  // Every answer so far, by the name it was for: what's listed always belongs to what's typed.
  const [found, setFound] = useState<Record<string, PageMatch[]>>({});
  // And what went wrong, by name: a failed lookup waits for Search rather than trying again by itself.
  const [failed, setFailed] = useState<Record<string, string>>({});
  // The names being looked up right now, so none is asked (and paid for) twice.
  const [asking, setAsking] = useState<string[]>([]);
  const [apifyRunId, setApifyRunId] = useState("");
  const [pending, start] = useTransition();

  const q = query.trim().replace(/\s+/g, " ");
  const key = q.toLowerCase();
  const link = linkSource(q);
  const pages = Object.hasOwn(found, key) ? found[key] : null;
  const error = Object.hasOwn(failed, key) ? failed[key] : null;
  const underWay = asking.includes(key);
  // A name of three letters or more is looked up by itself once the typing pauses.
  const auto = connections.apify && q.length >= 3 && !link && !pages && !error;
  const searching = underWay || auto;

  const search = useCallback(async (name: string) => {
    const asked = name.toLowerCase();
    setFailed((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== asked)));
    setAsking((a) => [...a, asked]);
    const out = await findPages(name);
    setAsking((a) => a.filter((x) => x !== asked));
    if (out.ok) setFound((f) => ({ ...f, [asked]: out.pages }));
    else setFailed((f) => ({ ...f, [asked]: out.error }));
  }, []);

  useEffect(() => {
    if (!auto || underWay) return;
    const t = setTimeout(() => void search(q), 700);
    return () => clearTimeout(t);
  }, [auto, underWay, q, search]);

  const add = (source: Source) => {
    if (sources.some((s) => sameSource(s, source))) return;
    if (sources.length >= 10) return onMessage("A collection takes up to 10 pages at a time.");
    setSources([...sources, source]);
  };
  const has = (source: Source) => sources.some((s) => sameSource(s, source));

  const submit = () => {
    if (link) {
      add(link);
      setQuery("");
    } else if (q.length >= 2 && !pages && !underWay) void search(q);
  };

  const cost = collectionCost(perSource, Math.max(1, sources.length));
  const keyword: Source = { kind: "keyword", text: q };

  return (
    <div className="space-y-4">
      <div className="pr-8">
        <h2 className="font-display text-xl font-bold text-ink">Collect a brand&apos;s ads from Meta</h2>
        <p className="mt-1 text-[13px] text-ink-soft">
          Search for the brand the way you would in the Ad Library, then pick its page.
          {connections.apify ? "" : " " + addKey("APIFY_TOKEN")}
        </p>
      </div>

      <div>
        <form
          className="flex gap-2"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            className={cn(field, "h-11 text-[14px]")}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by brand or page name"
            aria-label="Brand or page name"
            autoComplete="off"
            disabled={!connections.apify}
          />
          <button type="submit" className={cn(secondary, "h-11 shrink-0")} disabled={!connections.apify || q.length < 2}>
            {link ? "Add link" : "Search"}
          </button>
        </form>

        {q.length >= 2 ? (
          <div className="mt-2 overflow-hidden rounded-card border border-line bg-paper" role="group" aria-label="Suggestions" aria-busy={searching}>
            {link ? (
              <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-[13px] hover:bg-paper-raised" onClick={submit}>
                <span className="min-w-0 truncate text-ink">
                  Use this link: <b className="font-semibold">{sourceLabel(link)}</b>
                </span>
                <span className="shrink-0 rounded-full border border-line-strong px-2.5 py-0.5 text-[12px] font-semibold text-ink">Add</span>
              </button>
            ) : (
              <>
                {searching ? (
                  <p className="px-3 py-2.5 text-[12px] text-ink-soft" role="status">
                    Searching Meta&apos;s Ad Library… this can take a few seconds.
                  </p>
                ) : null}
                {error ? (
                  <p className="px-3 py-2.5 text-[12px] text-clay" role="alert">
                    {error}
                  </p>
                ) : null}
                {pages && !pages.length ? (
                  <p className="px-3 py-2.5 text-[12px] text-ink-soft" role="status">
                    No page called “{q}” in the Ad Library. Check the spelling, or paste the page&apos;s Facebook link.
                  </p>
                ) : null}
                {pages?.length ? (
                  <ul className="divide-y divide-line" aria-label="Matching pages">
                    {pages.map((page) => {
                      const source: Source = { kind: "page", id: page.id, name: page.name };
                      const added = has(source);
                      const facts = [page.category, page.likes !== null && `${compact.format(page.likes)} likes`, page.instagram && `@${page.instagram}`].filter(Boolean);
                      return (
                        <li key={page.id}>
                          <button
                            type="button"
                            className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-paper-raised disabled:hover:bg-transparent"
                            disabled={added}
                            onClick={() => add(source)}
                          >
                            <CreatorPicture name={page.name} pictures={pagePictures(page)} className="size-9 border border-line text-[14px]" />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <strong className="truncate text-[13px] text-ink">{page.name}</strong>
                                {page.verified ? (
                                  <span className="grid size-3.5 shrink-0 place-items-center rounded-full bg-ink text-[9px] leading-none text-paper" title="Verified page" aria-label="Verified page">
                                    ✓
                                  </span>
                                ) : null}
                              </span>
                              <span className="block truncate text-[12px] text-ink-soft">{facts.join(" · ") || `Page ${page.id}`}</span>
                            </span>
                            <span className={cn("shrink-0 text-[12px] font-semibold", added ? "text-ink-faint" : "rounded-full border border-line-strong px-2.5 py-0.5 text-ink")}>
                              {added ? "Added" : "Add"}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 border-t border-line px-3 py-2.5 text-left text-[13px] hover:bg-paper-raised disabled:hover:bg-transparent"
                  disabled={has(keyword)}
                  onClick={() => add(keyword)}
                >
                  <span className="min-w-0 truncate text-ink-soft">
                    Or collect every ad that mentions <b className="font-semibold text-ink">“{q}”</b>
                  </span>
                  <span className={cn("shrink-0 text-[12px] font-semibold", has(keyword) ? "text-ink-faint" : "rounded-full border border-line-strong px-2.5 py-0.5 text-ink")}>
                    {has(keyword) ? "Added" : "Add"}
                  </span>
                </button>
              </>
            )}
          </div>
        ) : (
          <p className="mt-1.5 text-[12px] text-ink-faint">
            Suggestions come from Meta&apos;s Ad Library through Apify, at under 1¢ a search. You can also paste a Facebook page or Ad Library link.
          </p>
        )}
      </div>

      {sources.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Chosen to collect">
          {sources.map((s) => (
            <li key={sourceUrl(s)} className="inline-flex max-w-full items-center gap-1 rounded-full bg-forest py-1 pl-3 pr-1 text-[13px] font-semibold text-ink">
              <span className="truncate">{sourceLabel(s)}</span>
              <button
                type="button"
                className="grid size-5 shrink-0 place-items-center rounded-full text-[14px] leading-none hover:bg-forest-deep"
                aria-label={`Remove ${sourceLabel(s)}`}
                onClick={() => setSources(sources.filter((x) => x !== s))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className={labelCls}>
          Which ads
          <select className={cn(field, "w-auto pr-8")} value={which} onChange={(e) => setWhich(e.target.value as Which)}>
            {WHICH.map((w) => (
              <option key={w} value={w}>
                {WHICH_LABEL[w]}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          How many ads
          <select className={cn(field, "w-auto pr-8")} value={perSource} onChange={(e) => setPerSource(Number(e.target.value))}>
            {AD_COUNTS.map((n) => (
              <option key={n} value={n}>
                Up to {fmt(n)}
                {sources.length > 1 ? " from each" : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={primary}
          disabled={pending || !sources.length || !connections.apify}
          title={sources.length ? undefined : "Pick a page first"}
          onClick={() =>
            start(async () => {
              const out = await startCollection({ name: sources.map(sourceLabel).join(", "), urls: sources.map((s) => sourceUrl(s, which)), perSource });
              if (!out.ok) return onMessage(out.error);
              onMessage(`Collection started.${out.warning ? " " + out.warning : ""}`);
              router.push(`/admin/ad-researcher?run=${out.runId}`, { scroll: false });
            })
          }
        >
          Collect ads
        </button>
        <p className="pb-2 text-[12px] text-ink-soft">
          About {dollars(cost.estimate)} on Apify for {fmt(cost.ads)} ads. It stops at {dollars(cost.cap)}. {WHICH_NOTE[which]}
          {sources.some((s) => s.kind === "link") ? " A pasted link keeps its own filters." : ""}
        </p>
      </div>

      <details className="text-[13px]">
        <summary className="cursor-pointer font-semibold text-ink-soft hover:text-ink">Already have a collection in Apify?</summary>
        <p className="mt-2 text-[12px] text-ink-soft">
          If a collection started but never showed up here, load it by its run ID from Apify Console, so you don&apos;t pay for it twice.
        </p>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className={cn(labelCls, "min-w-[240px] flex-1")}>
            Apify run ID
            <input className={field} value={apifyRunId} onChange={(e) => setApifyRunId(e.target.value)} placeholder="From Apify Console → Runs" />
          </label>
          <button
            type="button"
            className={secondary}
            disabled={pending || !apifyRunId.trim()}
            onClick={() =>
              start(async () => {
                const out = await attachApifyRun({ apifyRunId, limit: 10000 });
                if (!out.ok) return onMessage(out.error);
                onMessage(`Loading the collection.${out.warning ? " " + out.warning : ""}`);
                router.push(`/admin/ad-researcher?run=${out.runId}`, { scroll: false });
              })
            }
          >
            Load it
          </button>
        </div>
      </details>
    </div>
  );
}

export function BriefForm({ run, connections, onMessage }: { run: LabRun; connections: LabConnections; onMessage: (m: string) => void }) {
  const router = useRouter();
  const saved = (run.brand ?? {}) as Record<string, string>;
  const [brand, setBrand] = useState({
    name: saved.name ?? "",
    audience: saved.audience ?? "",
    facts: saved.facts ?? "",
    offer: saved.offer ?? "",
  });
  const [pending, start] = useTransition();
  const set = (k: keyof typeof brand) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setBrand((b) => ({ ...b, [k]: e.target.value }));
  return (
    <details className="rounded-card border border-line bg-paper p-4">
      <summary className="cursor-pointer text-[13px] font-semibold text-ink">Write briefs for your product</summary>
      <p className="mt-2 text-[12px] text-ink-soft">
        Say what you sell. Each brief borrows the shape of a different ad in this batch, never its claims.
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label className={labelCls}>
          Product name
          <input className={field} value={brand.name} onChange={set("name")} placeholder="What it's called" />
        </label>
        <label className={labelCls}>
          Who it&apos;s for
          <input className={field} value={brand.audience} onChange={set("audience")} placeholder="The people you sell to" />
        </label>
      </div>
      <label className={cn(labelCls, "mt-3")}>
        Facts you can back up
        <textarea
          className={cn(field, "min-h-[70px]")}
          value={brand.facts}
          onChange={set("facts")}
          placeholder="Only what's true of your product: what's in it, results, guarantees."
        />
      </label>
      <label className={cn(labelCls, "mt-3")}>
        Your offer
        <input
          className={field}
          value={brand.offer}
          onChange={set("offer")}
          placeholder="For example, 20% off the first order. Leave blank if there isn't one."
        />
      </label>
      <button
        type="button"
        className={cn(primary, "mt-3")}
        disabled={pending || Boolean(run.job)}
        onClick={() =>
          start(async () => {
            const out = await writeBriefs(run.id, brand);
            if (!out.ok) return onMessage(out.error);
            onMessage(`Writing briefs.${out.warning ? " " + out.warning : ""}`);
            router.refresh();
          })
        }
      >
        Write brief
      </button>
      <p className="mt-2 text-[12px] text-ink-faint">
        You get up to six, one for each of the batch&apos;s first creatives.{" "}
        {connections.writerKind === "claude"
          ? "Claude writes them."
          : connections.writerKind === "chat"
            ? "Your LLM_* writer drafts them."
            : "Without ANTHROPIC_API_KEY they come out as outlines to fill in."}{" "}
        Each is then scored for clarity, fit and support: a quality check, not a forecast. Writing again replaces the old ones.
      </p>
    </details>
  );
}

/**
 * Ads that can't be analysed as they stand, because Meta's links to their creatives have run out (links.ts). It
 * reads as what it is: nothing is wrong with the ads or the keys, the batch waited too long, and pressing Try again
 * wouldn't help. So it says what happened, when, and the one thing that does help: fresh links, in one press, for a
 * batch that was collected from a page. That asks Meta for the same ads again, at a collection's price, so the price
 * is said beside the button.
 */
export function ExpiredLinks({
  run,
  connections,
  count,
  span,
  analysed,
  busy,
  onCollect,
  onMessage,
}: {
  run: LabRun;
  connections: LabConnections;
  /** How many of the batch's ads it is. */
  count: number;
  /** The first and last moments their links ran out, when the links say. */
  span: { first: number; last: number } | null;
  /** How many of the batch's ads were analysed in time. */
  analysed: number;
  busy: boolean;
  /** Open the Collect panel. */
  onCollect: () => void;
  onMessage: (m: string) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const one = count === 1;
  const days = span ? [dayOf(span.first), dayOf(span.last)] : null;
  const when = !days ? "" : days[0] === days[1] ? ` on ${days[0]}` : ` between ${days[0]} and ${days[1]}`;
  // The batch's own request, to make again: none for uploads, or for a collection loaded by its Apify run ID.
  const request = run.source === "apify" ? againRequest(run.apify_input) : null;
  const cost = request ? collectionCost(request.perSource, request.urls.length) : null;
  const cap = Number(run.apify_budget_usd) || cost?.cap || 0;
  // Fresh links were fetched after these ran out, and these ads still have none: Meta's library no longer lists them.
  const fetched = refreshedOf(run.apify_input);
  const tried = fetched !== null && Date.parse(fetched.at) > (span?.last ?? 0);
  const ready = connections.apify && connections.jev;
  return (
    <div className="rounded-field border border-clay bg-clay-tint px-3 py-2.5 text-[13px] text-ink" role="status" data-links-expired="">
      <p className="font-semibold">
        {fmt(count)} {one ? "ad" : "ads"} can&apos;t be analysed: Meta&apos;s {one ? "link to its creative has" : "links to their creatives have"} expired.
      </p>
      <p className="mt-1 text-ink-soft">
        Meta lets a collected ad&apos;s picture or video be fetched for {LINK_LIFE}. This batch&apos;s links ran out{when ? `${when},` : ""} before{" "}
        {one ? "this ad was" : "these ads were"} analysed, so {one ? "its creative" : "their creatives"} can no longer be fetched.{" "}
        Nothing is wrong with the ads or the keys, and trying again won&apos;t bring the links back.
        {analysed ? ` The ${fmt(analysed)} analysed in time ${analysed === 1 ? "is" : "are"} kept.` : ""}
      </p>
      {tried ? (
        <p className="mt-2 text-[12px] text-ink-soft" data-links-tried="">
          Fresh links were fetched on {dayOf(fetched.at)}, and {one ? "this ad" : "these ads"} still couldn&apos;t be read.{" "}
          Meta&apos;s library no longer returns {one ? "it" : "them"} among the {request ? fmt(cost!.ads) : ""} ads this batch asks for, or no longer
          serves {one ? "its file" : "their files"}.
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        {busy ? null : request && !tried ? (
          <button
            type="button"
            className={primary}
            disabled={pending || !ready}
            title={ready ? "Ask Meta for the same ads again, give these their new links, and analyse them" : addKey(connections.apify ? "TYPESAFE_API_KEY" : "APIFY_TOKEN")}
            onClick={() =>
              start(async () => {
                const out = await refreshLinks(run.id);
                if (!out.ok) return onMessage(out.error);
                onMessage(`Getting fresh links from Meta.${out.warning ? " " + out.warning : ""}`);
                router.refresh();
              })
            }
            data-fresh-links=""
          >
            {pending ? "Starting…" : "Get fresh links"}
          </button>
        ) : (
          <button type="button" className={secondary} onClick={onCollect} data-collect-fresh="">
            Collect the page again
          </button>
        )}
        <p className="min-w-0 flex-1 basis-64 text-[12px] text-ink-soft" data-links-how="">
          {busy ? (
            "This batch is at work."
          ) : request && !tried ? (
            ready ? (
              <>
                Asks Meta for this batch&apos;s ads again (up to {fmt(cost!.ads)}: about {dollars(cost!.estimate)} on Apify, and it stops at{" "}
                {dollars(cap)}). {one ? "This ad takes its" : "Each of these ads takes its"} new link, and the analysis carries on by itself, whether
                or not this page stays open. Nothing is added to the batch.
              </>
            ) : (
              addKey(connections.apify ? "TYPESAFE_API_KEY" : "APIFY_TOKEN")
            )
          ) : (
            <>
              To analyse {one ? "it" : "them"}: collect the page again as a new batch, then press Analyse. A batch keeps going by itself once
              it has started, whether or not its page is open, so it is finished long before its links run out.
            </>
          )}
        </p>
      </div>
    </div>
  );
}

const JOB_LABEL: Record<string, string> = { collect: "Collecting", analyse: "Analysing", briefs: "Writing briefs" };

/**
 * Why a batch stopped. An empty collection names the Ad Library links it asked
 * for, and the first thing to do with one is open it, so those are links here.
 * Only facebook.com addresses: nothing a provider wrote becomes clickable.
 */
function RunError({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/www\.facebook\.com\/[^\s]+)/g);
  return (
    <p className="break-words text-[12px] text-clay [overflow-wrap:anywhere]" role="alert">
      {parts.map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

/**
 * A collection that found nothing because nothing is running. It reads as what it is, an answer and not a failure:
 * what was looked for, where to see it in Meta's own library (what's running, and everything the page has run), and
 * the one case where it isn't the whole story.
 */
function NothingRunning({ sources, runId }: { sources: QuietSource[]; runId: string | null }) {
  const one = sources.length === 1;
  const where = sources.every((s) => s.page) ? (one ? "on this page" : "on these pages") : one ? "for this search" : "for these searches";
  const link = "font-semibold text-ink underline underline-offset-2";
  return (
    <div className="rounded-field border border-line bg-paper px-3 py-2.5 text-[13px] text-ink" role="status" data-nothing-running="">
      <p className="font-semibold">No ads are running {where} right now.</p>
      <p className="mt-1 text-ink-soft">
        The collector asked Meta&apos;s Ad Library for the ads running now, in every country, and there are none. Nothing went
        wrong. This collection asked for running ads only, so a page whose ads have all stopped comes back empty, however
        many it has run before. <b className="font-semibold text-ink">Collect stopped ads too</b> brings those in.
      </p>
      <ul className="mt-2 space-y-1 text-[12px] text-ink-soft">
        {sources.map((s) => (
          <li key={s.running} className="break-words [overflow-wrap:anywhere]">
            {s.whose} in Meta&apos;s Ad Library:{" "}
            <a href={s.running} target="_blank" rel="noreferrer" className={link}>
              running now ↗
            </a>{" "}
            ·{" "}
            <a href={s.everything} target="_blank" rel="noreferrer" className={link}>
              everything it has run ↗
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12px] text-ink-faint">
        If the first link does show ads, the collector was blocked or is having an outage: collect again in an hour.
        Otherwise, collect the stopped ads, or collect again once ads are back on.{runId ? ` The run is ${runId} in Apify Console → Runs.` : ""}
      </p>
    </div>
  );
}

/**
 * A batch's job, as it stands: the page itself keeps asking how it's getting on (use-run-feed.ts) and hands the
 * answer down, so this card, the strip and the panels all read the same moment.
 */
export function RunStatus({
  run: shown,
  counts: c,
  worker,
  onMessage,
}: {
  run: LabRun;
  counts: RunCounts;
  /** What restarting a stalled job said, when it had to be restarted and couldn't be. */
  worker?: string | null;
  onMessage: (m: string) => void;
}) {
  const router = useRouter();
  const [stopping, startStop] = useTransition();
  const run = shown;
  const active = Boolean(shown.job);
  // The log is kept in UTC and read in the reader's own time, once the browser is there to say what that is.
  const awake = useAwake();
  const reason = collectionReason(shown);
  // An empty collection that is only "nothing is running" isn't shown as an error.
  const quiet = nothingRunning(shown);

  const log = Array.isArray(shown.log) ? (shown.log as { time?: string; message?: string }[]) : [];
  const collecting = shown.job === "collect";
  // An analysis that began by getting fresh links, while it is still getting them.
  const refreshing = shown.job === "analyse" ? refreshOf(shown.apify_input) : null;
  const progress = c.total
    ? `${fmt(c.complete)} of ${fmt(c.total)} analysed` +
      (c.failed ? ` · ${fmt(c.failed)} need${c.failed === 1 ? "s" : ""} attention` : "") +
      (shown.job === "analyse" && c.processing ? ` · ${fmt(c.processing)} in progress` : "")
    : collecting
      ? "Fetching the ads from Meta's Ad Library. This usually takes a minute or two."
      : quiet
        ? "Nothing to collect right now."
        : "No ads yet.";
  // While it collects: how far it has got, and where the spend stops.
  const collected = collecting
    ? [
        shown.apify_imported ? `${fmt(shown.apify_imported)} collected so far` : null,
        shown.apify_budget_usd ? `stops at ${dollars(Number(shown.apify_budget_usd))}` : null,
      ].filter(Boolean)
    : refreshing
      ? [
          refreshing.read
            ? `fresh links: ${fmt(refreshing.read)} of Meta's ads read, ${fmt(refreshing.found ?? 0)} of this batch's given a new link`
            : "asking Meta for the same ads again, which usually takes a minute or two",
          shown.apify_budget_usd ? `stops at ${dollars(Number(shown.apify_budget_usd))}` : null,
        ].filter(Boolean)
      : [];
  const costs = [
    shown.source === "apify"
      ? `Apify ${shown.apify_cost_usd !== null ? "$" + Number(shown.apify_cost_usd).toFixed(2) : "not billed yet"}` +
        (shown.apify_status ? ` (${shown.apify_status.toLowerCase()})` : "")
      : null,
    `Jev $${Number(shown.jev_cost_usd).toFixed(4)}` +
      (shown.unknown_cost_requests
        ? `, plus ${shown.unknown_cost_requests} request${shown.unknown_cost_requests === 1 ? "" : "s"} that reported no usage`
        : ""),
  ].filter(Boolean);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-semibold", active ? "bg-ochre-tint text-ochre" : "bg-paper-sunken text-ink-soft")}>
          {active ? (refreshing ? "Getting fresh links" : (JOB_LABEL[shown.job!] ?? "Working")) : quiet ? "No running ads" : title(shown.status)}
        </span>
        <span className="text-ink-soft" role="status">
          {[progress, ...collected].join(" · ")}
        </span>
        {active ? (
          <button
            type="button"
            className="ml-auto rounded-full border border-line-strong px-3 py-1 text-[12px] font-semibold text-ink hover:bg-paper-raised disabled:opacity-50"
            disabled={stopping}
            onClick={() =>
              startStop(async () => {
                const out = await stopRun(run.id);
                if (!out.ok) onMessage(out.error);
                router.refresh();
              })
            }
          >
            Stop
          </button>
        ) : null}
      </div>
      {/* How far it has got is drawn once, by the strip over the batch's research, just under this card. */}
      {worker ? <p className="text-[12px] text-clay">{worker}</p> : null}
      {quiet ? <NothingRunning sources={quiet.sources} runId={quiet.runId} /> : reason ? <RunError text={reason} /> : null}
      <details className="text-[12px]">
        <summary className="cursor-pointer text-ink-soft hover:text-ink">Activity log</summary>
        <p className="mt-1 text-ink-soft">
          Estimated cost so far: {costs.join(" · ")}. Times are {awake ? "your own local time" : "UTC"}.
        </p>
        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-field bg-paper-sunken p-2 font-mono text-[11px] text-ink-soft">
          {[...log]
            .reverse()
            .map((e) => `${awake ? logTime(e.time) : (e.time?.slice(11, 19) ?? "")} ${e.message ?? ""}`)
            .join("\n") || "Nothing yet."}
        </pre>
      </details>
    </div>
  );
}
