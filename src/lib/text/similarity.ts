/** Levenshtein distance, used to accept typed flashcard answers with a small typo. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = curr;
  }
  return prev[b.length];
}

const strip = (s: string) =>
  s.toLowerCase().replace(/[֑-ׇ]/g, "").replace(/^(to|a|an|the)\s+/, "").replace(/[^\p{L}\p{N}' -]/gu, "").replace(/\s+/g, " ").trim();

/** Compares a typed answer with the expected answer(s). Several meanings can be separated by , ; or /. */
export function checkTypedAnswer(typed: string, expected: string): "correct" | "close" | "wrong" {
  const answer = strip(typed);
  if (!answer) return "wrong";
  const options = expected.split(/[,;/]|\bor\b/).map(strip).filter(Boolean);
  let best = Infinity;
  for (const option of options) {
    if (option === answer) return "correct";
    best = Math.min(best, levenshtein(option, answer) / Math.max(option.length, 1));
  }
  return best <= 0.2 ? "close" : "wrong";
}
