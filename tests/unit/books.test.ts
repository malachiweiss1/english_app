import { describe, expect, it } from "vitest";
import { decodeText, isHeadingLine, parseTxt } from "@/lib/books/txt";
import { itemsToLines, linesToBlocks } from "@/lib/books/pdf";
import { htmlToBlocks } from "@/lib/books/epub";
import { fractionInSection, locateProgress, normalizeWeights, progressFor, titleFromFilename } from "@/lib/books/types";
import { ActiveTimeCounter, IDLE_TIMEOUT_MS } from "@/lib/reader/active-time";
import { parseLocation, pickLatestPosition, type StoredPosition } from "@/lib/reader/position";

describe("TXT parsing", () => {
  it("strips Project Gutenberg boilerplate and reads metadata", () => {
    const raw = [
      "The Project Gutenberg eBook of Sample", "", "Title: Sample Book", "", "Author: Jane Doe", "",
      "*** START OF THE PROJECT GUTENBERG EBOOK SAMPLE ***", "", "CHAPTER I", "",
      "It was a quiet morning by the river. ".repeat(10), "", "CHAPTER II", "", "The second chapter starts here. ".repeat(10), "",
      "*** END OF THE PROJECT GUTENBERG EBOOK SAMPLE ***", "License text that must not appear.",
    ].join("\r\n");
    const parsed = parseTxt(raw);
    expect(parsed.title).toBe("Sample Book");
    expect(parsed.author).toBe("Jane Doe");
    expect(parsed.sections).toHaveLength(2);
    expect(parsed.sections[0].title).toBe("CHAPTER I");
    const all = parsed.sections.flatMap((s) => s.blocks.map((b) => b.text)).join(" ");
    expect(all).not.toContain("License text");
    expect(all).not.toContain("START OF THE PROJECT");
  });

  it("joins hard-wrapped lines and repairs end-of-line hyphenation", () => {
    const parsed = parseTxt("The weather was won-\nderful and the\nsky was blue.\n\nSecond paragraph.");
    const blocks = parsed.sections[0].blocks;
    expect(blocks[0].text).toBe("The weather was wonderful and the sky was blue.");
    expect(blocks[1].text).toBe("Second paragraph.");
  });

  it("recognises chapter headings strictly", () => {
    expect(isHeadingLine("CHAPTER XII")).toBe(true);
    expect(isHeadingLine("Chapter 3")).toBe(true);
    expect(isHeadingLine("I went home.")).toBe(false);
    expect(isHeadingLine("He said hello to her, and she smiled.")).toBe(false);
  });

  it("decodes UTF-8 and falls back to Windows-1252", () => {
    expect(decodeText(new TextEncoder().encode("café — “quotes”").buffer)).toBe("café — “quotes”");
    const latin = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x68, 0x69, 0x94]);
    expect(decodeText(latin.buffer)).toBe("café “hi”");
  });
});

describe("PDF text reconstruction", () => {
  const item = (str: string, x: number, y: number, h = 12, hasEOL = false) => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * 6, height: h, hasEOL });

  it("groups items into lines and paragraphs, removes page numbers and de-hyphenates", () => {
    const lines = itemsToLines([
      item("Chapter One", 72, 780, 20, true),
      item("The house stood by the river and every morn-", 72, 740, 12, true),
      item("ing the girl walked to the bank.", 72, 726, 12, true),
      item("   She liked", 90, 712, 12),
      item("the water.", 160, 712, 12, true),
      item("A new paragraph after a gap.", 72, 670, 12, true),
      item("17", 290, 40, 10, true),
    ]);
    expect(lines.map((l) => l.text)).toContain("She liked the water.");
    const blocks = linesToBlocks(lines);
    expect(blocks[0]).toEqual({ type: "h", text: "Chapter One", level: 2 });
    expect(blocks[1].text).toBe("The house stood by the river and every morning the girl walked to the bank.");
    expect(blocks[2].text).toBe("She liked the water.");
    expect(blocks[3].text).toBe("A new paragraph after a gap.");
    expect(blocks.some((b) => b.text === "17")).toBe(false);
  });
});

