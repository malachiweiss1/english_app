import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { callGemini, parseModelJson, sanitizeSchema, thinkingOptions } from "@/lib/ai/gemini";
import { generateStructured, getAiStatus, type UsageEntry, type UsageStore } from "@/lib/ai/generate";
import { AiError } from "@/lib/ai/errors";
import type { AiConfig } from "@/lib/ai/config";
import { translationCacheKey, validateTranslateInput } from "@/lib/ai/translate";
import { inconsistentCorrections, sameAnswer, wordCount } from "@/lib/ai/exercises";

const config: AiConfig = {
  apiKey: "test-key", model: "gemini-test", strongModel: "", baseUrl: "https://example.test/v1beta",
  dailyRequestLimit: 5, requestsPerMinute: 3, timeoutMs: 5000, maxRetries: 2,
};

function memoryStore(init: Partial<{ today: number; minute: number; exhausted: boolean; userLimit: number | null }> = {}) {
  const records: UsageEntry[] = [];
  const state = { today: 0, minute: 0, exhausted: false, userLimit: null as number | null, ...init };
  const store: UsageStore = {
    countToday: async () => state.today + records.filter((r) => r.status !== "invalid_response").length,
    countLastMinute: async () => state.minute,
    quotaExhaustedToday: async (model?: string) =>
      state.exhausted || records.some((r) => r.status === "quota_exceeded" && (!model || r.model === model)),
    userDailyLimit: async () => state.userLimit,
    record: async (e) => { records.push(e); },
  };
  return { store, records, state };
}

const ok = (payload: unknown) => new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34 },
}), { status: 200 });

const quota = (perDay: boolean, retryDelay = "5s") => new Response(JSON.stringify({
  error: {
    code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded",
    details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: perDay ? "GenerateRequestsPerDayPerProjectPerModel-FreeTier" : "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay },
    ],
  },
}), { status: 429 });

const schema = z.object({ answer: z.string() });
const noSleep = async () => {};

describe("callGemini", () => {
  it("sends the key in a header (never the URL) and requests JSON output", async () => {
    const fetchMock = vi.fn(async () => ok({ answer: "x" }));
    await callGemini(config, { system: "sys", messages: [{ role: "user", text: "hi" }], jsonSchema: { type: "object" } }, { fetch: fetchMock, sleep: noSleep });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/v1beta/models/gemini-test:generateContent");
    expect(url).not.toContain("test-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.systemInstruction.parts[0].text).toBe("sys");
  });

  it("fails fast without an API key", async () => {
    await expect(callGemini({ ...config, apiKey: undefined }, { system: "", messages: [] })).rejects.toMatchObject({ code: "not_configured" });
  });

  it("retries short per-minute rate limits, then succeeds", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(quota(false, "1s")).mockResolvedValueOnce(ok({ answer: "x" }));
    const sleep = vi.fn(noSleep);
    const result = await callGemini(config, { system: "", messages: [] }, { fetch: fetchMock, sleep });
    expect(result.attempts).toBe(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it("does not retry when the daily free quota is exhausted", async () => {
    const fetchMock = vi.fn(async () => quota(true));
    const attempts: string[] = [];
    await expect(callGemini(config, { system: "", messages: [] }, { fetch: fetchMock, sleep: noSleep, onAttempt: (a) => { attempts.push(a.status); } }))
      .rejects.toMatchObject({ code: "quota_exceeded" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(attempts).toEqual(["quota_exceeded"]);
  });

  it("retries server errors with backoff and gives up after maxRetries", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 503 }));
    await expect(callGemini(config, { system: "", messages: [] }, { fetch: fetchMock, sleep: noSleep })).rejects.toMatchObject({ code: "upstream_error" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("maps 404 to model_not_found and 403 to auth_error", async () => {
    await expect(callGemini(config, { system: "", messages: [] }, { fetch: async () => new Response("{}", { status: 404 }), sleep: noSleep }))
      .rejects.toMatchObject({ code: "model_not_found" });
    await expect(callGemini(config, { system: "", messages: [] }, { fetch: async () => new Response("{}", { status: 403 }), sleep: noSleep }))
      .rejects.toMatchObject({ code: "auth_error" });
  });

  it("falls back to plain JSON mode if the model rejects JSON Schema", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Unknown name \"responseJsonSchema\"" } }), { status: 400 }))
      .mockResolvedValueOnce(ok({ answer: "x" }));
    await callGemini(config, { system: "", messages: [], jsonSchema: { type: "object" } }, { fetch: fetchMock, sleep: noSleep });
    const secondBody = JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string);
    expect(secondBody.generationConfig.responseJsonSchema).toBeUndefined();
    expect(secondBody.generationConfig.responseMimeType).toBe("application/json");
  });
});

