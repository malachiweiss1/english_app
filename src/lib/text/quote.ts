/** Wraps a sentence in curly quotes unless it already starts with a quotation mark. */
export function quoted(sentence: string): string {
  const s = sentence.trim();
  return /^["“”‘'«]/.test(s) ? s : `“${s}”`;
}
