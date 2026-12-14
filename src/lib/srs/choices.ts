/** Multiple-choice options for flashcard reviews. */

export interface ChoiceWord {
  id: string;
  lemma: string;
  translation_he: string;
}

/** Common words used as wrong options when the vocabulary is still small. */
const FILLERS: { en: string; he: string }[] = [
  { en: "window", he: "חלון" }, { en: "bread", he: "לחם" }, { en: "quiet", he: "שקט" }, { en: "to borrow", he: "לשאול (חפץ)" },
  { en: "bridge", he: "גשר" }, { en: "angry", he: "כועס" }, { en: "to whisper", he: "ללחוש" }, { en: "careful", he: "זהיר" },
  { en: "mountain", he: "הר" }, { en: "to forgive", he: "לסלוח" }, { en: "empty", he: "ריק" }, { en: "neighbour", he: "שכן" },
  { en: "to explain", he: "להסביר" }, { en: "brave", he: "אמיץ" }, { en: "kitchen", he: "מטבח" }, { en: "to arrive", he: "להגיע" },
  { en: "honest", he: "כן, ישר" }, { en: "storm", he: "סערה" }, { en: "to hide", he: "להסתיר" }, { en: "tired", he: "עייף" },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/[֑-ׇ]/g, "").replace(/\s+/g, " ");

/** Small deterministic PRNG so a card's options stay the same across re-renders. */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Builds `count` options: the correct answer plus distinct wrong answers taken from the
 * learner's other words, topped up with common words. Returns the options and the correct index.
 */
export function buildChoices(
  target: ChoiceWord,
  direction: "en_he" | "he_en",
  pool: ChoiceWord[],
  seed: string,
  count = 4,
): { options: string[]; correct: number } {
  const pick = (w: { lemma?: string; en?: string; translation_he?: string; he?: string }) =>
    direction === "en_he" ? (w.translation_he ?? w.he ?? "") : (w.lemma ?? w.en ?? "");
  const answer = pick(target);
  const rand = seeded(seed);
  const seen = new Set([norm(answer)]);
  const wrong: string[] = [];
  const candidates = [
    ...shuffle(pool.filter((w) => w.id !== target.id), rand).map(pick),
    ...shuffle(FILLERS, rand).map(pick),
  ];
  for (const c of candidates) {
    if (wrong.length >= count - 1) break;
    const key = norm(c);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    wrong.push(c);
  }
  const options = shuffle([answer, ...wrong], rand);
  return { options, correct: options.indexOf(answer) };
}
