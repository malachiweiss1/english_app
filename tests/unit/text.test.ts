import { describe, expect, it } from "vitest";
import { cleanSelection, normalizeText, normalizeWord, tokenize } from "@/lib/text/tokenize";
import { extractSentence } from "@/lib/text/sentence";
import { buildVocabularyMatcher, lemmaCandidates } from "@/lib/text/lemma";

const words = (text: string) => tokenize(text).filter((t) => t.kind === "word").map((t) => t.text);

describe("tokenize", () => {
  it("keeps contractions, possessives and hyphenated words intact", () => {
    expect(words("I don't think John's well-known mother-in-law can't come.")).toEqual([
      "I", "don't", "think", "John's", "well-known", "mother-in-law", "can't", "come",
    ]);
  });

  it("handles typographic apostrophes and strips surrounding punctuation", () => {
    expect(words("“It’s fine,” she said—quietly.")).toEqual(["It’s", "fine", "she", "said", "quietly"]);
  });

  it("does not treat dashes or digits as words and round-trips the text", () => {
    const text = "In 1999 -- the end... (really?) 'quoted' words";
    const tokens = tokenize(text);
    expect(tokens.map((t) => t.text).join("")).toBe(text);
    expect(words(text)).toEqual(["In", "the", "end", "really", "quoted", "words"]);
  });

  it("indexes word tokens sequentially and records offsets", () => {
    const tokens = tokenize("Hello, world");
    const w = tokens.filter((t) => t.kind === "word");
    expect(w.map((t) => (t.kind === "word" ? [t.index, t.start, t.end] : null))).toEqual([[0, 0, 5], [1, 7, 12]]);
  });

  it("supports accented letters", () => {
    expect(words("a naïve café résumé")).toEqual(["a", "naïve", "café", "résumé"]);
  });

  it("normalises words and selections", () => {
    expect(normalizeWord("Don’t")).toBe("don't");
    expect(cleanSelection('  "looked forward to,"  ')).toBe("looked forward to");
    expect(normalizeText("a \n  b“c”")).toBe('a b"c"');
  });
});

describe("extractSentence", () => {
  const text = "Mr. Smith went to Washington. He saw the U.S. Capitol at 3.30 p.m. today! Was it big? Yes.";

  it("returns the sentence containing the selection, ignoring abbreviations and decimals", () => {
    const i = text.indexOf("Capitol");
    expect(extractSentence(text, i, i + 7).sentence).toBe("He saw the U.S. Capitol at 3.30 p.m. today!");
    const j = text.indexOf("Smith");
    expect(extractSentence(text, j).sentence).toBe("Mr. Smith went to Washington.");
  });

  it("includes the previous sentence as extra context", () => {
    const i = text.indexOf("big");
    const ctx = extractSentence(text, i, i + 3);
    expect(ctx.sentence).toBe("Was it big?");
    expect(ctx.before).toContain("today!");
  });

  it("keeps closing quotes with the sentence", () => {
    const t = '"Run!" he shouted. "Now!" She ran.';
    expect(extractSentence(t, 1, 4).sentence).toBe('"Run!" he shouted.');
    const i = t.indexOf("Now");
    expect(extractSentence(t, i, i + 3).sentence).toBe('"Now!"');
  });

  it("treats paragraph breaks as boundaries", () => {
    const t = "A heading\n\nThe first line of the chapter";
    const i = t.indexOf("first");
    expect(extractSentence(t, i).sentence).toBe("The first line of the chapter");
  });

  it("windows very long unpunctuated text around the selection", () => {
    const t = Array.from({ length: 400 }, (_, k) => `word${k}`).join(" ");
    const i = t.indexOf("word200");
    const s = extractSentence(t, i, i + 7).sentence;
    expect(s.length).toBeLessThanOrEqual(700);
    expect(s).toContain("word200");
  });
});

describe("lemmaCandidates", () => {
  it.each([
    ["running", "run"], ["studies", "study"], ["stopped", "stop"], ["made", "make"], ["children", "child"],
    ["happier", "happy"], ["biggest", "big"], ["don't", "do"], ["won't", "will"], ["John's", "john"],
    ["hoping", "hope"], ["boxes", "box"], ["went", "go"], ["quickly", "quick"], ["lying", "lie"],
  ])("%s -> %s", (word, lemma) => {
    expect(lemmaCandidates(word)).toContain(lemma);
  });
});

describe("buildVocabularyMatcher", () => {
  const matcher = buildVocabularyMatcher([
    { id: "1", word: "ran", lemma: "run", forms: ["runs", "running"] },
    { id: "2", word: "look forward to", lemma: "look forward to" },
    { id: "3", word: "well-known", lemma: "well-known" },
  ]);

  it("matches inflected forms of saved words", () => {
    expect(matcher.matchWord("Running")).toBe("1");
    expect(matcher.matchWord("ran")).toBe("1");
    expect(matcher.matchWord("walk")).toBeUndefined();
    expect(matcher.matchWord("well-known")).toBe("3");
  });

  it("highlights every word of a saved multi-word phrase", () => {
    const tokens = tokenize("We are looking forward to it.");
    const matches = matcher.matchTokens(tokens);
    expect([...matches.entries()]).toEqual([[2, "2"], [3, "2"], [4, "2"]]);
  });
});


