import { describe, expect, it } from "vitest";
import { buildPairs, type AttemptRow } from "@/lib/practice/sentence-pairs";

const row = (id: string, answer: string, corrected: string, extra: Partial<AttemptRow> = {}): AttemptRow => ({
  id, answer, exercise_type: "translation", created_at: "2026-12-01T10:00:00Z",
  feedback: { corrected, explanation_he: "הסבר", mistakes: [{ wrong: "in the next summer", correct: "next summer", description: "בלי in", category: "preposition" }] },
  exercises: { prompt: { hebrew: "בקיץ הבא ניסע לים." } },
  ...extra,
});

describe("buildPairs", () => {
  it("pairs the learner's sentence with its correction and keeps the lesson", () => {
    expect(buildPairs([row("a", "We will go to the sea in the next summer.", "We will go to the sea next summer.")])).toEqual([{
      id: "a",
      wrong: "We will go to the sea in the next summer.",
      correct: "We will go to the sea next summer.",
      hebrew: "בקיץ הבא ניסע לים.",
      mistakes: [{ wrong: "in the next summer", correct: "next summer", description: "בלי in" }],
      explanation: "הסבר",
    }]);
  });

  it("skips correct answers, punctuation-only changes, duplicates, other types and retired pairs", () => {
    const rows = [
      row("same", "I like tea.", "I like tea."),
      row("dot", "I like tea", "I like tea."),
      row("x1", "She go home.", "She goes home."),
      row("x2", "She  go home.", "She goes home."),
      row("fill", "old", "older", { exercise_type: "fill_blank" }),
      row("gone", "He have a car.", "He has a car."),
      row("empty", "Something.", ""),
    ];
    expect(buildPairs(rows, ["gone"]).map((p) => p.id)).toEqual(["x1"]);
  });
});
