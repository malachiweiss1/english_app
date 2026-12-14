import { NextResponse } from "next/server";
import { authedRoute } from "@/lib/api/route";
import { getAiConfig } from "@/lib/ai/config";
import { listGeminiModels } from "@/lib/ai/gemini";

/** Lists the Gemini models available to the server's key, so a valid GEMINI_MODEL can be chosen. */
export const GET = authedRoute(null, async () => {
  const config = getAiConfig();
  const models = await listGeminiModels(config);
  return NextResponse.json({ current: config.model, currentAvailable: models.some((m) => m.name === config.model), models });
});
