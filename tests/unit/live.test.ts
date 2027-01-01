import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildLiveSetup, getLiveConfig, mintLiveToken, summarizeConversation } from "@/lib/ai/live";
import type { UsageEntry, UsageStore } from "@/lib/ai/generate";
import { TranscriptBuilder } from "@/lib/live/transcript";
import { isNearBottom } from "@/lib/live/scroll";
import { base64ToBytes, bytesToBase64, downsampleToRate, floatToPcm16, pcm16ToFloat } from "@/lib/live/audio";

function memoryStore() {
  const records: UsageEntry[] = [];
  const store: UsageStore = {
    countToday: async () => records.filter((r) => r.status !== "invalid_response").length,
    countLastMinute: async () => 0,
    quotaExhaustedToday: async () => false,
    userDailyLimit: async () => null,
    record: async (e) => { records.push(e); },
  };
  return { store, records };
}

describe("TranscriptBuilder", () => {
  it("folds fragments of one speaker into a single turn", () => {
    const b = new TranscriptBuilder();
    b.addUserText("Hello, ");
    b.addUserText("how are you?");
    b.addModelText("I am fine. ");
    b.addModelText("And you?");
    b.addUserText("Good.");
    expect(b.list()).toEqual([
      { role: "user", text: "Hello, how are you?" },
      { role: "model", text: "I am fine. And you?" },
      { role: "user", text: "Good." },
    ]);
  });

  it("drops empty turns", () => {
    const b = new TranscriptBuilder();
    b.addUserText("   ");
    b.addModelText("");
    expect(b.list()).toEqual([]);
  });
});

describe("live audio helpers", () => {
  it("downsamples by averaging", () => {
    const out = downsampleToRate(new Float32Array([0, 1, 0, -1]), 48000, 24000);
    expect([...out]).toEqual([0.5, -0.5]);
  });

  it("keeps the buffer when the rate already fits", () => {
    const input = new Float32Array([0.25, -0.25]);
    expect(downsampleToRate(input, 16000, 16000)).toBe(input);
  });

  it("round-trips float → PCM16 → float and base64", () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const pcm = floatToPcm16(samples);
    expect(pcm.length).toBe(10);
    const back = pcm16ToFloat(pcm);
    expect(back[1]).toBeCloseTo(0.5, 2);
    expect(back[2]).toBeCloseTo(-0.5, 2);
    expect(base64ToBytes(bytesToBase64(pcm))).toEqual(pcm);
  });

  it("clamps out-of-range samples", () => {
    const pcm = floatToPcm16(new Float32Array([2, -2]));
    const back = pcm16ToFloat(pcm);
    expect(back[0]).toBeCloseTo(1, 2);
    expect(back[1]).toBeCloseTo(-1, 2);
  });
});

describe("live session setup", () => {
  it("locks an audio-only setup with transcriptions and the scenario prompt into the token", () => {
    const setup = buildLiveSetup("job_interview", getLiveConfig());
    expect(setup.model).toBe("models/gemini-live-1");
    const generation = setup.generationConfig as { responseModalities: string[]; speechConfig: { languageCode: string } };
    expect(generation.responseModalities).toEqual(["AUDIO"]);
    expect(generation.speechConfig.languageCode).toBe("en-US");
    expect(setup.inputAudioTranscription).toEqual({});
    expect(setup.outputAudioTranscription).toEqual({});
    const system = (setup.systemInstruction as { parts: { text: string }[] }).parts[0].text;
    expect(system).toContain("job interview");
    expect(system).toContain("10 minutes");
  });
});

describe("mintLiveToken", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_API_BASE_URL = "https://example.test/v1beta";
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("mints a single-use token with the setup locked in and returns the constrained ws URL", async () => {
    const { store, records } = memoryStore();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ name: "auth_tokens/abc123" }), { status: 200 }));
    const token = await mintLiveToken(store, "travel", { fetch: fetchMock as unknown as typeof fetch });
    expect(token.model).toBe("gemini-live-1");
    expect(token.wsUrl).toContain("BidiGenerateContentConstrained");
    expect(token.wsUrl).toContain(encodeURIComponent("auth_tokens/abc123"));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/v1beta/auth_tokens");
    expect(url).not.toContain("test-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    const body = JSON.parse(init.body as string) as { uses: number; bidiGenerateContentSetup: { model: string } };
    expect(body.uses).toBe(1);
    expect(body.bidiGenerateContentSetup.model).toBe("models/gemini-live-1");
    expect(records).toHaveLength(1);
    expect(records[0].status).toBe("ok");
  });

  it("fails fast without an API key", async () => {
    delete process.env.GEMINI_API_KEY;
    const { store } = memoryStore();
    await expect(mintLiveToken(store, "free")).rejects.toMatchObject({ code: "not_configured" });
  });

  it("maps a daily-quota 429 to quota_exceeded", async () => {
    const { store } = memoryStore();
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 429, message: "Quota exceeded for requests per day" } }),
      { status: 429 },
    ));
    await expect(mintLiveToken(store, "free", { fetch: fetchMock as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: "quota_exceeded" });
  });
});

describe("summarizeConversation", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_API_BASE_URL = "https://example.test/v1beta";
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("returns null without a model call when the learner barely spoke", async () => {
    const { store } = memoryStore();
    const fetchMock = vi.fn();
    const summary = await summarizeConversation(
      store,
      { scenario: "free", mode: "voice", durationSeconds: 5, transcript: [{ role: "user", text: "Hi." }] },
      { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {} },
    );
    expect(summary).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps only corrections that quote the learner", async () => {
    const { store } = memoryStore();
    const payload = {
      summary_he: "הייתה שיחה טובה.",
      mistakes: [
        { original: "I goes", corrected: "I go", explanation: "גוף שלישי.", category: "agreement" },
        { original: "he don't", corrected: "he doesn't", explanation: "לא נאמר.", category: "agreement" },
      ],
      vocabulary: [{ word: "yesterday", meaning_he: "אתמול", example: "I went there yesterday." }],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 },
    }), { status: 200 }));
    const summary = await summarizeConversation(
      store,
      {
        scenario: "free", mode: "voice", durationSeconds: 300,
        transcript: [
          { role: "model", text: "Tell me about yesterday." },
          { role: "user", text: "I goes to the park yesterday and it was fun." },
        ],
      },
      { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {} },
    );
    expect(summary?.mistakes).toHaveLength(1);
    expect(summary?.mistakes[0].original).toBe("I goes");
    expect(summary?.vocabulary).toHaveLength(1);
  });
});

describe("isNearBottom (transcript auto-scroll)", () => {
  it("is true when the content does not overflow the container", () => {
    expect(isNearBottom({ scrollTop: 0, scrollHeight: 300, clientHeight: 400 })).toBe(true);
  });

  it("is true when scrolled exactly to the bottom", () => {
    expect(isNearBottom({ scrollTop: 600, scrollHeight: 1000, clientHeight: 400 })).toBe(true);
  });

  it("is true within the near-bottom threshold", () => {
    expect(isNearBottom({ scrollTop: 550, scrollHeight: 1000, clientHeight: 400 })).toBe(true);
  });

  it("is false when the user scrolled up to re-read", () => {
    expect(isNearBottom({ scrollTop: 100, scrollHeight: 1000, clientHeight: 400 })).toBe(false);
  });

  it("respects a custom threshold", () => {
    expect(isNearBottom({ scrollTop: 550, scrollHeight: 1000, clientHeight: 400 }, 10)).toBe(false);
  });
});
