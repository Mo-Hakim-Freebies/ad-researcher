import "server-only";

/**
 * Ad Researcher · the env vars it reads, by name.
 *
 * Values are read here and handed to the calls that need them; nothing logs,
 * stores or returns one. The page only ever learns whether a key is set.
 */

export const ENV = {
  jev: "TYPESAFE_API_KEY",
  jevModel: "JEV_MODEL",
  provider: "ANALYSIS_PROVIDER",
  apify: "APIFY_TOKEN",
  pageSearch: "APIFY_PAGE_SEARCH_ACTOR",
  speech: "TRANSCRIPTION_PROVIDER",
  fireworks: "FIREWORKS_API_KEY",
  groq: "GROQ_API_KEY",
  claude: "ANTHROPIC_API_KEY",
  writerBase: "LLM_BASE_URL",
  writerKey: "LLM_API_KEY",
  writerModel: "LLM_MODEL",
  concurrency: "ANALYSIS_CONCURRENCY",
} as const;

/** The sentence a missing key gets, everywhere. */
export const addKey = (name: string) =>
  `Add ${name} to your .env file, then restart (Ctrl+C, then npm start).`;

export type SpeechProvider = "fireworks" | "groq" | "none";

export type LabConfig = {
  /** Jev classification (and brief review). */
  jev: boolean;
  jevModel: string;
  /** ANALYSIS_PROVIDER as set; only "jev" is supported here. */
  provider: string;
  apify: boolean;
  /** The Actor that looks pages up by name; null means the default. */
  pageSearchActor: string | null;
  speech: { provider: SpeechProvider; configured: boolean; keyName: string | null };
  /** Briefs are written drafts, not outlines. */
  writer: boolean;
  /** Who writes them: Claude (ANTHROPIC_API_KEY) wins over the LLM_* writer. */
  writerKind: "claude" | "chat" | null;
  concurrency: number;
};

type Env = Record<string, string | undefined>;

const set = (env: Env, name: string) => Boolean(env[name]?.trim());

/**
 * TRANSCRIPTION_PROVIDER when it's set. Left unset, it's whichever speech key
 * is there, Fireworks first, so a Groq key alone is enough. With neither key,
 * Fireworks is the one the page asks for.
 */
function speechProvider(env: Env): SpeechProvider {
  const raw = env[ENV.speech]?.trim().toLowerCase();
  if (raw === "groq" || raw === "none") return raw;
  if (raw) return "fireworks";
  return !set(env, ENV.fireworks) && set(env, ENV.groq) ? "groq" : "fireworks";
}

/** What's connected, as yes/no. Safe to send to the page. */
export function labConfig(env: Env = process.env): LabConfig {
  const speech = speechProvider(env);
  const keyName = speech === "groq" ? ENV.groq : speech === "fireworks" ? ENV.fireworks : null;
  const concurrency = Math.max(1, Math.min(6, Number(env[ENV.concurrency]) || 4));
  const writerKind = set(env, ENV.claude) ? "claude" : set(env, ENV.writerKey) && set(env, ENV.writerModel) ? "chat" : null;
  return {
    jev: set(env, ENV.jev),
    jevModel: env[ENV.jevModel]?.trim() || "jev-latest",
    provider: (env[ENV.provider] || "jev").trim().toLowerCase(),
    apify: set(env, ENV.apify),
    pageSearchActor: env[ENV.pageSearch]?.trim().replace("/", "~") || null,
    speech: { provider: speech, configured: keyName ? set(env, keyName) : false, keyName },
    writer: writerKind !== null,
    writerKind,
    concurrency,
  };
}

/** The keys themselves, for the server-side calls. Never sent anywhere else. */
export function labKeys(env: Env = process.env) {
  const cfg = labConfig(env);
  return {
    jev: env[ENV.jev]?.trim() || null,
    apify: env[ENV.apify]?.trim() || null,
    speech:
      cfg.speech.keyName && env[cfg.speech.keyName]?.trim()
        ? { provider: cfg.speech.provider as "fireworks" | "groq", key: env[cfg.speech.keyName]!.trim() }
        : null,
    claude: cfg.writerKind === "claude" ? env[ENV.claude]!.trim() : null,
    writer:
      cfg.writerKind === "chat"
      ? {
          baseUrl: env[ENV.writerBase]?.trim() || "https://api.fireworks.ai/inference/v1",
          key: env[ENV.writerKey]!.trim(),
          model: env[ENV.writerModel]!.trim(),
        }
      : null,
  };
}
