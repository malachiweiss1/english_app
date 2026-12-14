/**
 * Finds the sentence that contains a given character range. Used to send only the
 * relevant context (never the whole book) to the translation model.
 */

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "st", "jr", "sr", "prof", "rev", "gen", "col", "capt", "lt", "sgt", "hon",
  "vs", "etc", "e.g", "i.e", "cf", "no", "vol", "ch", "fig", "mt", "ft", "approx", "dept", "inc", "ltd",
  "co", "corp", "a.m", "p.m", "u.s", "u.k", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept",
  "oct", "nov", "dec",
]);

const MAX_SENTENCE = 600;

function isBoundary(text: string, i: number): boolean {
  const ch = text[i];
  if (ch === "\n" && text[i + 1] === "\n") return true;
  if (ch !== "." && ch !== "!" && ch !== "?" && ch !== "…") return false;

  // Skip closing quotes/brackets right after the terminator.
  let j = i + 1;
  while (j < text.length && /["'”’)\]]/.test(text[j])) j++;
  if (j < text.length && !/\s/.test(text[j])) return false; // e.g. "3.14", "U.S.A"

  if (ch === ".") {
    // Previous word, to detect abbreviations and initials ("J. R. R. Tolkien").
    let k = i - 1;
    while (k >= 0 && /[A-Za-z.]/.test(text[k])) k--;
    const prev = text.slice(k + 1, i).toLowerCase();
    if (ABBREVIATIONS.has(prev)) return false;
    if (/^[a-z]$/i.test(prev) && /[A-Z]/.test(text.slice(k + 1, i))) return false;
  }
  // Lower-case continuation is rarely a new sentence ("...the U.S. army", '"Run!" he said').
  let n = j;
  while (n < text.length && /[ \t]/.test(text[n])) n++;
  if (n < text.length && /[a-z]/.test(text[n])) return false;
  return true;
}

export interface SentenceContext {
  sentence: string;
  /** Offset of `sentence` within the original text. */
  start: number;
  /** A little preceding context (previous sentence), useful for disambiguation. */
  before: string;
}

export function extractSentence(text: string, selStart: number, selEnd: number = selStart): SentenceContext {
  const len = text.length;
  selStart = Math.max(0, Math.min(selStart, len));
  selEnd = Math.max(selStart, Math.min(selEnd, len));

  let start = 0;
  for (let i = selStart - 1; i >= 0; i--) {
    if (isBoundary(text, i)) {
      start = i + 1;
      // Closing quotes/brackets right after the terminator belong to the previous sentence.
      while (start < selStart && /["'”’)\]]/.test(text[start])) start++;
      break;
    }
  }
  let end = len;
  for (let i = Math.max(selEnd - 1, selStart); i < len; i++) {
    if (i >= selEnd && isBoundary(text, i)) {
      end = i + 1;
      while (end < len && /["'”’)\]]/.test(text[end])) end++;
      break;
    }
  }

  // Very long "sentences" (e.g. poorly extracted PDFs): use a window around the selection.
  if (end - start > MAX_SENTENCE) {
    const half = Math.floor((MAX_SENTENCE - (selEnd - selStart)) / 2);
    start = Math.max(start, selStart - half);
    end = Math.min(end, selEnd + half);
    // Avoid cutting words in half.
    while (start > 0 && /\S/.test(text[start - 1]) && selStart - start < half + 30) start--;
    while (end < len && /\S/.test(text[end]) && end - selEnd < half + 30) end++;
  }

  const raw = text.slice(start, end);
  const leading = raw.length - raw.trimStart().length;
  const sentence = raw.trim().replace(/\s+/g, " ");

  let beforeStart = start - 1;
  while (beforeStart > 0 && !isBoundary(text, beforeStart - 1) && start - beforeStart < 250) beforeStart--;
  const before = text.slice(Math.max(0, beforeStart), start).trim().replace(/\s+/g, " ");

  return { sentence, start: start + leading, before };
}
