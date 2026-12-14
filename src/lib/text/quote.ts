/** Closing quotes/brackets left over from the previous sentence ("’” She was …"). */
const STRAY_START = /^[”’)\]]+\s*/;

/** Wraps a sentence in curly quotes unless it already starts with a quotation mark. */
export function quoted(sentence: string): string {
  const s = sentence.trim().replace(STRAY_START, "");
  return /^["“‘'«]/.test(s) ? s : `“${s}”`;
}
