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

  it("asks the meaning once when the same word was tapped at two places", () => {
    const tappedTwice: DailyWord[] = [
      { key: "0:0:0", surface: "hang", sentence: "They hang out here.", lemma: "hang", translation_he: "לתלות", vocabulary_id: "v1" },
      { key: "0:1:5", surface: "hang", sentence: "Pictures hang on the wall.", lemma: "hang", translation_he: "לתלות", vocabulary_id: "v1" },
    ];
    const q = buildDailyQuestions(tappedTwice, "seed");
    expect(q.filter((x) => x.kind === "meaning")).toHaveLength(1);
    // Each tapped sentence still gets its own cloze question.
    expect(q.filter((x) => x.kind === "cloze")).toHaveLength(2);
  });

  it("blanks the whole word only", () => {
    expect(blankOut("The banker went to the bank.", "bank")).toEqual({ before: "The banker went to the ", after: "." });
    expect(blankOut("Nothing here.", "bank")).toBeNull();
  });
});

describe("mergeQuizResult", () => {
  it("a round of the missed questions completes the quiz to 100%", async () => {
    const { mergeQuizResult } = await import("@/lib/daily/practice");
    const before = { total: 58, correct: 56, missed: ["a", "b"] };
    expect(mergeQuizResult(before, { total: 2, correct: 2, missed: [] }, 58, true)).toEqual({ total: 58, correct: 58, missed: [] });
    expect(mergeQuizResult(before, { total: 2, correct: 1, missed: ["b"] }, 58, true)).toEqual({ total: 58, correct: 57, missed: ["b"] });
  });
  it("doing the whole quiz again never loses what was right before", async () => {
    const { mergeQuizResult } = await import("@/lib/daily/practice");
    const before = { total: 58, correct: 56, missed: ["a", "b"] };
    expect(mergeQuizResult(before, { total: 58, correct: 58, missed: [] }, 58, false)).toEqual({ total: 58, correct: 58, missed: [] });
    // A new mistake on a question already right does not count; one still missed does.
    expect(mergeQuizResult(before, { total: 58, correct: 56, missed: ["a", "z"] }, 58, false)).toEqual({ total: 58, correct: 57, missed: ["a"] });
    // An old result without the list of missed questions: the new round decides.
    expect(mergeQuizResult({ total: 58, correct: 56 }, { total: 58, correct: 58, missed: [] }, 58, false)).toEqual({ total: 58, correct: 58, missed: [] });
  });
});
