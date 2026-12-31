import { z } from "zod";

// ---------------------------------------------------------------------------
// Contextual translation
// ---------------------------------------------------------------------------

export const wordFamilyItem = z.object({
  form: z.string().min(1).max(60).describe("The English form, e.g. 'ran', 'running', 'runner'"),
  label_he: z.string().max(60).describe("Accurate short Hebrew grammatical label, e.g. 'עבר (V2)', 'רבים', 'הווה, גוף שלישי יחיד'"),
  translation_he: z.string().max(120).describe("Hebrew meaning of this form"),
  kind: z.enum(["inflection", "related"]).describe("inflection = same word inflected; related = other word from the same root"),
  example_en: z.string().max(200).describe("A short, simple sentence that uses exactly this form"),
  example_he: z.string().max(200).describe("Hebrew translation of example_en"),
});

/** Stored entries saved before per-form examples existed have no example fields. */
const storedWordFamilyItem = wordFamilyItem.extend({
  example_en: z.string().max(200).optional(),
  example_he: z.string().max(200).optional(),
});

export const keyWordItem = z.object({
  word: z.string().min(1).max(60).describe("The word or expression exactly as it appears in the selection"),
  lemma: z.string().min(1).max(60).describe("Its dictionary form"),
  translation_he: z.string().min(1).max(120).describe("Its Hebrew meaning in THIS sentence"),
  part_of_speech: z.string().max(40),
  definition_en: z.string().max(200).describe("Short learner-friendly English definition of this sense"),
});
export type KeyWord = z.infer<typeof keyWordItem>;

export const translationSchema = z.object({
  phrase_type: z.enum(["word", "phrasal_verb", "idiom", "collocation", "phrase", "sentence"]),
  translation_he: z.string().min(1).max(500).describe("Hebrew translation that fits THIS context"),
  alternatives_he: z.array(z.string().max(200)).max(3).describe("Other common Hebrew meanings, may be empty"),
  lemma: z.string().min(1).max(200).describe("Dictionary form (base form). For phrases, the base phrase."),
  part_of_speech: z.string().max(40).describe("noun, verb, adjective, adverb, phrasal verb, idiom, sentence, ..."),
  definition_en: z.string().max(400).describe("Short learner-friendly English definition for this sense"),
  example_en: z.string().max(300).describe("A new, simple example sentence using the same sense"),
  example_he: z.string().max(300).describe("Hebrew translation of example_en"),
  ipa: z.string().max(100).describe("IPA pronunciation of the lemma, or empty string"),
  forms: z.array(z.string().max(60)).max(8).describe("Other inflected forms of the lemma"),
  note: z.string().max(400).describe("Short usage/grammar note (e.g. contraction, tense), or empty string"),
  word_family: z.array(wordFamilyItem).max(12).describe("Inflections and related words of the lemma; empty for sentences"),
  key_words: z
    .array(keyWordItem)
    .max(8)
    .default([])
    .describe("Selections of 2+ words only: the hard words that block understanding; [] for a single word"),
});
export type TranslationResult = z.infer<typeof translationSchema>;
export type WordFamilyItem = z.infer<typeof storedWordFamilyItem>;

export function parseWordFamily(value: unknown): WordFamilyItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = storedWordFamilyItem.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

export const EXERCISE_TYPES = [
  "translation",
  "fill_blank",
  "grammar_correction",
  "sentence_construction",
  "reading_comprehension",
  "free_writing",
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];
export const exerciseTypeSchema = z.enum(EXERCISE_TYPES);

export const MISTAKE_CATEGORIES = [
  "verb_tense", "preposition", "article", "word_order", "spelling", "vocabulary",
  "sentence_structure", "agreement", "punctuation", "word_choice", "other",
] as const;
export type MistakeCategory = (typeof MISTAKE_CATEGORIES)[number];

export const translationItem = z.object({
  hebrew: z.string().min(2).max(400),
  reference_en: z.string().min(2).max(400),
  alternatives_en: z.array(z.string().max(400)).max(4),
  target_words: z.array(z.string().max(80)).max(5).describe("English vocabulary the sentence practises"),
  skills: z.array(z.enum(MISTAKE_CATEGORIES)).max(3),
});

export const fillBlankItem = z.object({
  sentence: z.string().min(5).max(400).describe("English sentence with exactly one blank written as ___"),
  answer: z.string().min(1).max(80),
  options: z.array(z.string().max(80)).length(4).describe("4 options including the answer"),
  hint_he: z.string().max(200).describe("Hebrew meaning of the missing word"),
  explanation: z.string().max(300),
});

export const grammarItem = z.object({
  incorrect: z.string().min(5).max(400),
  corrected: z.string().min(5).max(400),
  hint: z.string().max(200).describe("Gentle hint about what to check, without giving the answer"),
  explanation: z.string().max(400),
  skills: z.array(z.enum(MISTAKE_CATEGORIES)).min(1).max(3),
});

