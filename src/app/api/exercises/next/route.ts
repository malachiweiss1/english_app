import { after, NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { countFreshDaily, generateExerciseBatch, getNextExercise } from "@/lib/ai/exercises";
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
});

export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  let bookTitle: string | undefined;
  if (input.bookId) {
    const { data } = await supabase.from("books").select("title").eq("id", input.bookId).maybeSingle();
    bookTitle = data?.title;
  }
  const options = { bookId: input.bookId, passage: input.passage, passageProgress: input.passageProgress, bookTitle, chapterLabel: input.chapterLabel, dailySessionId: input.dailySessionId };
  const exercise = await getNextExercise(supabase, userId, input.type, options, store, input.excludeIds);

  // A daily reading's exercises stay ready: when only the last one is left, the next batch is
  // made after this answer is sent (the learner does not wait for it).
  const dailySessionId = input.dailySessionId;
  if (dailySessionId && (input.type !== "reading_comprehension" || input.passage)) {
    after(async () => {
      const left = await countFreshDaily(supabase, input.type, dailySessionId, [exercise.id, ...(input.excludeIds ?? [])]).catch(() => 1);
      if (left === 0) await generateExerciseBatch(supabase, userId, input.type, options, store).catch(() => undefined);
    });
  }
  return NextResponse.json({ exercise });
});
