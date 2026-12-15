import { describe, expect, it } from "vitest";
import { tidyKeyWords, tidyTranslation, translationProblems } from "@/lib/ai/translate";
import type { TranslationResult } from "@/lib/ai/schemas";

const base: TranslationResult = {
  phrase_type: "word", translation_he: "בית", alternatives_he: [], lemma: "house", part_of_speech: "noun",
  definition_en: "", example_en: "", example_he: "", ipa: "", forms: [], note: "", word_family: [], key_words: [],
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

  it("keeps only hard words that appear in the selection", () => {
    const kw = (word: string, he = "מילה") => ({ word, lemma: word, translation_he: he, part_of_speech: "", definition_en: "" });
    const selection = "But old Johann Buddenbrook could hold in no longer, and he laughed loudest of all.";
    const out = tidyKeyWords(selection, [kw("they"), kw("could"), kw("hold in"), kw("loudest"), kw("loudest"), kw("galoshes"), kw("laughed", "laughed")]);
    expect(out.map((k) => k.word)).toEqual(["hold in", "loudest"]);
    // A single word has no list, and a word inside another word does not count.
    expect(tidyKeyWords("loudest", [kw("loudest")])).toEqual([]);
    expect(tidyKeyWords("an unhappy end", [kw("happy")])).toEqual([]);
  });

  it("drops foreign letters from hard-word meanings", () => {
    const r = tidyTranslation("he could hold in no longer", { ...base, phrase_type: "sentence", key_words: [{ word: "hold in", lemma: "hold in", translation_he: "сдержать להתאפק", part_of_speech: "", definition_en: "" }] });
    expect(r.key_words[0].translation_he).toBe("להתאפק");
  });
});
