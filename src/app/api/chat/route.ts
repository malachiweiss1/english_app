import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { sendChatMessage } from "@/lib/ai/chat";

const body = z.object({
  conversationId: z.uuid().optional(),
  bookId: z.uuid().nullish(),
  message: z.string().min(1).max(2000),
  corrections: z.boolean().default(true),
  passage: z.string().max(6000).optional(),
  /** Words of the daily reading to bring into the conversation. */
  words: z.array(z.string().min(1).max(80)).max(20).optional(),
});

export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  const result = await sendChatMessage(supabase, userId, input, store);
  return NextResponse.json(result);
});
