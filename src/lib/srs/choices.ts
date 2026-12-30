/** Multiple-choice options for flashcard reviews. */

export interface ChoiceWord {
  id: string;
  lemma: string;
  translation_he: string;
  /** The form met in the book; translation_he translates this form in its context. */
  word?: string;
  word_family?: unknown;
}

/**
 * The English/Hebrew pair a card asks about. translation_he belongs to the form met in the
 * book, so the base form is shown only when its own Hebrew is known; otherwise the book form.
 */
export function cardPair(w: ChoiceWord): { en: string; he: string } {
  const surface = (w.word ?? w.lemma).trim();
  if (surface.toLowerCase() === w.lemma.trim().toLowerCase()) return { en: w.lemma, he: w.translation_he };
  // "dry" saved for "dry goods" (older entries): the meaning belongs to the expression.
  if (/\s/.test(w.lemma.trim()) && !/\s/.test(surface)) return { en: w.lemma.trim(), he: w.translation_he };
  const family = Array.isArray(w.word_family) ? (w.word_family as { form?: unknown; translation_he?: unknown }[]) : [];
  const base = family.find((f) => typeof f.form === "string" && f.form.trim().toLowerCase() === w.lemma.trim().toLowerCase());
  if (base && typeof base.translation_he === "string" && base.translation_he.trim()) return { en: w.lemma, he: base.translation_he.trim() };
  return { en: surface, he: w.translation_he };
}

/** Drops parenthetical explanations ("קטכיזם (ספר לימוד…)" -> "קטכיזם") to keep options short. */
export function shortOption(text: string): string {
  const short = text.replace(/\s*[(\[][^)\]]*[)\]]/g, "").replace(/\s+/g, " ").trim();
  return short || text.trim();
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
export function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The separate meanings of a Hebrew answer ("עדר, להקה" / "עדר או להקה" -> ["עדר", "להקה"]). */
function meanings(he: string): string[] {
  // NB: \b is ASCII-only in JS, so a Hebrew separator needs explicit spaces around it.
  return shortOption(he)
    .split(/\s*(?:[,;/])\s*|\s+או\s+/u)
    .map((part) => norm(part.replace(/^או\s+/, "")))
    .filter(Boolean);
}

/** Two words share a meaning (herd and flock are both "עדר"): one cannot be a wrong option for the other. */
export function sameMeaning(a: string, b: string): boolean {
  const left = new Set(meanings(a));
  return meanings(b).some((m) => left.has(m));
}

/**
 * Builds `count` options: the correct answer plus distinct wrong answers taken from the
 * learner's other words, topped up with common words. Returns the options and the correct index.
 * Words with the same meaning are never options against each other: asked "what is עדר?",
 * herd and flock are both right, so the answer reads "herd / flock".
 */
export function buildChoices(
  target: ChoiceWord,
  direction: "en_he" | "he_en",
  pool: ChoiceWord[],
  seed: string,
  count = 4,
): { options: string[]; correct: number } {
  const pick = (w: { en: string; he: string }) => shortOption(direction === "en_he" ? w.he : w.en);
  const own = cardPair(target);
  const rand = seeded(seed);
  const others = pool.filter((w) => w.id !== target.id).map(cardPair);
  const synonyms = others.filter((w) => sameMeaning(w.he, own.he));
  const answer = direction === "he_en"
    ? [...new Set([pick(own), ...synonyms.map(pick)].map((e) => e.trim()))].filter((e, i, all) => all.findIndex((x) => norm(x) === norm(e)) === i).slice(0, 3).join(" / ")
    : pick(own);
  const seen = new Set([norm(answer), norm(pick(own))]);
  const wrong: string[] = [];
  const candidates = [
    ...shuffle(others.filter((w) => !sameMeaning(w.he, own.he)), rand),
    ...shuffle(FILLERS.filter((w) => !sameMeaning(w.he, own.he)), rand),
  ];
  for (const c of candidates) {
    if (wrong.length >= count - 1) break;
    const text = pick(c);
    const key = norm(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    wrong.push(text);
  }
  const options = shuffle([answer, ...wrong], rand);
  return { options, correct: options.indexOf(answer) };
}