describe("EPUB HTML to blocks", () => {
  it("keeps headings, paragraphs and quotes and drops scripts", () => {
    const doc = new DOMParser().parseFromString(
      "<html><body><h1>Title</h1><p>First <em>para</em>.</p><script>alert(1)</script><blockquote><p>A quote.</p></blockquote><div>Loose text in a div.</div></body></html>",
      "text/html",
    );
    const blocks = htmlToBlocks(doc);
    expect(blocks[0]).toMatchObject({ type: "h", text: "Title" });
    expect(blocks.map((b) => b.text)).toContain("First para.");
    expect(blocks.map((b) => b.text).join(" ")).not.toContain("alert");
    expect(blocks.find((b) => b.text === "A quote.")?.type).toBe("quote");
    expect(blocks.map((b) => b.text)).toContain("Loose text in a div.");
  });
});

describe("progress mapping", () => {
  it("round-trips between section offsets and global progress", () => {
    const w = normalizeWeights([100, 300, 600]);
    expect(progressFor(w, 0, 0)).toBe(0);
    expect(progressFor(w, 1, 0.5)).toBeCloseTo(0.25);
    expect(progressFor(w, 2, 1)).toBeCloseTo(1);
    expect(locateProgress(w, 0.25)).toEqual({ section: 1, offset: 0.5 });
    expect(locateProgress(w, 1).section).toBe(2);
    expect(normalizeWeights([0, 0])).toEqual([0.5, 0.5]);
    expect(titleFromFilename("my_book.v2.pdf")).toBe("my book.v2");
  });
});

describe("active reading time", () => {
  it("counts only visible, focused time with recent interaction", () => {
    const c = new ActiveTimeCounter(0);
    expect(c.drainSeconds(30_000)).toBe(30);
    // No interaction: credit stops at the idle timeout.
    expect(c.drainSeconds(10 * 60_000)).toBe(IDLE_TIMEOUT_MS / 1000 - 30);
    c.interact(10 * 60_000);
    c.setVisible(false, 10 * 60_000 + 5_000);
    expect(c.drainSeconds(20 * 60_000)).toBe(5);
    c.setVisible(true, 20 * 60_000);
    c.setFocused(false, 20 * 60_000 + 2_000);
    expect(c.drainSeconds(25 * 60_000)).toBe(2);
  });

  it("keeps sub-second remainders between drains", () => {
    const c = new ActiveTimeCounter(0);
    expect(c.drainSeconds(1_500)).toBe(1);
    expect(c.drainSeconds(2_000)).toBe(1);
  });
});

describe("reading positions", () => {
  const pos = (section: number, updatedAt: string): StoredPosition => ({ location: { section, block: 0, offset: 0 }, progress: 0, mode: "text", updatedAt });

  it("picks the most recently saved position across devices", () => {
    const local = pos(1, "2026-01-01T10:00:00Z");
    const remote = pos(5, "2026-01-01T11:00:00Z");
    expect(pickLatestPosition(local, remote)).toBe(remote);
    expect(pickLatestPosition(remote, local)?.location.section).toBe(5);
    expect(pickLatestPosition(null, remote)).toBe(remote);
    expect(pickLatestPosition(local, null)).toBe(local);
  });

  it("validates stored locations", () => {
    expect(parseLocation({ section: 2.7, block: -1, offset: 3 })).toEqual({ section: 2, block: 0, offset: 1 });
    expect(parseLocation({ section: -1 })).toBeNull();
    expect(parseLocation("junk")).toBeNull();
    expect(parseLocation({ section: 1, block: 2, offset: 0.5, char: 14 })).toEqual({ section: 1, block: 2, offset: 0.5, char: 14 });
    expect(parseLocation({ section: 1, block: 2, offset: 0.5, char: -3 })).toEqual({ section: 1, block: 2, offset: 0.5 });
  });
});

describe("long-press mark → progress within a section", () => {
  const blocks = [{ text: "aaaaaaaaaa" }, { text: "bbbbbbbbbb" }, { text: "cccccccccccccccccccc" }];
  it("counts characters before the marked word", () => {
    expect(fractionInSection(blocks, 0, 0)).toBe(0);
    expect(fractionInSection(blocks, 1, 5)).toBeCloseTo(15 / 40);
    expect(fractionInSection(blocks, 2, 20)).toBe(1);
  });
  it("clamps out-of-range input and handles empty sections", () => {
    expect(fractionInSection(blocks, 9, 99)).toBe(1);
    expect(fractionInSection(blocks, 1, 999)).toBeCloseTo(20 / 40);
    expect(fractionInSection([], 0, 0)).toBe(0);
  });
});
