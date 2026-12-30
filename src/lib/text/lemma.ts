import { normalizeWord, tokenize, type Token } from "./tokenize";

/**
 * Lightweight, dictionary-free lemma candidates used to recognise inflected forms of
 * saved vocabulary (highlighting) and to find cached translations offline. The model
 * provides the authoritative lemma when a word is translated.
 */

const IRREGULAR: Record<string, string> = {
  am: "be", is: "be", are: "be", was: "be", were: "be", been: "be", being: "be",
  has: "have", had: "have", having: "have", does: "do", did: "do", done: "do",
  went: "go", gone: "go", goes: "go", said: "say", made: "make", took: "take", taken: "take",
  came: "come", saw: "see", seen: "see", knew: "know", known: "know", got: "get", gotten: "get",
  gave: "give", given: "give", found: "find", thought: "think", told: "tell", became: "become",
  left: "leave", felt: "feel", brought: "bring", began: "begin", begun: "begin", kept: "keep",
  held: "hold", wrote: "write", written: "write", stood: "stand", heard: "hear", meant: "mean",
  met: "meet", ran: "run", paid: "pay", sat: "sit", spoke: "speak", spoken: "speak", lay: "lie",
  lain: "lie", led: "lead", grew: "grow", grown: "grow", lost: "lose", fell: "fall", fallen: "fall",
  sent: "send", built: "build", understood: "understand", drew: "draw", drawn: "draw", broke: "break",
  broken: "break", spent: "spend", rose: "rise", risen: "rise", drove: "drive", driven: "drive",
  bought: "buy", wore: "wear", worn: "wear", chose: "choose", chosen: "choose", sought: "seek",
  threw: "throw", thrown: "throw", caught: "catch", dealt: "deal", won: "win", forgot: "forget",
  forgotten: "forget", ate: "eat", eaten: "eat", fought: "fight", taught: "teach", slept: "sleep",
  sold: "sell", flew: "fly", flown: "fly", hid: "hide", hidden: "hide", shook: "shake", shaken: "shake",
  sang: "sing", sung: "sing", swam: "swim", swum: "swim", rode: "ride", ridden: "ride", woke: "wake",
  woken: "wake", stole: "steal", stolen: "steal", froze: "freeze", frozen: "freeze", struck: "strike",
  bit: "bite", bitten: "bite", hung: "hang", fed: "feed", fled: "flee", bound: "bind", wound: "wind",
  ground: "grind", dug: "dig", clung: "cling", swore: "swear", sworn: "swear", tore: "tear", torn: "tear",
  bore: "bear", borne: "bear", born: "bear", forgave: "forgive", forgiven: "forgive", shone: "shine",
  men: "man", women: "woman", children: "child", feet: "foot", teeth: "tooth", mice: "mouse",
  geese: "goose", people: "person", lives: "life", wives: "wife", knives: "knife", leaves: "leaf",
  wolves: "wolf", halves: "half", selves: "self", better: "good", best: "good", worse: "bad",
  worst: "bad", further: "far", farther: "far", furthest: "far", less: "little", least: "little",
  more: "much", most: "much",
};

const CONTRACTION_SUFFIXES = ["n't", "'re", "'ve", "'ll", "'d", "'m", "'s"];
const NEGATIONS: Record<string, string> = { "won't": "will", "can't": "can", "shan't": "shall", "ain't": "be" };
const VOWELS = /[aeiou]/;

export function lemmaCandidates(word: string): string[] {
  const w = normalizeWord(word);
  const out = new Set<string>([w]);
  const add = (s: string) => {
    if (s.length >= 2 || s === "a" || s === "i") out.add(s);
  };

  if (NEGATIONS[w]) add(NEGATIONS[w]);
  for (const suffix of CONTRACTION_SUFFIXES) {
    if (w.endsWith(suffix) && w.length > suffix.length) add(w.slice(0, -suffix.length));
  }
  if (w.endsWith("s'")) add(w.slice(0, -1));

  const bases = [...out];
  for (const base of bases) {
    if (IRREGULAR[base]) add(IRREGULAR[base]);
    if (base.endsWith("ies") && base.length > 4) add(base.slice(0, -3) + "y");
    if (base.endsWith("es") && base.length > 3) add(base.slice(0, -2));
    if (base.endsWith("s") && !base.endsWith("ss") && base.length > 3) add(base.slice(0, -1));
    if (base.endsWith("ied") && base.length > 4) add(base.slice(0, -3) + "y");
    if (base.endsWith("ed") && base.length > 3) {
      const stem = base.slice(0, -2);
      add(stem);
      add(stem + "e");
      if (/(.)\1$/.test(stem) && !/(ll|ss|ff|zz)$/.test(stem)) add(stem.slice(0, -1));
    }
    if (base.endsWith("ing") && base.length > 4) {
      const stem = base.slice(0, -3);
      add(stem);
      if (VOWELS.test(stem)) add(stem + "e");
      if (/(.)\1$/.test(stem) && !/(ll|ss|ff|zz)$/.test(stem)) add(stem.slice(0, -1));
      if (stem.endsWith("y")) add(stem.slice(0, -1) + "ie");
    }
    if (base.endsWith("ier") && base.length > 4) add(base.slice(0, -3) + "y");
    if (base.endsWith("iest") && base.length > 5) add(base.slice(0, -4) + "y");
    if (base.endsWith("er") && base.length > 4) {
      const stem = base.slice(0, -2);
      add(stem);
      add(stem + "e");
      if (/(.)\1$/.test(stem)) add(stem.slice(0, -1));
    }
    if (base.endsWith("est") && base.length > 5) {
      const stem = base.slice(0, -3);
      add(stem);
      add(stem + "e");
      if (/(.)\1$/.test(stem)) add(stem.slice(0, -1));
    }
    if (base.endsWith("ily") && base.length > 5) add(base.slice(0, -3) + "y");
    if (base.endsWith("ly") && base.length > 4) add(base.slice(0, -2));
  }
  return [...out];
}

