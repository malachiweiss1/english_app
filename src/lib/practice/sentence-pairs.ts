/** "Which sentence is correct?": the learner's own sentence vs. its corrected version. */

export interface AttemptRow {
  id: string;
  answer: string;
  exercise_type: string;
  created_at: string;
  feedback: unknown;
  exercises?: { prompt?: unknown } | null;
}

export interface PairMistake {
  wrong: string;
  correct: string;
  description: string;
}

export interface SentencePair {
  /** The attempt the pair came from (used to retire it). */
  id: string;
  wrong: string;
  correct: string;
  /** The Hebrew sentence that was translated, when there was one. */
  hebrew: string | null;
  mistakes: PairMistake[];
  explanation: string;
}

/** Exercises where the learner writes a sentence that the evaluator corrects. */
export const PAIR_SOURCE_TYPES = ["translation", "sentence_construction"] as const;

const MAX_LENGTH = 300;
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
/** Differences in spacing or final punctuation alone do not make a useful pair. */
const comparable = (s: string) => collapse(s).replace(/[.!?…]+$/, "").trim();

export function buildPairs(rows: AttemptRow[], dismissed: Iterable<string> = []): SentencePair[] {
  const skip = new Set(dismissed);
  const seen = new Set<string>();
  const pairs: SentencePair[] = [];
  for (const row of rows) {
    if (skip.has(row.id) || !(PAIR_SOURCE_TYPES as readonly string[]).includes(row.exercise_type)) continue;
    const feedback = (row.feedback ?? {}) as { corrected?: unknown; mistakes?: unknown; explanation_he?: unknown; explanation?: unknown };
    const wrong = collapse(row.answer ?? "");
    const correct = typeof feedback.corrected === "string" ? collapse(feedback.corrected) : "";
    if (!wrong || !correct || wrong.length > MAX_LENGTH || correct.length > MAX_LENGTH) continue;
    if (comparable(wrong) === comparable(correct)) continue;
    const key = comparable(wrong).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const prompt = (row.exercises?.prompt ?? {}) as { hebrew?: unknown };
    const mistakes = (Array.isArray(feedback.mistakes) ? feedback.mistakes : [])
      .map((m) => m as { wrong?: unknown; correct?: unknown; description?: unknown })
      .filter((m) => typeof m.wrong === "string" || typeof m.correct === "string")
      .map((m) => ({ wrong: String(m.wrong ?? ""), correct: String(m.correct ?? ""), description: String(m.description ?? "") }));
    const explanation = typeof feedback.explanation_he === "string" && feedback.explanation_he.trim()
      ? feedback.explanation_he
      : typeof feedback.explanation === "string" ? feedback.explanation : "";
    pairs.push({
      id: row.id,
      wrong,
      correct,
      hebrew: row.exercise_type === "translation" && typeof prompt.hebrew === "string" ? prompt.hebrew : null,
      mistakes,
      explanation,
    });
  }
  return pairs;
}
