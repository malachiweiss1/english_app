import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";

const body = z.object({
  exerciseId: z.uuid(),
  rating: z.enum(["easy", "hard"]),
});

/** "Too easy" / "Too hard": moves the level for this exercise type by one step. No AI call. */
export const POST = authedRoute(body, async ({ supabase }, input) => {
  const { data, error } = await supabase.rpc("rate_exercise_difficulty", { p_exercise_id: input.exerciseId, p_rating: input.rating });
  if (error) throw error;
  return NextResponse.json({ level: data });
});
