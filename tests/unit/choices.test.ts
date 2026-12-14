import { describe, expect, it } from "vitest";
import { buildChoices } from "@/lib/srs/choices";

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
