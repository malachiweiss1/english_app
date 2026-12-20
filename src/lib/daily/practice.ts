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

  const meaning: DailyQuestion[] = words.map((w) => {
    const { options, correct } = buildChoices(asChoice(w), "en_he", pool, `${seed}:${w.key}`);
    return { kind: "meaning", word: w, options, correct };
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
