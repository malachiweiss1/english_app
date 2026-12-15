// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { addPassage, listPassages, passageAt, passageKeysBySection, removePassage } from "@/lib/reader/translated-passages";

describe("translated passages", () => {
  beforeEach(() => localStorage.clear());

  it("stores passages per book, replacing overlapping ones", () => {
    addPassage("b1", { section: 0, block: 2, start: 10, end: 40 });
    addPassage("b1", { section: 0, block: 2, start: 30, end: 60 });
    addPassage("b1", { section: 1, block: 0, start: 0, end: 5 });
    expect(listPassages("b1")).toEqual([{ section: 0, block: 2, start: 30, end: 60 }, { section: 1, block: 0, start: 0, end: 5 }]);
    expect(listPassages("b2")).toEqual([]);
  });

  it("finds the passage under a tapped word and removes it", () => {
    const list = addPassage("b1", { section: 0, block: 2, start: 10, end: 40 });
    expect(passageAt(list, 0, 2, 25)).toEqual({ section: 0, block: 2, start: 10, end: 40 });
    expect(passageAt(list, 0, 2, 40)).toBeUndefined();
    expect(removePassage("b1", { section: 0, block: 2, start: 12, end: 13 })).toEqual([]);
  });

  it("groups passages by section and paragraph", () => {
    const keys = passageKeysBySection([
      { section: 0, block: 1, start: 0, end: 9 }, { section: 0, block: 1, start: 20, end: 30 }, { section: 2, block: 0, start: 3, end: 8 },
    ]);
    expect(keys.get(0)).toEqual({ 1: "0-9,20-30" });
    expect(keys.get(2)).toEqual({ 0: "3-8" });
  });
});
