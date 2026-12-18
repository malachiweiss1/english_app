import { describe, expect, it } from "vitest";
import type { Block, Section } from "@/lib/books/types";
import { buildChunk, endMark, startParagraph } from "@/lib/daily/chunk";

const p = (words: number, tag = "w"): Block => ({ type: "p", text: Array.from({ length: words }, (_, i) => `${tag}${i}`).join(" ") + "." });
const h = (text: string): Block => ({ type: "h", text, level: 2 });
const book: Section[] = [
  { index: 0, blocks: [h("Chapter 1"), p(80, "a"), p(90, "b"), p(70, "c")], hasText: true },
  { index: 1, blocks: [], hasText: false },
  { index: 2, blocks: [h("Chapter 2"), p(150, "d"), p(30, "e")], hasText: true },
];
const get = async (i: number) => book[i];

describe("daily passage", () => {
  it("takes whole paragraphs until the target, headings included", async () => {
    const c = await buildChunk(get, book.length, { section: 0, block: 0 }, 200);
    expect(c!.paragraphs.map((x) => `${x.section}:${x.block}`)).toEqual(["0:0", "0:1", "0:2", "0:3"]);
    expect(c!.words).toBe(240);
    expect(c!.end).toEqual({ section: 0, block: 3 });
  });

  it("continues into the next chapter, skipping empty sections", async () => {
    const c = await buildChunk(get, book.length, { section: 0, block: 3 }, 200);
    expect(c!.paragraphs.map((x) => `${x.section}:${x.block}`)).toEqual(["0:3", "2:0", "2:1"]);
    expect(c!.bookEnd).toBe(false);
  });

  it("stops at the end of the book", async () => {
    const c = await buildChunk(get, book.length, { section: 2, block: 2 }, 200);
    expect(c!.bookEnd).toBe(true);
    expect(c!.words).toBe(30);
    expect(await buildChunk(get, book.length, { section: 2, block: 3 }, 200)).toBeNull();
  });

  it("starts at the marked paragraph, or the next one when it was (nearly) finished", () => {
    const blocks = book[0].blocks;
    expect(startParagraph(null, blocks)).toEqual({ section: 0, block: 0 });
    expect(startParagraph({ section: 0, block: 1, char: 0, offset: 0.1 }, blocks)).toEqual({ section: 0, block: 1 });
    const last = endMark({ section: 0, block: 2 }, blocks);
    expect(startParagraph(last, blocks)).toEqual({ section: 0, block: 3 });
    // A page-level mark: the paragraph its fraction falls in.
    expect(startParagraph({ section: 0, block: 0, offset: 0.5 }, blocks)).toEqual({ section: 0, block: 2 });
  });

  it("puts the end mark on the last word of the passage", () => {
    const m = endMark({ section: 0, block: 1 }, book[0].blocks);
    expect(book[0].blocks[1].text.slice(m.char!)).toBe("a79.");
    expect(m.offset).toBeGreaterThan(0.3);
  });
});
