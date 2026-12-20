import { describe, expect, it } from "vitest";
import { buildChoices, cardPair, shortOption } from "@/lib/srs/choices";

const target = { id: "a", lemma: "river", translation_he: "נהר" };
const pool = [
  target,
  { id: "b", lemma: "garden", translation_he: "גן" },
  { id: "c", lemma: "brook", translation_he: "נָהָר" }, // same meaning with niqqud: never a wrong option
  { id: "d", lemma: "house", translation_he: "בית" },
];

describe("buildChoices", () => {
  it("returns four distinct options with the correct one marked", () => {
    const { options, correct } = buildChoices(target, "en_he", pool, "seed");
    expect(options).toHaveLength(4);
    expect(new Set(options).size).toBe(4);
    expect(options[correct]).toBe("נהר");
    expect(options).not.toContain("נָהָר");
  });

  it("uses English words for Hebrew → English cards and fills up with common words", () => {
    const { options, correct } = buildChoices(target, "he_en", [target], "x");
    expect(options).toHaveLength(4);
    expect(options[correct]).toBe("river");
  });

  it("is stable for the same seed", () => {
    expect(buildChoices(target, "en_he", pool, "s1")).toEqual(buildChoices(target, "en_he", pool, "s1"));
  });
});

describe("cardPair and shortOption", () => {
  it("uses the base form's own Hebrew when the word family has it", () => {
    const w = { id: "x", word: "cushions", lemma: "cushion", translation_he: "כריות", word_family: [{ form: "cushion", label_he: "יחיד", translation_he: "כרית", kind: "inflection" }] };
    expect(cardPair(w)).toEqual({ en: "cushion", he: "כרית" });
  });
  it("falls back to the form met in the book so the pair always matches", () => {
    expect(cardPair({ id: "x", word: "cushions", lemma: "cushion", translation_he: "כריות", word_family: [] })).toEqual({ en: "cushions", he: "כריות" });
    expect(cardPair({ id: "y", word: "River", lemma: "river", translation_he: "נהר" })).toEqual({ en: "river", he: "נהר" });
  });
  it("drops parenthetical explanations", () => {
    expect(shortOption("קטכיזם (ספר לימוד הדת)")).toBe("קטכיזם");
    expect(shortOption("(רק הסבר)")).toBe("(רק הסבר)");
  });
});


describe("cardPair for an expression saved from one word", () => {
  it("asks the expression, not the single word", async () => {
    const { cardPair } = await import("@/lib/srs/choices");
    expect(cardPair({ id: "1", word: "dry", lemma: "dry goods", translation_he: "מוצרי טקסטיל" })).toEqual({ en: "dry goods", he: "מוצרי טקסטיל" });
  });
});
