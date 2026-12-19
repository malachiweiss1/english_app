import "server-only";
import { z } from "zod";
import { AiError } from "./errors";
import { getAiConfig, type AiConfig } from "./config";
import { callGemini, parseModelJson, type GeminiDeps, type GeminiMessage } from "./gemini";

export type AiFeature = "translate" | "exercise_generate" | "exercise_evaluate" | "chat" | "vocabulary_enrich";

export interface UsageEntry {
  feature: AiFeature;
  model: string;
  status: "ok" | "error" | "quota_exceeded" | "rate_limited" | "invalid_response";
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  errorMessage?: string;
}

/** Persistence for AI request accounting (implemented over Supabase in production). */
export interface UsageStore {
  /** Requests that reached the provider during the current Pacific-time day. */
  countToday(): Promise<number>;
  countLastMinute(): Promise<number>;
  /** True when the provider reported the daily free quota as exhausted today. */
  quotaExhaustedToday(model?: string): Promise<boolean>;
  /** The user's own daily limit from settings, if any. */
  userDailyLimit(): Promise<number | null>;
  record(entry: UsageEntry): Promise<void>;
}

export interface GenerateOptions<T> {
  feature: AiFeature;
  system: string;
  messages: GeminiMessage[];
  schema: z.ZodType<T>;
  temperature?: number;
  maxOutputTokens?: number;
  store: UsageStore;
  config?: AiConfig;
  deps?: GeminiDeps;
  /**
   * The schema shown to the model, when it differs from the one used to check the answer
   * (e.g. a detailed list for the model, checked item by item afterwards).
   */
  modelSchema?: z.ZodType;
  /** Try the configured strong model first (falls back to the main model). */
  preferStrong?: boolean;
  /**
   * Someone is waiting for the answer (e.g. a word tapped in the reader): shorter time
   * limits, no repeat of a timed-out request, and a quick switch away from a slow strong model.
   */
  interactive?: boolean;
}

/** Time limits for interactive requests: the strong model gets less time, then the main model answers. */
export const INTERACTIVE_TIMEOUT_MS = { strong: 15000, main: 20000 };

export interface AiStatus {
  configured: boolean;
  model: string;
  usedToday: number;
  limit: number;
  quotaExhausted: boolean;
  available: boolean;
}

export async function getAiStatus(store: UsageStore, config: AiConfig = getAiConfig()): Promise<AiStatus> {
  const [usedToday, userLimit, quotaExhausted] = await Promise.all([
    store.countToday(),
    store.userDailyLimit(),
    store.quotaExhaustedToday(config.model),
  ]);
  const limit = Math.min(config.dailyRequestLimit, userLimit ?? Number.POSITIVE_INFINITY);
  const configured = Boolean(config.apiKey);
  return {
    configured,
    model: config.model,
    usedToday,
    limit,
    quotaExhausted,
    available: configured && !quotaExhausted && usedToday < limit,
  };
}

async function assertBudget(store: UsageStore, config: AiConfig) {
  if (!config.apiKey) throw new AiError("not_configured", "AI features are not configured (missing GEMINI_API_KEY).");
  const status = await getAiStatus(store, config);
  if (status.quotaExhausted) {
    throw new AiError("quota_exceeded", "The free Gemini quota for today is exhausted. It resets at midnight Pacific time.");
  }
  if (status.usedToday >= status.limit) {
    throw new AiError("daily_limit", `The daily AI request limit (${status.limit}) has been reached.`);
  }
  if ((await store.countLastMinute()) >= config.requestsPerMinute) {
    throw new AiError("rate_limited", "Too many AI requests in the last minute. Please wait a moment.", 60);
  }
}

/** Errors after which the main model is tried instead of the strong one. */
const STRONG_FALLBACK_CODES = new Set(["model_not_found", "quota_exceeded", "rate_limited", "upstream_error", "timeout", "invalid_response"]);

export async function generateStructured<T>(options: GenerateOptions<T>): Promise<{ data: T; model: string }> {
  const config = options.config ?? getAiConfig();
  if (options.preferStrong && config.strongModel && config.strongModel !== config.model && config.apiKey) {
    if (!(await options.store.quotaExhaustedToday(config.strongModel))) {
      try {
        const strong = { ...config, model: config.strongModel };
        return await generateWith({
          ...options,
          config: options.interactive ? { ...strong, timeoutMs: Math.min(config.timeoutMs, INTERACTIVE_TIMEOUT_MS.strong), maxRetries: 0 } : strong,
        });
      } catch (error) {
        if (!(error instanceof AiError) || !STRONG_FALLBACK_CODES.has(error.code)) throw error;
        // Only free-tier models are ever used: fall back to the main free model, never to a paid one.
      }
    }
  }
  return generateWith({
    ...options,
    config: options.interactive ? { ...config, timeoutMs: Math.min(config.timeoutMs, INTERACTIVE_TIMEOUT_MS.main) } : config,
  });
}

async function generateWith<T>(options: GenerateOptions<T> & { config: AiConfig }): Promise<{ data: T; model: string }> {
  const { store, feature, config } = options;
  await assertBudget(store, config);

  const jsonSchema = z.toJSONSchema(options.modelSchema ?? options.schema, { target: "draft-7" }) as Record<string, unknown>;
  const onAttempt: GeminiDeps["onAttempt"] = async (a) => {
    await store.record({
      feature,
      model: config.model,
      status: a.status,
      inputTokens: a.inputTokens,
      outputTokens: a.outputTokens,
      latencyMs: a.latencyMs,
      errorMessage: a.errorMessage,
    });
  };

  // One extra attempt if the model returns JSON that does not match the schema.
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await callGemini(
      config,
      {
        system: options.system,
        messages: options.messages,
        jsonSchema,
        temperature: options.temperature,
        maxOutputTokens: options.maxOutputTokens,
        interactive: options.interactive,
      },
      { ...options.deps, onAttempt },
    );
    try {
      const parsed = options.schema.safeParse(parseModelJson(result.text));
      if (parsed.success) return { data: parsed.data, model: config.model };
      await store.record({ feature, model: config.model, status: "invalid_response", errorMessage: parsed.error.message.slice(0, 900) });
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      await store.record({ feature, model: config.model, status: "invalid_response", errorMessage: error.message });
    }
    if (attempt === 0) await assertBudget(store, config);
  }
  throw new AiError("invalid_response", "The AI returned an unexpected response. Please try again.");
}
