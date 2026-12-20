/** A word of a compared sentence: the same in both, or only in one of them. */
export interface DiffWord {
  text: string;
  changed: boolean;
}

/**
 * How two words are compared: quote styles, surrounding punctuation and the capital letter of
 * the first word do not matter ("europe" for "Europe" elsewhere does).
 */
const key = (word: string, index: number) => {
  const w = word.replace(/[’‘]/g, "'").replace(/^[("'“]+|[.,!?;:"'”)…]+$/g, "");
  return index === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w;
};

/**
 * Word-by-word comparison of the learner's sentence with the correct one: in each, the words
 * that the other does not have (by the longest common sequence of words) are marked changed.
 */
export function compareWords(mine: string, right: string): { mine: DiffWord[]; right: DiffWord[] } {
  const a = mine.trim().split(/\s+/).filter(Boolean);
  const b = right.trim().split(/\s+/).filter(Boolean);
  const ka = a.map((w, i) => key(w, i));
  const kb = b.map((w, i) => key(w, i));
  // lcs[i][j]: length of the longest common sequence of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = ka[i] === kb[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const outA: DiffWord[] = [];
  const outB: DiffWord[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (ka[i] === kb[j]) {
      outA.push({ text: a[i++], changed: false });
      outB.push({ text: b[j++], changed: false });
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      outA.push({ text: a[i++], changed: true });
    } else {
      outB.push({ text: b[j++], changed: true });
    }
  }
  while (i < a.length) outA.push({ text: a[i++], changed: true });
  while (j < b.length) outB.push({ text: b[j++], changed: true });
  return { mine: outA, right: outB };
}
