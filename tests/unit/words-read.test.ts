import { describe, expect, it } from "vitest";
import { wordsBetween, wordsUpTo } from "@/lib/books/words";

const sections = [
  [{ type: "p" as const, text: "One two three four." }, { type: "p" as const, text: "Five six seven eight." }],
  [{ type: "p" as const, text: "Nine ten eleven twelve thirteen." }],
];
const get = (s: number) => sections[s];

describe("words read between marks", () => {
  it("counts words up to a marked word", () => {
    expect(wordsUpTo(sections[0], { block: 1, char: 5, offset: 0 })).toBe(5); // before "six"
    expect(wordsUpTo(sections[0], { block: 0, offset: 0.5 })).toBe(4); // page-level mark
  });

  it("counts forward moves within and across sections", () => {
    expect(wordsBetween({ section: 0, block: 0, char: 0, offset: 0 }, { section: 0, block: 1, char: 5, offset: 0.6 }, get)).toBe(5);
    expect(wordsBetween({ section: 0, block: 1, char: 5, offset: 0.6 }, { section: 1, block: 0, char: 9, offset: 0.4 }, get)).toBe(5);
  });

  it("counts nothing when moving back, and gives up when a section is not loaded", () => {
    expect(wordsBetween({ section: 1, block: 0, char: 0, offset: 0 }, { section: 0, block: 0, char: 0, offset: 0 }, get)).toBe(0);
    expect(wordsBetween({ section: 0, block: 0, char: 0, offset: 0 }, { section: 2, block: 0, char: 0, offset: 0 }, get)).toBeNull();
  });
});