export const sentenceConstructionItem = z.object({
  target_word: z.string().min(1).max(80),
  translation_he: z.string().max(200),
  part_of_speech: z.string().max(40),
  definition_en: z.string().max(300),
  instruction: z.string().max(300).describe("Short task, e.g. 'Write a sentence about your day using ...'"),
  example: z.string().max(400),
});

export const comprehensionItem = z.object({
  question: z.string().min(5).max(400),
  options: z.array(z.string().max(300)).length(4),
  correct_index: z.number().int().min(0).max(3),
  explanation: z.string().max(400),
  quote: z.string().max(400).describe("Short supporting quote from the passage"),
});

export const freeWritingItem = z.object({
  task: z.string().min(10).max(500),
  min_words: z.number().int().min(20).max(400),
  max_words: z.number().int().min(40).max(600),
  tips: z.array(z.string().max(200)).max(3),
});

export const batchSchemas = {
  translation: z.object({ items: z.array(translationItem).min(1).max(8) }),
  fill_blank: z.object({ items: z.array(fillBlankItem).min(1).max(8) }),
  grammar_correction: z.object({ items: z.array(grammarItem).min(1).max(8) }),
  sentence_construction: z.object({ items: z.array(sentenceConstructionItem).min(1).max(8) }),
  reading_comprehension: z.object({ items: z.array(comprehensionItem).min(1).max(6) }),
  free_writing: z.object({ items: z.array(freeWritingItem).min(1).max(3) }),
} as const;

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export const mistakeSchema = z.object({
  category: z.enum(MISTAKE_CATEGORIES),
  description: z.string().max(300).describe("Short explanation IN HEBREW of the rule (quote English words as they are)"),
  wrong: z.string().max(200).describe("The exact wrong words, copied from the learner's answer"),
  correct: z.string().max(200).describe("The fixed words; must appear exactly in `corrected`"),
});
export type Mistake = z.infer<typeof mistakeSchema>;

export const evaluationSchema = z.object({
  score: z.number().int().min(0).max(100),
  is_correct: z.boolean().describe("True if the answer is acceptable (meaning preserved, no serious errors)"),
  corrected: z.string().max(1500).describe("The learner's answer with EVERY listed correction applied and nothing else changed; keeps the full meaning of the task"),
  alternatives: z.array(z.string().max(400)).max(3).describe("Other natural ways to say it"),
  explanation: z.string().max(800).describe("Short, encouraging explanation in simple English"),
  explanation_he: z.string().max(600).describe("The same explanation briefly in Hebrew"),
  criteria: z.object({
    meaning: z.number().int().min(0).max(100),
    grammar: z.number().int().min(0).max(100),
    vocabulary: z.number().int().min(0).max(100),
    naturalness: z.number().int().min(0).max(100),
    spelling: z.number().int().min(0).max(100),
  }),
  mistakes: z.array(mistakeSchema).max(8),
  strengths: z.array(z.string().max(200)).max(4),
});
export type Evaluation = z.infer<typeof evaluationSchema>;

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

export const chatReplySchema = z.object({
  reply: z.string().min(1).max(3000),
  corrections: z.array(z.object({
    original: z.string().max(300),
    corrected: z.string().max(300),
    explanation: z.string().max(300),
    category: z.enum(MISTAKE_CATEGORIES),
  })).max(5),
});
export type ChatReply = z.infer<typeof chatReplySchema>;

// ---------------------------------------------------------------------------
// End-of-session summary for a spoken (or typed-fallback) conversation
// ---------------------------------------------------------------------------

