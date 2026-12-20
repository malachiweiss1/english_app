import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { dailyStationProgress, getNextExercise } from "@/lib/ai/exercises";
import { exerciseTypeSchema } from "@/lib/ai/schemas";

export const maxDuration = 60;

const body = z.object({
  type: exerciseTypeSchema,
  bookId: z.uuid().nullish(),
  passage: z.string().max(12000).optional(),
  passageProgress: z.number().min(0).max(1).optional(),
  chapterLabel: z.string().max(300).optional(),
  excludeIds: z.array(z.uuid()).max(50).optional(),
  /** The daily reading session whose words the exercises are about. */
  dailySessionId: z.uuid().nullish(),
  /** A completed daily station: make more exercises. */
  more: z.boolean().optional(),
});

export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  let bookTitle: string | undefined;
  if (input.bookId) {
    const { data } = await supabase.from("books").select("title").eq("id", input.bookId).maybeSingle();
    bookTitle = data?.title;
  }
  const options = {
    bookId: input.bookId, passage: input.passage, passageProgress: input.passageProgress, bookTitle,
    chapterLabel: input.chapterLabel, dailySessionId: input.dailySessionId, more: input.more,
  };
  const exercise = await getNextExercise(supabase, userId, input.type, options, store, input.excludeIds);
  // A daily reading's station: how far it is to 100% (null exercise = every one answered right).
  if (input.dailySessionId) {
    const progress = await dailyStationProgress(supabase, input.type, input.dailySessionId);
    return NextResponse.json({ exercise, progress });
  }
  return NextResponse.json({ exercise });
});