describe("thinking (speed)", () => {
  const bodyOf = (fetchMock: ReturnType<typeof vi.fn>, i: number) => JSON.parse((fetchMock.mock.calls[i] as [string, RequestInit])[1].body as string);

  it("turns thinking off or to its minimum for every model family", () => {
    expect(thinkingOptions("gemini-2.5-flash-lite")[0]).toEqual({ thinkingBudget: 0 });
    expect(thinkingOptions("gemini-2.5-pro")[0]).toEqual({ thinkingBudget: 128 });
    expect(thinkingOptions("gemini-flash-latest")[0]).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingOptions("gemini-3-flash-preview")[0]).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingOptions("gemini-3-pro-preview")[0]).toEqual({ thinkingLevel: "low" });
    expect(thinkingOptions("gemma-3-27b-it")).toEqual([undefined]);
  });

  it("moves to the next thinking setting when a model rejects one, and remembers it", async () => {
    const model = { ...config, model: "gemini-flash-latest" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Thinking level MINIMAL is not supported for this model." } }), { status: 400 }))
      .mockImplementation(async () => ok({ answer: "x" }));
    await callGemini(model, { system: "", messages: [] }, { fetch: fetchMock, sleep: noSleep });
    expect(bodyOf(fetchMock, 0).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "minimal" });
    expect(bodyOf(fetchMock, 1).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
    await callGemini(model, { system: "", messages: [] }, { fetch: fetchMock, sleep: noSleep });
    expect(bodyOf(fetchMock, 2).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
  });

  it("does not repeat a timed-out request while the reader waits", async () => {
    const timeout = vi.fn(async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); });
    await expect(callGemini(config, { system: "", messages: [], interactive: true }, { fetch: timeout, sleep: noSleep })).rejects.toMatchObject({ code: "timeout" });
    expect(timeout).toHaveBeenCalledTimes(1);
    const background = vi.fn(async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); });
    await expect(callGemini(config, { system: "", messages: [] }, { fetch: background, sleep: noSleep })).rejects.toMatchObject({ code: "timeout" });
    expect(background).toHaveBeenCalledTimes(3);
  });

  it("switches from a slow strong model to the main model at once", async () => {
    const { store } = memoryStore({ minute: 0 });
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      urls.push(String(url));
      if (String(url).includes("gemini-strong")) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      return ok({ answer: "ok" });
    });
    const result = await generateStructured({
      feature: "translate", system: "s", messages: [], schema, store, config: { ...config, requestsPerMinute: 10, strongModel: "gemini-strong" },
      preferStrong: true, interactive: true, deps: { fetch: fetchMock, sleep: noSleep },
    });
    expect(result.model).toBe("gemini-test");
    expect(urls.filter((u) => u.includes("gemini-strong"))).toHaveLength(1);
  });
});

