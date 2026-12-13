import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { submitAnswer } from "@/lib/ai/exercises";

const body = z.object({
  exerciseId: z.uuid(),
  answer: z.string().min(1).max(5000),
});

export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  const result = await submitAnswer(supabase, userId, input.exerciseId, input.answer, store);
  return NextResponse.json(result);
});
