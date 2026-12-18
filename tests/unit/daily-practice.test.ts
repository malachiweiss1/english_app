import { describe, expect, it } from "vitest";
import { blankOut, buildDailyQuestions, type DailyWord } from "@/lib/daily/practice";

const w = (surface: string, he: string, sentence: string): DailyWord => ({ key: surface, surface, sentence, lemma: surface, translation_he: he });
const words = [
  w("bank", "גדה", "She walked down to the bank of the river."),
  w("ephemeral", "חולף", "Fame is ephemeral."),
  w("resilient", "עמיד", "The resilient tree survived."),
];

describe("daily practice", () => {
  it("asks every meaning first, then every word in its sentence", () => {
    const q = buildDailyQuestions(words, "2026-12-18");
    expect(q.map((x) => x.kind)).toEqual(["meaning", "meaning", "meaning", "cloze", "cloze", "cloze"]);
    for (const x of q) {
      expect(x.options).toHaveLength(4);
      expect(new Set(x.options).size).toBe(4);
      expect(x.options[x.correct]).toBe(x.kind === "meaning" ? x.word.translation_he : x.word.surface.toLowerCase());
    }
    // The same day gives the same questions.
    expect(buildDailyQuestions(words, "2026-12-18")).toEqual(q);
  });

  it("blanks the whole word only", () => {
    expect(blankOut("The banker went to the bank.", "bank")).toEqual({ before: "The banker went to the ", after: "." });
    expect(blankOut("Nothing here.", "bank")).toBeNull();
  });
});
