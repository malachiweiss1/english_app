import { describe, expect, it } from "vitest";
import { tidyTranslation, translationProblems } from "@/lib/ai/translate";
import type { TranslationResult } from "@/lib/ai/schemas";

const base: TranslationResult = {
  phrase_type: "word", translation_he: "בית", alternatives_he: [], lemma: "house", part_of_speech: "noun",
  definition_en: "", example_en: "", example_he: "", ipa: "", forms: [], note: "", word_family: [],
};

describe("translation checks", () => {
  it("accepts a clean single-word answer", () => {
    expect(translationProblems("house", base)).toEqual([]);
  });

  it("flags Russian letters in Hebrew fields and drops them as a last resort", () => {
    const bad = { ...base, alternatives_he: ["сдержал את עצמו", "שמר בבטן"], example_he: "היא кдержа צחקה" };
    expect(translationProblems("house", bad)[0]).toMatch(/another script/);
    const tidy = tidyTranslation("house", bad);
    expect(tidy.alternatives_he).toEqual(["שמר בבטן"]);
    expect(tidy.example_he).toBe("היא צחקה");
  });

  it("flags a long selection reduced to one expression, and shows it as a sentence", () => {
    const selection = "But old Johann Buddenbrook could hold in no longer";
    const partial = { ...base, phrase_type: "phrasal_verb" as const, translation_he: "התאפק", lemma: "hold in" };
    expect(translationProblems(selection, partial).join(" ")).toMatch(/WHOLE selection/);
    expect(translationProblems(selection, { ...partial, translation_he: "אבל יוהאן בודנברוק הזקן לא יכול היה להתאפק עוד" })).toEqual([]);
    expect(tidyTranslation(selection, partial)).toMatchObject({ phrase_type: "sentence", lemma: selection, word_family: [] });
    // Short idioms keep their own type.
    expect(tidyTranslation("look forward to", { ...partial, phrase_type: "phrasal_verb" }).phrase_type).toBe("phrasal_verb");
  });
});
