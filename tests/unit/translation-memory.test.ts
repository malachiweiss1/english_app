// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { forgetTranslations, recallTranslation, rememberTranslation } from "@/lib/reader/translation-memory";

const res = (he: string, source: "ai" | "cache" | "fallback" | "reuse" = "ai") => ({ result: { translation_he: he }, source });

describe("translation memory on the device", () => {
  beforeEach(() => localStorage.clear());

  it("recalls the exact selection and sentence", () => {
    rememberTranslation("Bank", "He sat on the bank.", res("גדה"));
    expect(recallTranslation("bank", "He sat on the bank.")).toEqual(res("גדה"));
  });

  it("reuses a single word's meaning in another sentence, marked as reuse", () => {
    rememberTranslation("bank", "He sat on the bank.", res("גדה"));
    expect(recallTranslation("bank", "She went to the bank.")).toEqual({ ...res("גדה", "reuse"), fallbackContext: "He sat on the bank." });
    expect(recallTranslation("look forward", "I look forward to it.")).toBeUndefined();
  });

  it("does not spread meanings that were themselves reused or offline fallbacks", () => {
    rememberTranslation("house", "The house.", res("בית", "fallback"));
    expect(recallTranslation("house", "Another house.")).toBeUndefined();
  });

  it("is cleared on sign-out", () => {
    rememberTranslation("bank", "He sat on the bank.", res("גדה"));
    forgetTranslations();
    expect(recallTranslation("bank", "He sat on the bank.")).toBeUndefined();
  });
});