describe("expressions from one tapped word", () => {
  it("finds the expression around the tapped word, in any form", async () => {
    const { findExpression, expressionSurface } = await import("@/lib/text/lemma");
    const text = "The merchant was the proprietor of a dry goods shop.";
    const at = text.indexOf("dry");
    expect(findExpression(text, at, "dry goods")).toEqual({ start: at, end: at + "dry goods".length });
    expect(findExpression(text, text.indexOf("goods"), "dry goods")).toEqual({ start: at, end: at + "dry goods".length });
    const walked = "Every morning Anna walked down to the bank.";
    expect(walked.slice(...Object.values(findExpression(walked, walked.indexOf("walked"), "walk down")!) as [number, number])).toBe("walked down");
    // Not there as such: no expression.
    expect(findExpression("The land was dry and the goods were wet.", 13, "dry goods")).toBeNull();
    expect(expressionSurface("dry", text, "dry goods")).toBe("dry goods");
    expect(expressionSurface("dry", "The towel is dry.", "dry goods")).toBe("dry");
    expect(expressionSurface("bank", walked, "bank")).toBe("bank");
  });

  it("marks the whole expression for a tap on any of its words, and only the word otherwise", async () => {
    const { markedRangeForTap, tokenInMarkedRange } = await import("@/lib/text/lemma");
    const text = "They like to hang out at the river house.";
    const hang = { start: text.indexOf("hang"), end: text.indexOf("hang") + "hang".length };
    const out = { start: text.indexOf("out"), end: text.indexOf("out") + "out".length };
    const whole = { start: hang.start, end: out.end };
    // Tap on the first word and tap on the last word both mark the whole expression.
    expect(markedRangeForTap(text, hang, "hang out")).toEqual(whole);
    expect(markedRangeForTap(text, out, "hang out")).toEqual(whole);
    // A three-word expression: a tap on its middle word marks all three words.
    const three = "We are looking forward to it.";
    const forward = { start: three.indexOf("forward"), end: three.indexOf("forward") + "forward".length };
    expect(markedRangeForTap(three, forward, "look forward to")).toEqual({ start: three.indexOf("looking"), end: three.indexOf("to") + 2 });
    // No expression (single-word lemma, no lemma, or the expression is not there): the tapped word only.
    expect(markedRangeForTap(text, hang, "hang")).toEqual(hang);
    expect(markedRangeForTap(text, hang, null)).toEqual(hang);
    expect(markedRangeForTap(text, hang, "give up")).toEqual(hang);
    // Every word token inside the marked range is marked; words outside it are not.
    const { tokenize } = await import("@/lib/text/tokenize");
    const marked = tokenize(text).filter((t) => t.kind === "word" && tokenInMarkedRange(t.start, t.end, whole)).map((t) => t.text);
    expect(marked).toEqual(["hang", "out"]);
    expect(tokenInMarkedRange(hang.start, hang.end, null)).toBe(false);
  });

  it("an expression saved from one of its words colours only the whole expression", async () => {
    const { buildVocabularyMatcher } = await import("@/lib/text/lemma");
    const { tokenize } = await import("@/lib/text/tokenize");
    const m = buildVocabularyMatcher([{ id: "x", word: "dry", lemma: "dry goods", forms: ["dry"] }]);
    const tokens = tokenize("A dry goods shop. The towel is dry.");
    const matched = [...m.matchTokens(tokens).keys()];
    expect(matched).toEqual([1, 2]);
  });
});

describe("compareWords", () => {
  it("marks the words that differ, ignoring case and end punctuation", async () => {
    const { compareWords } = await import("@/lib/text/diff");
    const r = compareWords("I go to the school yesterday", "I went to school yesterday.");
    expect(r.mine.filter((w) => w.changed).map((w) => w.text)).toEqual(["go", "the"]);
    expect(r.right.filter((w) => w.changed).map((w) => w.text)).toEqual(["went"]);
    expect(compareWords("he is here", "He is here.").right.every((w) => !w.changed)).toBe(true);
  });
});

describe("punctuation is not graded", () => {
  it("drops a missing full stop and counts the answer as correct", async () => {
    const { withoutPunctuationNits } = await import("@/lib/ai/exercises");
    const ev = { score: 85, is_correct: true, corrected: "I like my dog.", mistakes: [{ category: "punctuation", description: "חסרה נקודה", wrong: "dog", correct: "dog." }] };
    const r = withoutPunctuationNits(ev as never, "I like my dog") as typeof ev;
    expect(r.mistakes).toEqual([]);
    expect(r.score).toBe(95);
    expect(r.corrected).toBe("I like my dog");
    const real = { score: 60, is_correct: true, corrected: "I went home.", mistakes: [{ category: "grammar", description: "x", wrong: "go", correct: "went" }] };
    expect(withoutPunctuationNits(real as never, "I go home")).toEqual(real);
  });
});
