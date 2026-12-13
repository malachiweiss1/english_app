import { describe, expect, it } from "vitest";
import { formatInterval, isCardMastered, previewIntervals, scheduleReview, State, type CardRow } from "@/lib/srs/fsrs";

const newCard = (): CardRow => ({
  id: "c1", due: new Date("2026-01-01T10:00:00Z").toISOString(), stability: 0, difficulty: 0, elapsed_days: 0,
  scheduled_days: 0, learning_steps: 0, reps: 0, lapses: 0, state: 0, last_review: null,
});

function toRow(prev: CardRow, s: ReturnType<typeof scheduleReview>, now: Date): CardRow {
  return { ...prev, ...s, due: s.due.toISOString(), last_review: now.toISOString() };
}

describe("FSRS scheduling", () => {
  it("moves a new card into learning with a short interval on 'Good'", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    const next = scheduleReview(newCard(), 3, now);
    expect(next.reps).toBe(1);
    expect([State.Learning, State.Review]).toContain(next.state);
    expect(next.due.getTime()).toBeGreaterThan(now.getTime());
  });

  it("schedules 'Again' sooner than 'Good', and 'Good' sooner than 'Easy'", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    const again = scheduleReview(newCard(), 1, now).due.getTime();
    const good = scheduleReview(newCard(), 3, now).due.getTime();
    const easy = scheduleReview(newCard(), 4, now).due.getTime();
    expect(again).toBeLessThanOrEqual(good);
    expect(good).toBeLessThan(easy);
  });

  it("grows intervals with successive successful reviews and counts lapses", () => {
    let row = newCard();
    let now = new Date("2026-01-01T10:00:00Z");
    const intervals: number[] = [];
    for (let i = 0; i < 6; i++) {
      const s = scheduleReview(row, 3, now);
      intervals.push(s.due.getTime() - now.getTime());
      row = toRow(row, s, now);
      now = new Date(s.due.getTime());
    }
    expect(intervals[5]).toBeGreaterThan(intervals[2]);
    expect(row.state).toBe(State.Review);
    const lapse = scheduleReview(row, 1, now);
    expect(lapse.lapses).toBe(1);
    expect(lapse.state).toBe(State.Relearning);
  });

  it("does not consider a card mastered after one success", () => {
    const s = scheduleReview(newCard(), 4, new Date("2026-01-01T10:00:00Z"));
    expect(isCardMastered(s)).toBe(false);
    expect(isCardMastered({ state: State.Review, stability: 30, reps: 3 })).toBe(true);
    expect(isCardMastered({ state: State.Review, stability: 30, reps: 2 })).toBe(false);
  });

  it("previews intervals for all four buttons", () => {
    const p = previewIntervals(newCard(), new Date("2026-01-01T10:00:00Z"));
    expect(Object.keys(p)).toEqual(["1", "2", "3", "4"]);
    expect(formatInterval(5 * 60_000)).toBe("5m");
    expect(formatInterval(3 * 86400_000)).toBe("3d");
    expect(formatInterval(90 * 86400_000)).toBe("3mo");
  });
});
