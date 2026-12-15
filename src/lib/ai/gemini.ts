import "server-only";
import { AiError } from "./errors";
import type { AiConfig } from "./config";

export interface GeminiMessage {
  role: "user" | "model";
  text: string;
}

export interface GeminiRequest {
  system: string;
  messages: GeminiMessage[];
  /** JSON Schema for structured output. */
  jsonSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  /**
   * Interactive requests (the reader is waiting): a timed-out request is not repeated,
   * and a rate limit is waited out only when it is very short.
   */
  interactive?: boolean;
}

export interface GeminiResult {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  attempts: number;
}

/** Called once per upstream HTTP request so that every call is counted against quotas. */
export type AttemptObserver = (attempt: {
  status: "ok" | "error" | "quota_exceeded" | "rate_limited";
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  errorMessage?: string;
}) => Promise<void> | void;

export interface GeminiDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onAttempt?: AttemptObserver;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface GoogleErrorDetail {
  "@type"?: string;
  retryDelay?: string;
  violations?: { quotaId?: string; quotaMetric?: string }[];
}

interface GoogleErrorBody {
  error?: { code?: number; message?: string; status?: string; details?: GoogleErrorDetail[] };
}

function parseRetryDelay(details: GoogleErrorDetail[] | undefined): number | undefined {
  const retry = details?.find((d) => d["@type"]?.includes("RetryInfo"))?.retryDelay;
  if (!retry) return undefined;
  const seconds = Number.parseFloat(retry.replace(/s$/, ""));
  return Number.isFinite(seconds) ? Math.ceil(seconds) : undefined;
}

function isDailyQuota(details: GoogleErrorDetail[] | undefined, message = ""): boolean {
  const violations = details?.flatMap((d) => d.violations ?? []) ?? [];
  if (violations.some((v) => /PerDay/i.test(v.quotaId ?? "") || /per_day/i.test(v.quotaMetric ?? ""))) return true;
  return /per day|daily/i.test(message);
}

/** Gemini's schema dialect is a subset of JSON Schema; drop keywords it rejects. */
export function sanitizeSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(sanitizeSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "$schema" || key === "additionalProperties" || key === "$id" || key === "default") continue;
    out[key] = sanitizeSchema(value);
  }
  return out;
}

type ThinkingConfig = Record<string, unknown> | undefined;

/**
 * The fastest thinking setting each model accepts, best first. "Thinking" makes answers
 * much slower (tens of seconds) and is not needed for dictionary-style answers.
 * Gemini 2.5 takes a token budget; Gemini 3 and the "-latest" aliases take a level.
 */
export function thinkingOptions(model: string): ThinkingConfig[] {
  const m = model.toLowerCase();
  if (/gemma/.test(m)) return [undefined];
  if (/gemini-2\.5-pro/.test(m)) return [{ thinkingBudget: 128 }, undefined];
  if (/gemini-2\.5/.test(m)) return [{ thinkingBudget: 0 }, undefined];
  if (/gemini-(1|2\.0)/.test(m)) return [undefined];
  if (/flash/.test(m)) return [{ thinkingLevel: "minimal" }, { thinkingLevel: "low" }, { thinkingBudget: 0 }, undefined];
  if (/pro/.test(m)) return [{ thinkingLevel: "low" }, { thinkingBudget: 128 }, undefined];
  return [{ thinkingLevel: "low" }, { thinkingBudget: 0 }, undefined];
}

/** Per model: which of its thinking options the API accepted (so a rejected one is not sent again). */
const thinkingChoice = new Map<string, number>();

