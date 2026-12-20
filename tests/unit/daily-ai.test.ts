import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { summarizeDailyPassage, translateDailyWords } from "@/lib/ai/daily";
import type { UsageStore } from "@/lib/ai/generate";
import type { TypedSupabaseClient } from "@/lib/supabase/server";

const store: UsageStore = {
  countToday: async () => 0, countLastMinute: async () => 0, quotaExhaustedToday: async () => false,
  userDailyLimit: async () => null, record: async () => {},
};
const upserts: unknown[] = [];
const supabase = {
  from: () => ({
    select: () => ({ in: async () => ({ data: [] }) }),
    upsert: async (rows: unknown[]) => { upserts.push(...rows); return { error: null }; },
  }),
} as unknown as TypedSupabaseClient;

const reply = (payload: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: "STOP" }] }), { status: 200 });
const item = (index: number, extra: Record<string, unknown> = {}) => ({
  index, phrase_type: "word", translation_he: `מילה ${index}`, lemma: `w${index}`, part_of_speech: "noun",
  definition_en: "A thing.", example_en: "An example.", example_he: "דוגמה.", note: "", ...extra,
});
const words = (n: number) => Array.from({ length: n }, (_, i) => ({ surface: `w${i}`, sentence: `The w${i} is here.` }));

describe("daily words translation", () => {
  const env = { ...process.env };
  beforeEach(() => { process.env.GEMINI_API_KEY = "test"; process.env.GEMINI_STRONG_MODEL = ""; upserts.length = 0; });
  afterEach(() => { process.env = { ...env }; });

  it("keeps a whole list when one answer is too long or malformed (it used to fail with 'unexpected response')", async () => {
    let calls = 0;
    const fetch = async () => {
      calls++;
      return reply({ items: [
        item(0, { note: "x".repeat(900), definition_en: "y".repeat(500) }), // far too long: trimmed, kept
        item(1, { phrase_type: "noun" }), // not a phrase type: treated as a word
        { index: 2, translation_he: "" }, // unusable: only this word is skipped
        item(3),
      ] });
    };
    const results = await translateDailyWords(supabase, words(4), store, { fetch, sleep: async () => {} });
    expect(calls).toBe(1);
    expect(results[0]?.note).toHaveLength(300);
    expect(results[1]?.phrase_type).toBe("word");
    expect(results[2]).toBeNull();
    expect(results[3]?.translation_he).toBe("מילה 3");
    // Short answers are not stored as full translations.
    expect(upserts).toHaveLength(0);
  });

  it("asks 25 words per request, side by side; a failed request leaves only its own words untranslated", async () => {
    const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      const text = JSON.parse(String(init?.body)).contents[0].parts[0].text as string;
      if (text.includes('"""w25"""')) return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
      const n = Number(/WORDS \((\d+)\)/.exec(text)![1]);
      return reply({ items: Array.from({ length: n }, (_, i) => item(i)) });
    };
    const results = await translateDailyWords(supabase, words(30), store, { fetch, sleep: async () => {} });
    expect(results.filter(Boolean)).toHaveLength(25); // words 25-29 failed
    expect(results.slice(25).every((r) => r === null)).toBe(true);
  });

  it("fails only when every batch fails", async () => {
    const fetch = async () => new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
    await expect(translateDailyWords(supabase, words(3), store, { fetch, sleep: async () => {} })).rejects.toMatchObject({ code: "upstream_error" });
  });

  it("trims an over-long summary instead of rejecting it", async () => {
    const fetch = async () => reply({ summary_he: "א".repeat(3000) });
    const out = await summarizeDailyPassage("Some passage text.", "Book", store, { fetch, sleep: async () => {} });
    expect(out.summary_he).toHaveLength(1500);
    expect(out.phrases).toEqual([]);
  });

  it("keeps only multi-word expressions that are really in the passage", async () => {
    const passage = "She lay down on the grass. Then she gave it up at once.";
    const phrases = [
      { text: "lay down", lemma: "lie down", phrase_type: "phrasal_verb", translation_he: "נשכבה", part_of_speech: "phrasal verb", definition_en: "to rest flat" },
      { text: "Lay  down", lemma: "lie down", phrase_type: "phrasal_verb", translation_he: "נשכבה", part_of_speech: "", definition_en: "" },
      { text: "at once", lemma: "at once", phrase_type: "weird", translation_he: "מיד", part_of_speech: "idiom", definition_en: "immediately" },
      { text: "look after", lemma: "look after", phrase_type: "phrasal_verb", translation_he: "לשמור על", part_of_speech: "", definition_en: "" },
      { text: "grass", lemma: "grass", phrase_type: "phrase", translation_he: "דשא", part_of_speech: "", definition_en: "" },
      { text: "gave", translation_he: "" },
    ];
    const fetch = async () => reply({ summary_he: "סיכום", phrases });
    const out = await summarizeDailyPassage(passage, undefined, store, { fetch, sleep: async () => {} });
    expect(out.phrases.map((p) => [p.text, p.result.translation_he, p.result.phrase_type, p.result.lemma])).toEqual([
      ["lay down", "נשכבה", "phrasal_verb", "lie down"],
      ["at once", "מיד", "phrase", "at once"],
    ]);
  });
});
