/**
 * Multi-word selections (phrases, sentences) the reader has translated in a book, kept on this
 * device so they stay highlighted and reopen instantly from the translation memory.
 */

export interface Passage {
  section: number;
  block: number;
  start: number;
  end: number;
}

export const PASSAGES_PREFIX = "ej:tp:";
const MAX_PER_BOOK = 1000;
const key = (bookId: string) => `${PASSAGES_PREFIX}${bookId}`;

export function listPassages(bookId: string): Passage[] {
  try {
    const raw = localStorage.getItem(key(bookId));
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((p): p is Passage =>
      [p?.section, p?.block, p?.start, p?.end].every((n) => Number.isInteger(n) && n >= 0) && p.end > p.start) : [];
  } catch {
    return [];
  }
}

function write(bookId: string, list: Passage[]) {
  try {
    localStorage.setItem(key(bookId), JSON.stringify(list.slice(-MAX_PER_BOOK)));
  } catch {
    // Storage full or unavailable.
  }
}

/** Adds a passage; one that overlaps it in the same paragraph is replaced. */
export function addPassage(bookId: string, passage: Passage): Passage[] {
  const list = listPassages(bookId).filter((p) => !overlaps(p, passage));
  list.push(passage);
  write(bookId, list);
  return listPassages(bookId);
}

export function removePassage(bookId: string, passage: Passage): Passage[] {
  write(bookId, listPassages(bookId).filter((p) => !overlaps(p, passage)));
  return listPassages(bookId);
}

export function overlaps(a: Passage, b: Passage): boolean {
  return a.section === b.section && a.block === b.block && a.start < b.end && b.start < a.end;
}

/** The passage containing a character offset in a paragraph, if any. */
export function passageAt(list: Passage[], section: number, block: number, offset: number): Passage | undefined {
  return list.find((p) => p.section === section && p.block === block && offset >= p.start && offset < p.end);
}

/** Compact per-paragraph form ("start-end,start-end") so paragraphs re-render only when theirs change. */
export function passageKeysBySection(list: Passage[]): Map<number, Record<number, string>> {
  const out = new Map<number, Record<number, string>>();
  for (const p of list) {
    const blocks = out.get(p.section) ?? {};
    blocks[p.block] = blocks[p.block] ? `${blocks[p.block]},${p.start}-${p.end}` : `${p.start}-${p.end}`;
    out.set(p.section, blocks);
  }
  return out;
}
