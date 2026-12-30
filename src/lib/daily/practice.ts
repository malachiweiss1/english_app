import { buildChoices, seeded, shuffle, type ChoiceWord } from "@/lib/srs/choices";

/** A word of the day's passage with its meaning there. */
export interface DailyWord {
  key: string;
  surface: string;
  sentence: string;
  lemma: string;
  translation_he: string;
  vocabulary_id?: string;
}

export type DailyQuestion =
  | { kind: "meaning"; word: DailyWord; options: string[]; correct: number }
  | { kind: "cloze"; word: DailyWord; before: string; after: string; options: string[]; correct: number };

/** English words used as wrong options when the day has too few words of its own. */
const FILLER_WORDS = ["window", "quiet", "bridge", "careful", "empty", "storm", "tired", "brave", "kitchen", "whisper", "borrow", "honest"];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentence around the word, split at its first whole-word occurrence. */
export function blankOut(sentence: string, surface: string): { before: string; after: string } | null {
  const m = new RegExp(`(^|[^\\p{L}'’])(${escape(surface)})(?![\\p{L}])`, "iu").exec(sentence);
  if (!m) return null;
  const start = m.index + m[1].length;
  return { before: sentence.slice(0, start), after: sentence.slice(start + m[2].length) };
}

/**
 * Today's practice: first the meaning of every word (Hebrew options), then each word back
 * in its own book sentence (fill the blank). Options come from the day's other words.
 */
export function buildDailyQuestions(words: DailyWord[], seed: string): DailyQuestion[] {
  const rand = seeded(seed);
  const asChoice = (w: DailyWord): ChoiceWord => ({ id: w.key, lemma: w.lemma, translation_he: w.translation_he, word: w.surface });
  const pool = words.map(asChoice);

  // The same word tapped at two places in the passage is one vocabulary word: its meaning
  // is asked once (its cloze still comes once per sentence it was tapped in).
  const seenMeaning = new Set<string>();
  const meaning: DailyQuestion[] = words.flatMap((w) => {
    const identity = w.vocabulary_id ?? `${w.lemma.trim().toLowerCase()}|${w.translation_he.trim().toLowerCase()}`;
    if (seenMeaning.has(identity)) return [];
    seenMeaning.add(identity);
    const { options, correct } = buildChoices(asChoice(w), "en_he", pool, `${seed}:${w.key}`);
    return [{ kind: "meaning" as const, word: w, options, correct }];
  });

  const cloze: DailyQuestion[] = words.flatMap((w) => {
    const parts = blankOut(w.sentence, w.surface);
    if (!parts) return [];
    const answer = w.surface.toLowerCase();
    const others = shuffle(
      [...new Set(words.map((o) => o.surface.toLowerCase()))].filter((s) => s !== answer),
      rand,
    );
    const fillers = shuffle(FILLER_WORDS.filter((f) => f !== answer && !others.includes(f)), rand);
    const options = shuffle([answer, ...[...others, ...fillers].slice(0, 3)], rand);
    return [{ kind: "cloze" as const, word: w, ...parts, options, correct: options.indexOf(answer) }];
  });

  return [...shuffle(meaning, rand), ...shuffle(cloze, rand)];
}

/** A question's identity across rounds (the same word asked the same way). */
export const questionKey = (q: DailyQuestion) => `${q.kind}:${q.word.key}`;


/**
 * The day's quiz result after a round. A question counts as right once it was answered right
 * in any round: a round of only the missed questions removes those now right, and a full round
 * again never brings back a question already right (unless no earlier round says which were).
 */
export function mergeQuizResult(
  before: { correct: number; total: number; missed?: string[] } | null | undefined,
  round: { correct: number; total: number; missed: string[] },
  fullQuiz: number,
  missedOnly: boolean,
): { correct: number; total: number; missed: string[] } {
  const known = before && before.total === fullQuiz && Array.isArray(before.missed) ? new Set(before.missed) : null;
  const missed = missedOnly || !known ? round.missed : round.missed.filter((key) => known.has(key));
  const total = missedOnly || known ? fullQuiz : round.total;
  return { total, correct: Math.max(0, total - missed.length), missed };
}
