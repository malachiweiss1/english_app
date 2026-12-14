import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card, type Grade } from "ts-fsrs";

/** Database row shape of public.vocabulary_cards (FSRS columns). */
export interface CardRow {
  id: string;
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: string | null;
}

export type ReviewRating = 1 | 2 | 3 | 4;

/** Default target retention 90%, max interval ~3 years, fuzz to spread reviews. */
export const scheduler = fsrs(
  generatorParameters({ request_retention: 0.9, maximum_interval: 1095, enable_fuzz: true, enable_short_term: true }),
);

/** A word counts as mastered per direction once FSRS stability reaches this many days. */
export const MASTERY_STABILITY_DAYS = 21;
export const MASTERY_MIN_REPS = 3;

export function rowToCard(row: CardRow): Card {
  const base = createEmptyCard(new Date(row.due));
  return {
    ...base,
    due: new Date(row.due),
    stability: row.stability,
    difficulty: row.difficulty,
    elapsed_days: row.elapsed_days,
    scheduled_days: row.scheduled_days,
    learning_steps: row.learning_steps,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state as State,
    last_review: row.last_review ? new Date(row.last_review) : undefined,
  };
}

export interface ScheduledReview {
  due: Date;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
}

export function scheduleReview(row: CardRow, rating: ReviewRating, now: Date = new Date()): ScheduledReview {
  const { card } = scheduler.next(rowToCard(row), now, rating as Grade);
  return {
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
  };
}

/** Human-readable interval preview for each rating button ("10m", "1d", "3w"). */
export function previewIntervals(row: CardRow, now: Date = new Date()): Record<ReviewRating, string> {
  const preview = scheduler.repeat(rowToCard(row), now);
  const fmt = (due: Date) => formatInterval(due.getTime() - now.getTime());
  return {
    1: fmt(preview[Rating.Again].card.due),
    2: fmt(preview[Rating.Hard].card.due),
    3: fmt(preview[Rating.Good].card.due),
    4: fmt(preview[Rating.Easy].card.due),
  };
}

export type IntervalUnit = "m" | "h" | "d" | "mo" | "y";

/** Splits a duration into a display number and unit (minutes, hours, days, months, years). */
export function intervalParts(ms: number): { n: string; unit: IntervalUnit } {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return { n: String(minutes), unit: "m" };
  const hours = Math.round(minutes / 60);
  if (hours < 24) return { n: String(hours), unit: "h" };
  const days = Math.round(hours / 24);
  if (days < 30) return { n: String(days), unit: "d" };
  const months = Math.round(days / 30);
  if (months < 12) return { n: String(months), unit: "mo" };
  return { n: (days / 365).toFixed(1), unit: "y" };
}

export function formatInterval(ms: number): string {
  const { n, unit } = intervalParts(ms);
  return `${n}${unit}`;
}

/** Time until the card is due again for each rating, in milliseconds. */
export function previewIntervalMs(row: CardRow, now: Date = new Date()): Record<ReviewRating, number> {
  const preview = scheduler.repeat(rowToCard(row), now);
  const ms = (due: Date) => due.getTime() - now.getTime();
  return {
    1: ms(preview[Rating.Again].card.due),
    2: ms(preview[Rating.Hard].card.due),
    3: ms(preview[Rating.Good].card.due),
    4: ms(preview[Rating.Easy].card.due),
  };
}

export function isCardMastered(row: Pick<CardRow, "state" | "stability" | "reps">): boolean {
  return row.state === State.Review && row.stability >= MASTERY_STABILITY_DAYS && row.reps >= MASTERY_MIN_REPS;
}

export { Rating, State };
