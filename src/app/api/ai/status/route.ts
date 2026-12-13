import { NextResponse } from "next/server";
import { authedRoute } from "@/lib/api/route";
import { getAiStatus } from "@/lib/ai/generate";

export const GET = authedRoute(null, async ({ store }) => NextResponse.json(await getAiStatus(store)));