export async function callGemini(config: AiConfig, request: GeminiRequest, deps: GeminiDeps = {}): Promise<GeminiResult> {
  if (!config.apiKey) throw new AiError("not_configured", "GEMINI_API_KEY is not configured on the server.");
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  let useSchema = Boolean(request.jsonSchema);
  let attempts = 0;
  const thinking = thinkingOptions(config.model);

  for (let attempt = 0; ; attempt++) {
    attempts++;
    const generationConfig: Record<string, unknown> = {
      temperature: request.temperature ?? 0.3,
      maxOutputTokens: request.maxOutputTokens ?? 2048,
    };
    if (request.jsonSchema) {
      generationConfig.responseMimeType = "application/json";
      if (useSchema) generationConfig.responseJsonSchema = sanitizeSchema(request.jsonSchema);
    }
    const thinkingIndex = Math.min(thinkingChoice.get(config.model) ?? 0, thinking.length - 1);
    if (thinking[thinkingIndex]) generationConfig.thinkingConfig = thinking[thinkingIndex];

    const body = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: request.messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      generationConfig,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    const started = Date.now();
    let response: Response;
    try {
      response = await doFetch(`${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": config.apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      const aborted = error instanceof Error && error.name === "AbortError";
      await deps.onAttempt?.({ status: "error", latencyMs: Date.now() - started, errorMessage: aborted ? "timeout" : String(error) });
      // A slow model is not asked again while the reader waits: it would only double the wait.
      if (attempt < config.maxRetries && !(aborted && request.interactive)) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new AiError(aborted ? "timeout" : "upstream_error", aborted ? "The AI request timed out." : "Could not reach the AI service.");
    }
    clearTimeout(timer);
    const latencyMs = Date.now() - started;

    if (response.ok) {
      const json = (await response.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
        promptFeedback?: { blockReason?: string };
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const inputTokens = json.usageMetadata?.promptTokenCount;
      const outputTokens = json.usageMetadata?.candidatesTokenCount;
      await deps.onAttempt?.({ status: "ok", latencyMs, inputTokens, outputTokens });
      if (json.promptFeedback?.blockReason) {
        throw new AiError("blocked", `The request was blocked (${json.promptFeedback.blockReason}).`);
      }
      const candidate = json.candidates?.[0];
      const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (!text) {
        if (candidate?.finishReason === "SAFETY") throw new AiError("blocked", "The response was blocked by safety filters.");
        throw new AiError("invalid_response", `Empty response from the model (${candidate?.finishReason ?? "unknown"}).`);
      }
      return { text, inputTokens, outputTokens, attempts };
    }

    let errorBody: GoogleErrorBody = {};
    try {
      errorBody = (await response.json()) as GoogleErrorBody;
    } catch {
      // Non-JSON error body.
    }
    const message = errorBody.error?.message ?? `HTTP ${response.status}`;
    const details = errorBody.error?.details;

    if (response.status === 429) {
      const daily = isDailyQuota(details, message);
      const retryAfter = parseRetryDelay(details);
      await deps.onAttempt?.({ status: daily ? "quota_exceeded" : "rate_limited", latencyMs, errorMessage: message });
      if (daily) throw new AiError("quota_exceeded", "The free Gemini quota for today is exhausted. It resets at midnight Pacific time.");
      if (attempt < config.maxRetries && (retryAfter ?? 2) <= (request.interactive ? 3 : 12)) {
        await sleep((retryAfter ?? 2 * 2 ** attempt) * 1000);
        continue;
      }
      throw new AiError("rate_limited", "The AI service is busy (rate limit). Please try again shortly.", retryAfter ?? 30);
    }

    await deps.onAttempt?.({ status: "error", latencyMs, errorMessage: message });

    if (response.status === 400 && /thinking/i.test(message) && thinkingIndex < thinking.length - 1) {
      // This model does not take that thinking setting: use the next one from now on.
      thinkingChoice.set(config.model, thinkingIndex + 1);
      continue;
    }
    if (response.status === 400 && useSchema && /schema|responseJsonSchema|response_json_schema/i.test(message)) {
      // Older models may not accept JSON Schema output; retry in plain JSON mode.
      useSchema = false;
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new AiError("auth_error", "The Gemini API key was rejected. Check GEMINI_API_KEY.");
    }
    if (response.status === 404) {
      throw new AiError("model_not_found", `Model "${config.model}" is not available for this key. Set GEMINI_MODEL.`);
    }
    if (response.status >= 500 && attempt < config.maxRetries) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    throw new AiError("upstream_error", `AI service error: ${message}`);
  }
}

/** Extracts a JSON value from model text, tolerating code fences. */
export function parseModelJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.search(/[[{]/);
    const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new AiError("invalid_response", "The model returned malformed JSON.");
  }
}

export interface GeminiModelInfo {
  name: string;
  displayName: string;
}

/**
 * Lists the models this API key can call with generateContent (free metadata call,
 * not counted against generation quotas). Used to pick a valid GEMINI_MODEL.
 */
export async function listGeminiModels(config: AiConfig, fetchImpl: typeof fetch = fetch): Promise<GeminiModelInfo[]> {
  if (!config.apiKey) throw new AiError("not_configured", "GEMINI_API_KEY is not set on the server.");
  const response = await fetchImpl(`${config.baseUrl}/models?pageSize=200`, {
    headers: { "x-goog-api-key": config.apiKey },
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (response.status === 401 || response.status === 403) {
    throw new AiError("not_configured", "The Gemini API key was rejected.");
  }
  if (!response.ok) throw new AiError("upstream_error", `Listing models failed (HTTP ${response.status}).`);
  const json = (await response.json()) as { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] };
  return (json.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => ({ name: m.name.replace(/^models\//, ""), displayName: m.displayName ?? "" }))
    .filter((m) => /gemini/i.test(m.name) && !/embedding|image|tts|audio|live/i.test(m.name));
}
