/**
 * English text tokenisation for the interactive reader.
 *
 * Words keep internal apostrophes (contractions, possessives: don't, John's, rock'n'roll)
 * and internal hyphens (well-known, mother-in-law). Everything else — punctuation,
 * whitespace, digits — is emitted as non-word tokens so the original text round-trips.
 */

export type Token =
  | { kind: "word"; text: string; start: number; end: number; index: number }
  | { kind: "other"; text: string; start: number; end: number };

const LETTER = "A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F";
const WORD_PART = `[${LETTER}]+(?:['\\u2019][${LETTER}]+)*`;
export const WORD_REGEX = new RegExp(`${WORD_PART}(?:-${WORD_PART})*`, "g");

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  let wordIndex = 0;
  for (const match of text.matchAll(WORD_REGEX)) {
    const start = match.index ?? 0;
    if (start > last) tokens.push({ kind: "other", text: text.slice(last, start), start: last, end: start });
    const end = start + match[0].length;
    tokens.push({ kind: "word", text: match[0], start, end, index: wordIndex++ });
    last = end;
  }
  if (last < text.length) tokens.push({ kind: "other", text: text.slice(last), start: last, end: text.length });
  return tokens;
}

/** Lower-cases and unifies typographic apostrophes/dashes. */
export function normalizeWord(word: string): string {
  return word
    .normalize("NFC")
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[‐-–]/g, "-")
    .toLowerCase()
    .trim();
}

/** Normalises a selection or sentence for cache keys: collapse whitespace, unify quotes. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-–]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Strips surrounding punctuation from a user selection, keeping inner punctuation. */
export function cleanSelection(text: string): string {
  return normalizeText(text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

export function countWords(text: string): number {
  return (text.match(WORD_REGEX) ?? []).length;
}
