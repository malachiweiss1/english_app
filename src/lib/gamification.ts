/**
 * Client-side mirrors of the database's gamification rules (see migrations), used for
 * display only. The authoritative XP is always computed in Postgres.
 */

export const XP_RULES = {
  newWord: 2,
  reviewPerCardPerDay: 1,
  readingPerActiveMinute: 1,
  exerciseMaxPerExercise: 10,
  bookCompleted: 50,
  dailyCaps: { reading: 60, new_word: 40, review: 150, exercise: 250 },
} as const;

/** XP required to reach `level`: 50 * L * (L - 1). */
export function xpForLevel(level: number): number {
  return 50 * level * (level - 1);
}

export function levelForXp(xp: number): number {
  return Math.max(1, Math.floor((1 + Math.sqrt(1 + (4 * Math.max(xp, 0)) / 50)) / 2));
}

export function levelProgress(xp: number) {
  const level = levelForXp(xp);
  const floor = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, floor, next, inLevel: xp - floor, needed: next - floor, ratio: (xp - floor) / (next - floor) };
}

/** XP for one exercise's first attempt (score 0..100). */
export function exerciseXp(score: number): number {
  return Math.max(1, Math.round(Math.min(100, Math.max(0, score)) / 10));
}

export type GoalType = "reading_words" | "reading_minutes" | "new_words" | "reviews" | "translations" | "comprehension" | "exercises";

export interface GoalProgress {
  goal_type: GoalType;
  target: number;
  xp_reward: number;
  value: number;
}

export function summarizeGoals(goals: GoalProgress[]) {
  const completed = goals.filter((g) => g.value >= g.target);
  const totalXp = goals.reduce((sum, g) => sum + g.xp_reward, 0);
  const earnedXp = completed.reduce((sum, g) => sum + g.xp_reward, 0);
  const ratio = goals.length ? goals.reduce((s, g) => s + Math.min(1, g.value / g.target), 0) / goals.length : 0;
  return { completed: completed.length, total: goals.length, totalXp, earnedXp, ratio, allDone: goals.length > 0 && completed.length === goals.length };
}

/** Mirrors the database's mapping of the 1..6 estimated level to an indicative CEFR band. */
export function estimatedBand(level: number): string {
  const bands = ["A1", "A2", "B1", "B2", "C1", "C2"];
  const index = Math.min(5, Math.max(0, Math.round(level) - 1));
  return bands[index];
}

export const DEFAULT_GOALS: Omit<GoalProgress, "value">[] = [
  { goal_type: "reading_words", target: 1000, xp_reward: 30 },
  { goal_type: "new_words", target: 5, xp_reward: 20 },
  { goal_type: "reviews", target: 10, xp_reward: 20 },
  { goal_type: "translations", target: 5, xp_reward: 20 },
  { goal_type: "comprehension", target: 1, xp_reward: 10 },
];
