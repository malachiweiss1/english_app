import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { translateInContext } from "@/lib/ai/translate";

const body = z.object({
  selection: z.string().min(1).max(1000),
  sentence: z.string().max(3000).default(""),
  before: z.string().max(1000).optional(),
  retry: z.boolean().optional(),
  full: z.boolean().optional(),
});

/** Contextual translation. Only the selection and its sentence are sent — never the book. */
export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  const output = await translateInContext(supabase, userId, input, store);
  return NextResponse.json(output);
});