describe("generateStructured", () => {
  it("validates output against the schema and records usage", async () => {
    const { store, records } = memoryStore();
    const { data } = await generateStructured({
      feature: "translate", system: "s", messages: [{ role: "user", text: "u" }], schema, store, config,
      deps: { fetch: async () => ok({ answer: "שלום" }), sleep: noSleep },
    });
    expect(data).toEqual({ answer: "שלום" });
    expect(records).toEqual([expect.objectContaining({ feature: "translate", status: "ok", inputTokens: 12, outputTokens: 34 })]);
  });

  it("retries once on schema-invalid output, then fails with invalid_response", async () => {
    const { store, records } = memoryStore();
    const fetchMock = vi.fn(async () => ok({ wrong: true }));
    await expect(generateStructured({ feature: "chat", system: "s", messages: [], schema, store, config, deps: { fetch: fetchMock, sleep: noSleep } }))
      .rejects.toMatchObject({ code: "invalid_response" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(records.filter((r) => r.status === "invalid_response")).toHaveLength(2);
  });

  it("enforces the application daily limit without calling the API", async () => {
    const { store } = memoryStore({ today: 5 });
    const fetchMock = vi.fn();
    await expect(generateStructured({ feature: "chat", system: "s", messages: [], schema, store, config, deps: { fetch: fetchMock } }))
      .rejects.toMatchObject({ code: "daily_limit" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("respects a lower per-user limit from settings", async () => {
    const { store } = memoryStore({ today: 2, userLimit: 2 });
    await expect(generateStructured({ feature: "chat", system: "s", messages: [], schema, store, config, deps: { fetch: vi.fn() } }))
      .rejects.toMatchObject({ code: "daily_limit" });
  });

  it("stops calling the API for the rest of the day after a quota-exhausted response", async () => {
    const { store } = memoryStore();
    const fetchMock = vi.fn(async () => quota(true));
    await expect(generateStructured({ feature: "translate", system: "s", messages: [], schema, store, config, deps: { fetch: fetchMock, sleep: noSleep } }))
      .rejects.toMatchObject({ code: "quota_exceeded" });
    await expect(generateStructured({ feature: "translate", system: "s", messages: [], schema, store, config, deps: { fetch: fetchMock, sleep: noSleep } }))
      .rejects.toMatchObject({ code: "quota_exceeded" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const status = await getAiStatus(store, config);
    expect(status.available).toBe(false);
  });

  it("tries the strong model first and falls back to the main free model when it is unavailable", async () => {
    const { store, records } = memoryStore();
    const strong = { ...config, strongModel: "gemini-strong" };
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      urls.push(String(url));
      return String(url).includes("gemini-strong") ? quota(true) : ok({ answer: "ok" });
    });
    const first = await generateStructured({ feature: "translate", system: "s", messages: [], schema, store, config: strong, preferStrong: true, deps: { fetch: fetchMock, sleep: noSleep } });
    expect(first.model).toBe("gemini-test");
    // The strong model's quota is out for today: it is skipped without a call, the main model still works.
    const second = await generateStructured({ feature: "translate", system: "s", messages: [], schema, store, config: strong, preferStrong: true, deps: { fetch: fetchMock, sleep: noSleep } });
    expect(second.model).toBe("gemini-test");
    expect(urls.filter((u) => u.includes("gemini-strong"))).toHaveLength(1);
    expect((await getAiStatus(store, strong)).available).toBe(true);
    expect(records.find((r) => r.status === "quota_exceeded")?.model).toBe("gemini-strong");
  });

  it("uses the strong model when it answers", async () => {
    const { store } = memoryStore();
    const result = await generateStructured({
      feature: "translate", system: "s", messages: [], schema, store, config: { ...config, strongModel: "gemini-strong" }, preferStrong: true,
      deps: { fetch: async () => ok({ answer: "ok" }), sleep: noSleep },
    });
    expect(result.model).toBe("gemini-strong");
  });

  it("applies the per-minute limit", async () => {
    const { store } = memoryStore({ minute: 3 });
    await expect(generateStructured({ feature: "chat", system: "s", messages: [], schema, store, config, deps: { fetch: vi.fn() } }))
      .rejects.toMatchObject({ code: "rate_limited", retryAfterSeconds: 60 });
  });
});

describe("helpers", () => {
  it("parses JSON wrapped in code fences", () => {
    expect(parseModelJson("```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(() => parseModelJson("not json")).toThrow(AiError);
  });

  it("removes unsupported JSON Schema keywords", () => {
    expect(sanitizeSchema({ $schema: "x", type: "object", additionalProperties: false, properties: { a: { type: "string", default: "" } } }))
      .toEqual({ type: "object", properties: { a: { type: "string" } } });
  });

  it("builds context-aware translation cache keys", () => {
    const a = translationCacheKey("bank", "She sat on the bank of the river.");
    const b = translationCacheKey("bank", "He went to the bank to get money.");
    const c = translationCacheKey(" Bank, ", "She  sat on the bank of the river.");
    expect(a).toHaveLength(64);
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });

  it("validates translation input", () => {
    expect(validateTranslateInput({ selection: "“Hello,”", sentence: "" })).toEqual({ selection: "Hello", sentence: "Hello", before: "" });
    expect(() => validateTranslateInput({ selection: "...", sentence: "x" })).toThrow();
    expect(() => validateTranslateInput({ selection: "a".repeat(700), sentence: "x" })).toThrow(/too long/);
  });

  it("compares answers leniently", () => {
    expect(sameAnswer("She has been here.", "she has been here")).toBe(true);
    expect(sameAnswer("  “Hello”  ", '"hello"')).toBe(true);
    expect(sameAnswer("She was here", "She is here")).toBe(false);
    expect(wordCount(" one two  three ")).toBe(3);
  });
});

describe("inconsistentCorrections", () => {
  const mistake = (correct: string) => ({ category: "article" as const, description: "", wrong: "", correct });
  it("flags a corrected sentence that drops a listed correction", () => {
    expect(inconsistentCorrections({
      corrected: "We will travel to Europe in the summer",
      mistakes: [mistake("travel to Europe"), mistake("next summer")],
    })).toEqual(["next summer"]);
  });
  it("accepts consistent corrections regardless of case and punctuation", () => {
    expect(inconsistentCorrections({
      corrected: "We will travel to Europe next summer.",
      mistakes: [mistake("Travel to Europe"), mistake("next summer")],
    })).toEqual([]);
    expect(inconsistentCorrections({ corrected: "", mistakes: [mistake("x")] })).toEqual([]);
  });
  it("matches whole words only", () => {
    expect(inconsistentCorrections({ corrected: "I went home", mistakes: [mistake("wen")] })).toEqual(["wen"]);
  });
});
