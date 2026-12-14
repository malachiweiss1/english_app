import type { Block } from "./types";
import type { ReaderLocation } from "@/lib/reader/position";
import { countWords } from "@/lib/text/tokenize";

/** Average characters per English word, spaces and punctuation included (used for estimates). */
export const CHARS_PER_WORD = 6;

const sectionWords = (blocks: Block[]) => blocks.reduce((n, b) => n + countWords(b.text), 0);

/** Words of a section that come before a location in it. */
export function wordsUpTo(blocks: Block[], location: Pick<ReaderLocation, "block" | "char" | "offset">): number {
  if (location.char === undefined || location.char < 0 || !blocks[location.block]) {
    return Math.round(sectionWords(blocks) * Math.min(1, Math.max(0, location.offset)));
  }
  let n = 0;
  for (let i = 0; i < location.block; i++) n += countWords(blocks[i].text);
  return n + countWords(blocks[location.block].text.slice(0, location.char));
}

function isAfter(a: ReaderLocation, b: ReaderLocation): boolean {
  if (a.section !== b.section) return a.section > b.section;
  if (a.char !== undefined && b.char !== undefined && a.block !== b.block) return a.block > b.block;
  if (a.char !== undefined && b.char !== undefined) return a.char > b.char;
  return a.offset > b.offset;
}

/**
 * Words between two marks when every section in between is available, else null.
 * Moving backwards counts zero.
 */
export function wordsBetween(
  from: ReaderLocation,
  to: ReaderLocation,
  getBlocks: (section: number) => Block[] | undefined,
): number | null {
  if (!isAfter(to, from)) return 0;
  const first = getBlocks(from.section);
  const last = getBlocks(to.section);
  if (!first || !last) return null;
  if (from.section === to.section) return Math.max(0, wordsUpTo(last, to) - wordsUpTo(first, from));
  let n = sectionWords(first) - wordsUpTo(first, from);
  for (let s = from.section + 1; s < to.section; s++) {
    const blocks = getBlocks(s);
    if (!blocks) return null;
    n += sectionWords(blocks);
  }
  return n + wordsUpTo(last, to);
}
