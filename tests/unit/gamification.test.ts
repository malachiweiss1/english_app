import { describe, expect, it } from "vitest";
import { DEFAULT_GOALS, estimatedBand, exerciseXp, levelForXp, levelProgress, summarizeGoals, xpForLevel } from "@/lib/gamification";
import { en, he, translate } from "@/lib/i18n/messages";

describe("XP and levels", () => {
  it("matches the database level curve", () => {
    expect([0, 99, 100, 299, 300, 1000, 4500].map(levelForXp)).toEqual([1, 1, 2, 2, 3, 5, 10]);
    expect(xpForLevel(5)).toBe(1000);
  });

  it("reports progress within the current level", () => {
    expect(levelProgress(150)).toMatchObject({ level: 2, floor: 100, next: 300, inLevel: 50, needed: 200, ratio: 0.25 });
  });

  it("awards 1-10 XP per exercise based on score", () => {
    expect(exerciseXp(0)).toBe(1);
    expect(exerciseXp(84)).toBe(8);
    expect(exerciseXp(100)).toBe(10);
    expect(exerciseXp(150)).toBe(10);
  });
});

describe("daily goals", () => {
  it("defaults to the 100 XP daily challenge", () => {
    expect(DEFAULT_GOALS.reduce((s, g) => s + g.xp_reward, 0)).toBe(100);
  });

  it("summarises goal completion and partial progress", () => {
    const goals = DEFAULT_GOALS.map((g, i) => ({ ...g, value: i < 2 ? g.target : 0 }));
    expect(summarizeGoals(goals)).toMatchObject({ completed: 2, total: 5, totalXp: 100, earnedXp: 50, allDone: false });
    const all = DEFAULT_GOALS.map((g) => ({ ...g, value: g.target + 3 }));
    expect(summarizeGoals(all)).toMatchObject({ allDone: true, ratio: 1 });
  });

  it("maps estimated level to an indicative band", () => {
    expect(estimatedBand(1)).toBe("A1");
    expect(estimatedBand(3.4)).toBe("B1");
    expect(estimatedBand(9)).toBe("C2");
  });
});

describe("i18n", () => {
  it("interpolates variables and falls back to English", () => {
    expect(translate("en", "goals.new_words", { n: 5 })).toBe("Learn 5 new words");
    expect(translate("he", "goals.new_words", { n: 5 })).toBe("למד 5 מילים חדשות");
    expect(translate("he", "missing.key")).toBe("missing.key");
  });

  it("has a Hebrew string for every English key", () => {
    const keys = (o: object, prefix = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [prefix + k] : keys(v, `${prefix}${k}.`)));
    expect(keys(he).sort()).toEqual(keys(en).sort());
  });
});
