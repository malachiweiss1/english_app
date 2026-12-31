import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { LIVE_SCENARIOS, mintLiveToken } from "@/lib/ai/live";

const body = z.object({
  scenario: z.enum(LIVE_SCENARIOS),
});

/**
 * Mints a single-use ephemeral token for a Gemini Live voice session. The token
 * carries the whole session setup locked in server-side; the browser connects
 * to Google with it and the API key never leaves the server.
 */
export const POST = authedRoute(body, async ({ store }, input) => {
  const token = await mintLiveToken(store, input.scenario);
  return NextResponse.json(token);
});
