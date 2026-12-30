import { describe, expect, it } from "vitest";
import { phraseRanges } from "@/lib/daily/session";
import { buildChoices, sameMeaning } from "@/lib/srs/choices";

describe("multi-word expressions in a paragraph", () => {
  it("finds every occurrence, whole words only, longest first and never overlapping", () => {
    const text = "He lay down. They lay down again, and she laid down the law. Nobody lay downstairs.";
    const ranges = phraseRanges(text, ["lay down", "laid down the law", "laid down"]);
    expect(ranges.map((r) => text.slice(r.start, r.end))).toEqual(["lay down", "lay down", "laid down the law"]);
    expect(ranges[2].phrase).toBe("laid down the law");
  });

  it("matches across a line break and in any letter case", () => {
    const text = "At\nonce she ran.";
    expect(phraseRanges(text, ["at once"]).map((r) => text.slice(r.start, r.end))).toEqual(["At\nonce"]);
  });
});

describe("options with the same meaning", () => {
  const herd = { id: "1", lemma: "herd", translation_he: "עדר" };
  const flock = { id: "2", lemma: "flock", translation_he: "עדר, להקה" };
  const others = ["window", "bridge", "storm", "kitchen"].map((lemma, i) => ({ id: `o${i}`, lemma, translation_he: `מילה ${i}` }));

  it("recognises a shared meaning", () => {
    expect(sameMeaning("עדר", "עדר, להקה")).toBe(true);
    expect(sameMeaning("עֵדֶר", "עדר")).toBe(true);
    expect(sameMeaning("עדר", "גדה")).toBe(false);
  });

  it("recognises a shared meaning separated by או (JS \\b does not bound Hebrew letters)", () => {
    expect(sameMeaning("עדר או להקה", "להקה")).toBe(true);
    expect(sameMeaning("עדר או להקה", "עדר")).toBe(true);
    expect(sameMeaning("עדר, או להקה", "להקה")).toBe(true);
    expect(sameMeaning("עדר או להקה", "גדה")).toBe(false);
  });

  it("a meaning written with או never appears as a wrong option against one of its own meanings", () => {
    const herdOr = { id: "3", lemma: "herd", translation_he: "עדר או להקה" };
    const { options, correct } = buildChoices(herdOr, "en_he", [herdOr, flock, ...others], "s");
    expect(options[correct]).toBe("עדר או להקה");
    expect(options.filter((o) => o === "להקה")).toEqual([]);
    const reverse = buildChoices(flock, "he_en", [flock, herdOr, ...others], "s");
    expect(reverse.options[reverse.correct]).toBe("flock / herd");
  });

  it("asked for the English of עדר, herd and flock are one answer, never right against wrong", () => {
    for (let i = 0; i < 20; i++) {
      const { options, correct } = buildChoices(herd, "he_en", [herd, flock, ...others], `seed${i}`);
      expect(options[correct]).toBe("herd / flock");
      expect(options.filter((o) => o === "flock" || o === "herd")).toEqual([]);
      expect(options).toHaveLength(4);
    }
  });

  it("asked for the Hebrew of herd, עדר appears once", () => {
    const { options, correct } = buildChoices(herd, "en_he", [herd, flock, ...others], "s");
    expect(options[correct]).toBe("עדר");
    expect(options.filter((o) => o.includes("עדר"))).toEqual(["עדר"]);
  });
});