export const conversationSummarySchema = z.object({
  summary_he: z.string().min(1).max(1000).describe("Two or three encouraging sentences in Hebrew: how the conversation went and what to focus on next"),
  mistakes: z.array(z.object({
    original: z.string().max(300).describe("The learner's exact words that contain the mistake, copied from the transcript"),
    corrected: z.string().max(300).describe("The same words, corrected"),
    explanation: z.string().max(300).describe("Short explanation in Hebrew"),
    category: z.enum(MISTAKE_CATEGORIES),
  })).max(8).describe("The most useful mistakes from the WHOLE conversation, most important first"),
  vocabulary: z.array(z.object({
    word: z.string().max(80).describe("A useful English word or expression from the conversation"),
    meaning_he: z.string().max(200).describe("Its Hebrew meaning"),
    example: z.string().max(300).describe("A short example sentence using it"),
  })).max(8).describe("Useful words the learner used well or met in the conversation"),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

// ---------------------------------------------------------------------------
// Client-facing exercise payloads (no solutions)
// ---------------------------------------------------------------------------

export type ExercisePrompt =
  | { type: "translation"; hebrew: string; target_words: string[] }
  | { type: "fill_blank"; sentence: string; options: string[]; hint_he: string }
  | { type: "grammar_correction"; incorrect: string; hint: string }
  | { type: "sentence_construction"; target_word: string; translation_he: string; part_of_speech: string; definition_en: string; instruction: string }
  | { type: "reading_comprehension"; question: string; options: string[]; book_title?: string }
  | { type: "free_writing"; task: string; min_words: number; max_words: number; tips: string[] };

// ---------------------------------------------------------------------------
// "Where was I?" recap of the text read so far
// ---------------------------------------------------------------------------

export const recapSchema = z.object({
  summary_he: z.string().min(1).max(1500).describe("Hebrew summary of the passage, 4-7 sentences, most weight on the end"),
  last_scene_he: z.string().max(600).describe("Hebrew: exactly where the reader stopped — the last moment of the passage"),
  characters: z.array(z.object({
    name: z.string().max(80).describe("Name as written in the book (English)"),
    who_he: z.string().max(200).describe("Hebrew: who they are / their role so far"),
  })).max(6),
  key_terms: z.array(z.object({
    en: z.string().max(60),
    he: z.string().max(120),
  })).max(5).describe("Up to 5 English words from the passage that help follow the story, with Hebrew meaning"),
});
export type Recap = z.infer<typeof recapSchema>;

// ---------------------------------------------------------------------------
// Daily reading: all marked words of the day's passage translated in one request,
// and a short Hebrew summary of the passage for tomorrow.
// ---------------------------------------------------------------------------

/** What the model is asked for (lengths are guidance only: answers are trimmed, never rejected). */
export const dailyWordItem = z.object({
  index: z.number().int().describe("The number of the word in the list"),
  phrase_type: z.enum(["word", "phrasal_verb", "idiom", "collocation", "phrase"]),
  translation_he: z.string().describe("Hebrew meaning that fits THIS sentence (short)"),
  lemma: z.string().describe("Dictionary form; for a phrasal verb or idiom, the whole expression"),
  part_of_speech: z.string().describe("noun, verb, adjective, ..."),
  definition_en: z.string().describe("Very short learner-friendly English definition of this sense (max ~8 words)"),
  note: z.string().describe("A few words of usage note (e.g. part of 'hold in' = להתאפק), or empty string"),
});
export const dailyWordsSchema = z.object({ items: z.array(dailyWordItem) });
export type DailyWordItem = z.infer<typeof dailyWordItem> & { example_en?: string; example_he?: string };

/** The answer as checked: the list must be there; each item is checked on its own. */
export const dailyWordsAnswer = z.object({ items: z.array(z.unknown()) });

const clip = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, max) : v === null || v === undefined ? "" : v), z.string());

/** One item of the answer, forgiving: over-long text is cut, a missing optional field is empty. */
export const lenientDailyWordItem = z.object({
  index: z.coerce.number().int().min(0).max(199),
  phrase_type: z.preprocess((v) => (["word", "phrasal_verb", "idiom", "collocation", "phrase"].includes(v as string) ? v : "word"), z.enum(["word", "phrasal_verb", "idiom", "collocation", "phrase"])),
  translation_he: clip(300).pipe(z.string().min(1)),
  lemma: clip(120).pipe(z.string().min(1)),
  part_of_speech: clip(40),
  definition_en: clip(300),
  example_en: clip(200),
  example_he: clip(200),
  note: clip(300),
});

export const dailySummaryAnswer = z.object({
  summary_he: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 1500) : v), z.string().min(1)),
  /** Checked one by one (lenientDailyPhrase): a bad item is dropped, not the answer. */
  phrases: z.preprocess((v) => (Array.isArray(v) ? v : []), z.array(z.unknown())),
});

const phraseTypes = ["phrasal_verb", "idiom", "collocation", "phrase"] as const;

export const dailyPhraseItem = z.object({
  text: z.string().describe("The expression copied EXACTLY as written in the passage (same words, spelling and inflection, contiguous), e.g. 'lay down', 'looked up', 'at once'"),
  lemma: z.string().describe("Its dictionary form, e.g. 'lie down', 'look up'"),
  phrase_type: z.enum(phraseTypes),
  translation_he: z.string().describe("Hebrew meaning of the whole expression in this passage (short)"),
  part_of_speech: z.string().describe("phrasal verb, idiom, expression, ..."),
  definition_en: z.string().describe("Very short learner-friendly definition (max ~8 words)"),
});

export const lenientDailyPhrase = z.object({
  text: clip(80).pipe(z.string().min(3)),
  lemma: clip(80).pipe(z.string().min(1)),
  phrase_type: z.preprocess((v) => (phraseTypes.includes(v as never) ? v : "phrase"), z.enum(phraseTypes)),
  translation_he: clip(200).pipe(z.string().min(1)),
  part_of_speech: clip(40),
  definition_en: clip(300),
});

export const dailySummarySchema = z.object({
  summary_he: z.string().describe("Hebrew summary of the passage, 3-6 sentences"),
  phrases: z.array(dailyPhraseItem).describe("Multi-word expressions of the passage whose meaning is not the sum of its words; [] if none"),
});
