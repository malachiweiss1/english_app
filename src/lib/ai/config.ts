/**
 * AI configuration, read from server-side environment variables only.
 * Gemini is used exclusively on the free tier; there is no paid fallback.
 */

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  const value = raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export interface AiConfig {
  apiKey: string | undefined;
  model: string;
  /**
   * Optional stronger (still free-tier) model for harder text: phrases, sentences and
   * "translate again". Falls back to `model` when unavailable or out of quota. Empty disables it.
   */
  strongModel: string;
  baseUrl: string;
  /** Hard ceiling on model requests per Pacific-time day (Gemini free-tier quotas reset at midnight PT). */
  dailyRequestLimit: number;
  /** Requests per rolling minute, kept under the free-tier RPM. */
  requestsPerMinute: number;
  timeoutMs: number;
  maxRetries: number;
}

export function getAiConfig(): AiConfig {
  return {
    apiKey: process.env.GEMINI_API_KEY || undefined,
    model: process.env.GEMINI_MODEL || "gemini-2.5-flash-lite",
    strongModel: process.env.GEMINI_STRONG_MODEL ?? "gemini-flash-latest",
    baseUrl: (process.env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, ""),
    dailyRequestLimit: intEnv("AI_DAILY_REQUEST_LIMIT", 250, 0, 100000),
    requestsPerMinute: intEnv("GEMINI_RPM_LIMIT", 10, 1, 1000),
    timeoutMs: intEnv("GEMINI_TIMEOUT_MS", 30000, 2000, 120000),
    maxRetries: intEnv("GEMINI_MAX_RETRIES", 2, 0, 5),
  };
}

/** Bump when prompts change in a way that should invalidate cached translations. */
export const TRANSLATION_PROMPT_VERSION = "t3";
