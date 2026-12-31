import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { LIVE_SCENARIOS, finishConversationSession } from "@/lib/ai/live";

const body = z.object({
  scenario: z.enum(LIVE_SCENARIOS),
  mode: z.enum(["voice", "typed"]),
  durationSeconds: z.number().min(0).max(7200),
  transcript: z
    .array(z.object({ role: z.enum(["user", "model"]), text: z.string().max(8000) }))
    .max(400),
});

/**
 * Ends a conversation-mode session (voice or typed fallback): produces the
 * corrections summary and saves the session to the practice history. Saving is
 * best-effort — before the conversation_sessions migration is applied the
 * summary is still returned, with saved=false.
 */
export const POST = authedRoute(body, async ({ supabase, userId, store }, input) => {
  const result = await finishConversationSession(supabase, userId, store, {
    scenario: input.scenario,
    mode: input.mode,
    durationSeconds: input.durationSeconds,
    transcript: input.transcript,
  });
  return NextResponse.json(result);
});
