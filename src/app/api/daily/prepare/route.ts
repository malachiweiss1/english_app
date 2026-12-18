import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { AiError } from "@/lib/ai/errors";
import { MAX_DAILY_WORDS, MAX_SUMMARY_CHARS, summarizeDailyPassage, translateDailyWords } from "@/lib/ai/daily";

export const maxDuration = 60;

const body = z.object({
  words: z.array(z.object({ surface: z.string().min(1).max(100), sentence: z.string().max(1200) })).max(MAX_DAILY_WORDS),
  /** The passage itself, for the summary (omitted when it already has one). */
  passage: z.string().max(MAX_SUMMARY_CHARS + 2000).optional(),
  bookTitle: z.string().max(500).optional(),
});

/**
 * Daily reading, "done marking": every marked word translated in its sentence, and the
 * passage summarised in Hebrew. Only the passage and the words are sent — never the book.
 */
export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  const [translations, summary] = await Promise.all([
    translateDailyWords(supabase, userId, input.words, store),
    // The summary is a bonus: a failure there never blocks the translations.
    input.passage
      ? summarizeDailyPassage(input.passage, input.bookTitle, store).catch((e: unknown) => (e instanceof AiError ? null : Promise.reject(e)))
      : Promise.resolve(null),
  ]);
  return NextResponse.json({ translations, summary_he: summary });
});
