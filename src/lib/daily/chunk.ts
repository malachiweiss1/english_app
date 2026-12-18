import { fractionInSection, type Block, type Section } from "@/lib/books/types";
import type { ReaderLocation } from "@/lib/reader/position";
import { countWords, tokenize } from "@/lib/text/tokenize";

/** A paragraph of a book: its section (chapter or page) and index inside it. */
export interface ParagraphRef {
  section: number;
  block: number;
}

export interface ChunkParagraph extends ParagraphRef {
  content: Block;
}

export interface DailyChunk {
  paragraphs: ChunkParagraph[];
  start: ParagraphRef;
  end: ParagraphRef;
  words: number;
  /** True when the passage reaches the end of the book. */
  bookEnd: boolean;
}

/** Default daily target in words (the "reading_words" goal). */
export const DEFAULT_DAILY_WORDS = 200;
/** A mark this close to the end of its paragraph counts as having finished it. */
const FINISHED_SHARE = 0.8;

/**
 * Where today's passage starts: the paragraph of the reading mark, or the next one when the
 * mark is at (or near) the end of its paragraph. Passages always start at a paragraph start.
 */
export function startParagraph(location: ReaderLocation | null, blocks: Block[] | undefined): ParagraphRef {
  if (!location) return { section: 0, block: 0 };
  const next = (block: number): ParagraphRef => ({ section: location.section, block });
  if (!blocks?.length) return next(location.block);
  if (location.char !== undefined && blocks[location.block]) {
    const text = blocks[location.block].text;
    const after = countWords(text.slice(location.char));
    const total = Math.max(1, countWords(text));
    // The marked word itself is read: done when at most a fifth of the words remain after it.
    const done = after - 1 <= total * (1 - FINISHED_SHARE);
    return next(done ? location.block + 1 : location.block);
  }
  // A page-level mark (fraction of the section): the paragraph that fraction falls in.
  if (location.offset >= 0.999) return next(blocks.length);
  for (let i = 0; i < blocks.length; i++) {
    if (fractionInSection(blocks, i + 1) > location.offset) return next(i);
  }
  return next(blocks.length);
}

/**
 * Today's passage: whole paragraphs from `start` until at least `target` words, across
 * sections (chapters/pages) when needed. Headings are shown but never end a passage.
 */
export async function buildChunk(
  getSection: (index: number) => Promise<Section>,
  sectionCount: number,
  start: ParagraphRef,
  target: number,
): Promise<DailyChunk | null> {
  const paragraphs: ChunkParagraph[] = [];
  let words = 0;
  let section = start.section;
  let block = start.block;
  while (section < sectionCount) {
    const s = await getSection(section);
    for (; block < s.blocks.length; block++) {
      const b = s.blocks[block];
      if (!b.text.trim()) continue;
      paragraphs.push({ section, block, content: b });
      if (b.type === "h") continue;
      words += countWords(b.text);
      if (words >= target) {
        return { paragraphs, start: { section: paragraphs[0].section, block: paragraphs[0].block }, end: { section, block }, words, bookEnd: false };
      }
    }
    section += 1;
    block = 0;
  }
  // Trailing headings alone are not a passage.
  while (paragraphs.length && paragraphs[paragraphs.length - 1].content.type === "h") paragraphs.pop();
  if (!paragraphs.length) return null;
  const last = paragraphs[paragraphs.length - 1];
  return { paragraphs, start: { section: paragraphs[0].section, block: paragraphs[0].block }, end: { section: last.section, block: last.block }, words, bookEnd: true };
}

/** The "read up to here" mark at the last word of a passage's last paragraph. */
export function endMark(end: ParagraphRef, blocks: Block[]): ReaderLocation {
  const text = blocks[end.block]?.text ?? "";
  const lastWord = [...tokenize(text)].reverse().find((t) => t.kind === "word");
  const char = lastWord?.start ?? 0;
  return { section: end.section, block: end.block, char, offset: fractionInSection(blocks, end.block, text.length) };
}

/** Key of a marked word: "section:block:start". */
export const markKey = (m: { section: number; block: number; start: number }) => `${m.section}:${m.block}:${m.start}`;
