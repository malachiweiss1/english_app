import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { getNextExercise } from "@/lib/ai/exercises";
import { exerciseTypeSchema } from "@/lib/ai/schemas";

const body = z.object({
  type: exerciseTypeSchema,
  bookId: z.uuid().nullish(),
  passage: z.string().max(12000).optional(),
  passageProgress: z.number().min(0).max(1).optional(),
  chapterLabel: z.string().max(300).optional(),
  excludeIds: z.array(z.uuid()).max(50).optional(),
  /** The daily reading session whose words the exercises are about. */
  dailySessionId: z.uuid().nullish(),
});

export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  let bookTitle: string | undefined;
  if (input.bookId) {
    const { data } = await supabase.from("books").select("title").eq("id", input.bookId).maybeSingle();
    bookTitle = data?.title;
  }
  const exercise = await getNextExercise(
    supabase,
    userId,
    input.type,
    { bookId: input.bookId, passage: input.passage, passageProgress: input.passageProgress, bookTitle, chapterLabel: input.chapterLabel, dailySessionId: input.dailySessionId },
    store,
    input.excludeIds,
  );
  return NextResponse.json({ exercise });
});
