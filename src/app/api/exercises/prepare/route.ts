import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { prepareDailyExercises } from "@/lib/ai/exercises";
import { exerciseTypeSchema } from "@/lib/ai/schemas";

export const maxDuration = 60;

const body = z.object({
  type: exerciseTypeSchema,
  dailySessionId: z.uuid(),
  bookId: z.uuid().nullish(),
  /** The day's passage (for comprehension questions and writing tasks about it). */
  passage: z.string().max(12000).optional(),
});

/**
 * Makes a daily reading's exercises of one type ahead of time, so practising needs no
 * waiting. Does nothing when some are still unanswered.
 */
export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  let bookTitle: string | undefined;
  if (input.bookId) {
    const { data } = await supabase.from("books").select("title").eq("id", input.bookId).maybeSingle();
    bookTitle = data?.title;
  }
  const ready = await prepareDailyExercises(
    supabase,
    userId,
    input.type,
    { bookId: input.bookId, passage: input.passage, bookTitle, dailySessionId: input.dailySessionId },
    store,
  );
  return NextResponse.json({ ready });
});