export interface VocabularyMatcherEntry {
  id: string;
  word: string;
  lemma: string;
  forms?: string[] | null;
}

/**
 * Builds a matcher that tells whether a token belongs to saved vocabulary,
 * including multi-word phrases ("look forward to").
 */
export function buildVocabularyMatcher(entries: VocabularyMatcherEntry[]) {
  const single = new Map<string, string>();
  const phrases: { words: string[]; id: string }[] = [];

  for (const entry of entries) {
    const forms = [entry.word, entry.lemma, ...(entry.forms ?? [])].map(normalizeWord).filter(Boolean);
    // An expression ("dry goods") is matched only as a whole, never by one of its words.
    const expression = /\s/.test(entry.lemma.trim());
    for (const form of forms) {
      const parts = form.split(/\s+/);
      if (parts.length > 1) phrases.push({ words: parts, id: entry.id });
      else if (!expression && !single.has(form)) single.set(form, entry.id);
    }
  }
  phrases.sort((a, b) => b.words.length - a.words.length);

  function matchWord(word: string): string | undefined {
    for (const candidate of lemmaCandidates(word)) {
      const id = single.get(candidate);
      if (id) return id;
    }
    return undefined;
  }

  /** Returns vocabulary ids keyed by word-token index for a tokenised block. */
  function matchTokens(tokens: Token[]): Map<number, string> {
    const result = new Map<number, string>();
    const words = tokens.filter((t): t is Extract<Token, { kind: "word" }> => t.kind === "word");
    if (phrases.length) {
      for (let i = 0; i < words.length; i++) {
        for (const phrase of phrases) {
          if (i + phrase.words.length > words.length) continue;
          let ok = true;
          for (let k = 0; k < phrase.words.length && ok; k++) {
            const candidates = lemmaCandidates(words[i + k].text);
            ok = candidates.includes(phrase.words[k]);
          }
          if (ok) {
            for (let k = 0; k < phrase.words.length; k++) result.set(words[i + k].index, phrase.id);
            break;
          }
        }
      }
    }
    for (const w of words) {
      if (result.has(w.index)) continue;
      const id = matchWord(w.text);
      if (id) result.set(w.index, id);
    }
    return result;
  }

  return { matchWord, matchTokens, size: single.size + phrases.length };
}

/**
 * Where a multi-word expression ("dry goods", "walk down") stands in a text around a tapped
 * word: the character range of its words, written in any form ("walked down"), when they are
 * next to each other and include the tapped word. Null when the expression is not there as such.
 */
export function findExpression(text: string, tappedStart: number, expression: string): { start: number; end: number } | null {
  const parts = expression.split(/\s+/).map(normalizeWord).filter(Boolean);
  if (parts.length < 2) return null;
  const words = tokenize(text).filter((t): t is Extract<Token, { kind: "word" }> => t.kind === "word");
  const tapped = words.findIndex((w) => w.start <= tappedStart && tappedStart < w.end);
  if (tapped < 0) return null;
  for (let first = Math.max(0, tapped - parts.length + 1); first <= tapped; first++) {
    if (first + parts.length > words.length) break;
    const ok = parts.every((part, k) => lemmaCandidates(words[first + k].text).includes(part));
    if (ok) return { start: words[first].start, end: words[first + parts.length - 1].end };
  }
  return null;
}

export interface MarkedRange {
  start: number;
  end: number;
}

/**
 * The range to mark as the current selection for a tap: when the tap resolves to a
 * multi-word expression, the expression's whole range — whichever of its words was
 * tapped; otherwise the tapped range itself, unchanged.
 */
export function markedRangeForTap(text: string, tapped: MarkedRange, expression: string | null | undefined): MarkedRange {
  if (!expression) return { start: tapped.start, end: tapped.end };
  return findExpression(text, tapped.start, expression) ?? { start: tapped.start, end: tapped.end };
}

/** Whether a word token (by character offsets) lies fully inside a marked range. */
export function tokenInMarkedRange(tokenStart: number, tokenEnd: number, range: MarkedRange | null | undefined): boolean {
  return range != null && tokenStart >= range.start && tokenEnd <= range.end;
}

/**
 * The text to keep for a saved word: when a single tapped word is part of an expression
 * ("dry" of "dry goods"), the whole expression as written in the sentence; else the word.
 */
export function expressionSurface(surface: string, sentence: string | null | undefined, lemma: string): string {
  const word = surface.trim();
  if (/\s/.test(word) || !/\s/.test(lemma.trim()) || !sentence) return word;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of sentence.matchAll(new RegExp(`(?<![\\p{L}'’])${escaped}(?![\\p{L}'’])`, "giu"))) {
    const found = findExpression(sentence, m.index ?? 0, lemma);
    if (found) return sentence.slice(found.start, found.end);
  }
  return word;
}

/** True when a saved entry is an expression although its stored word is one of its words. */
export function isExpression(lemma: string): boolean {
  return /\s/.test(lemma.trim());
}
