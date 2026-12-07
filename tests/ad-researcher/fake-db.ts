/**
 * A stand-in for the local store's client (src/lib/local-db), for tests: Ad Researcher's tables in memory, read the way PostgREST reads them,
 * on a database that stops a request which reads too many rows.
 *
 * That limit is the point of it. The live database checks every row a signed-in request reads against the workspace
 * rule, about a millisecond a row, and stops a request after eight seconds: some seven thousand rows. An ad is read
 * with its labels, and the rows an offset passes over are read as well.
 */
import type { Db } from "@/lib/ad-researcher/store";

type Row = Record<string, unknown>;
export type Request = { table: string; read: number; returned: number; refused: boolean };

/** What the live database answers when a request runs past its eight seconds. */
export const TIMED_OUT = "canceling statement due to statement timeout";
/** Eight seconds of rows, at the cost measured on the live database (1,000 ads and 6,608 labels took 9.1 seconds). */
export const ROWS_IN_EIGHT_SECONDS = 6700;

export function fakeDb(
  tables: { runs?: Row[]; ads?: Row[]; labels?: Row[]; briefs?: Row[] },
  {
    rowsPerRequest = Infinity,
    refuse = [],
  }: {
    /** A request that reads more rows than this is refused, as the live database refuses one past eight seconds. */
    rowsPerRequest?: number;
    /** Requests to refuse whatever they read, counted from one in the order they're made: a busy moment. */
    refuse?: number[];
  } = {},
) {
  const data: Record<string, Row[]> = {
    ad_researcher_runs: tables.runs ?? [],
    ad_researcher_ads: tables.ads ?? [],
    ad_researcher_labels: tables.labels ?? [],
    ad_researcher_briefs: tables.briefs ?? [],
  };
  const labels = new Map<unknown, Row[]>();
  for (const label of data.ad_researcher_labels) labels.set(label.ad_id, [...(labels.get(label.ad_id) ?? []), label]);
  const requests: Request[] = [];
  let made = 0,
    running = 0,
    mostAtOnce = 0;

  class Query implements PromiseLike<unknown> {
    private filters: ((row: Row) => boolean)[] = [];
    private orders: [column: string, ascending: boolean][] = [];
    private columns = "*";
    private first = 0;
    private last = Infinity;
    private one = false;
    private countOnly = false;
    constructor(private table: string) {}

    select(columns = "*", options: { count?: "exact"; head?: boolean } = {}) {
      this.columns = columns;
      this.countOnly = Boolean(options.head);
      return this;
    }
    eq(column: string, value: unknown) {
      this.filters.push((row) => row[column] === value);
      return this;
    }
    gte(column: string, value: number) {
      this.filters.push((row) => (row[column] as number) >= value);
      return this;
    }
    lt(column: string, value: number) {
      this.filters.push((row) => (row[column] as number) < value);
      return this;
    }
    order(column: string, { ascending = true }: { ascending?: boolean } = {}) {
      this.orders.push([column, ascending]);
      return this;
    }
    limit(count: number) {
      this.last = this.first + count - 1;
      return this;
    }
    range(from: number, to: number) {
      this.first = from;
      this.last = to;
      return this;
    }
    maybeSingle() {
      this.one = true;
      return this;
    }
    then<A = unknown, B = never>(done?: ((value: unknown) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null) {
      return this.answer().then(done, failed);
    }

    private async answer() {
      const nth = ++made;
      running++;
      mostAtOnce = Math.max(mostAtOnce, running);
      // A request takes a moment, so the ones made beside it are seen to overlap.
      await new Promise((resolve) => setTimeout(resolve, 1));
      try {
        const matching = (data[this.table] ?? [])
          .filter((row) => this.filters.every((keep) => keep(row)))
          .sort((a, b) => {
            for (const [column, ascending] of this.orders) {
              const [x, y] = [a[column] as string | number, b[column] as string | number];
              if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
            }
            return 0;
          });
        // PostgREST hands back 1,000 rows at most. The database reads on to the end of the range, no further.
        const reached = matching.slice(0, Math.min(this.last + 1, this.first + 1000));
        const withLabels = this.columns.includes("ad_researcher_labels(");
        let read = this.countOnly ? matching.length : reached.length;
        if (withLabels) for (const ad of reached) read += labels.get(ad.id)?.length ?? 0;
        const refused = read > rowsPerRequest || refuse.includes(nth);
        const page = reached.slice(this.first);
        requests.push({ table: this.table, read, returned: refused || this.countOnly ? 0 : page.length, refused });
        if (refused) return { data: null, count: null, error: { message: TIMED_OUT, code: "57014" } };
        if (this.countOnly) return { data: null, count: matching.length, error: null };
        const rows = page.map((row) => {
          const out = this.columns.trim().startsWith("*")
            ? { ...row }
            : Object.fromEntries(this.columns.split(",").map((c) => c.trim()).filter((c) => /^\w+$/.test(c)).map((c) => [c, row[c]]));
          return withLabels ? { ...out, ad_researcher_labels: (labels.get(row.id) ?? []).map(({ dimension, value, confidence }) => ({ dimension, value, confidence })) } : out;
        });
        return this.one ? { data: rows[0] ?? null, error: null } : { data: rows, count: null, error: null };
      } finally {
        running--;
      }
    }
  }

  return {
    db: { from: (table: string) => new Query(table) } as unknown as Db,
    /** Every request made, in order. */
    requests,
    /** The most requests that were ever running at one moment. */
    mostAtOnce: () => mostAtOnce,
  };
}

const DIMENSIONS = ["format", "hook", "angle", "offer", "proof", "objection", "cta"] as const;
const VALUES: Record<(typeof DIMENSIONS)[number], string[]> = {
  format: ["talking_head", "creator_demo", "testimonial", "product", "graphic"],
  hook: ["curiosity", "frustration", "result", "mistake", "direct"],
  angle: ["education", "convenience", "performance", "identity"],
  offer: ["free_resource", "trial", "subscription", "none"],
  proof: ["demo", "testimonial", "numbers", "none"],
  objection: ["price", "effort", "effectiveness", "none"],
  cta: ["learn", "signup", "buy"],
};
const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const uuid = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * A collected batch as the tables hold it: a run, its ads at the positions given (0, 1, 2… unless told otherwise) and
 * seven labels for each analysed ad. One ad in eighteen failed, as in the batch that wouldn't open (56 of 1,000).
 */
export function batch({ id, name, ads, positions }: { id: string; name: string; ads: number; positions?: number[] }) {
  const run = {
    id,
    workspace_id: WORKSPACE,
    name,
    source: "apify",
    status: "partial",
    job: null,
    created_at: "2026-11-13T17:21:25.044Z",
    updated_at: "2026-11-13T22:12:00.000Z",
    error: null,
    apify_status: "SUCCEEDED",
    apify_run_id: "aBcDeFgHiJkLmNoP1",
    apify_imported: ads,
    apify_input: { urls: [{ url: "https://www.facebook.com/ads/library/?view_all_page_id=9876543210987" }] },
    apify_cost_usd: 0.75,
    apify_budget_usd: 2,
    jev_cost_usd: 0.31,
    unknown_cost_requests: 0,
    brand: {},
    log: [],
  };
  const tag = Number.parseInt(id.slice(0, 6), 16);
  const adRows = Array.from({ length: ads }, (_, n) => ({
    id: uuid(tag, n),
    workspace_id: WORKSPACE,
    run_id: id,
    ad_key: `ad-${n}`,
    position: positions ? positions[n] : n,
    brand: name,
    copy: `Ad ${n}: read the best ideas from the books you never have time for.`,
    headline: `Headline ${n}`,
    transcript: "",
    ocr: "",
    visual_notes: "",
    start_date: "2026-08-01T00:00:00Z",
    collected_at: "2026-11-13T17:30:00Z",
    active: n % 5 !== 0,
    url: `https://www.facebook.com/ads/library/?id=${1000 + n}`,
    image_url: null,
    media_url: null,
    kind: ["image", "video", "text"][n % 3],
    collation_id: null,
    family: (n % 320).toString(16).padStart(16, "0"),
    source: "apify",
    storage_path: null,
    media_hash: null,
    status: n % 18 === 0 ? "failed" : "complete",
    error: n % 18 === 0 ? "The media could not be read." : null,
    processing_since: null,
    frames: [],
    visual_version: null,
    extracted: false,
    warning: null,
    analysis_provider: "jev",
    analysis_version: "v1",
    model: "jev-test",
    input_tokens: 900,
    analysis_cost_usd: 0.0003,
    cost_basis: null,
    cached: false,
    elapsed_ms: 800,
    visual_samples: 0,
    sampled_times: null,
    created_at: "2026-11-13T17:30:00Z",
    updated_at: "2026-11-13T21:00:00Z",
  }));
  const labelRows = adRows
    .filter((ad) => ad.status === "complete")
    .flatMap((ad, n) => DIMENSIONS.map((dimension) => ({ ad_id: ad.id, workspace_id: WORKSPACE, dimension, value: VALUES[dimension][n % VALUES[dimension].length], confidence: 0.9 })));
  return { run, ads: adRows, labels: labelRows };
}
