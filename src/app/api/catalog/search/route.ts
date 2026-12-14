import { NextResponse } from "next/server";
import { authedRoute, jsonError } from "@/lib/api/route";
import { searchCatalog } from "@/lib/catalog/gutenberg";

/** Slow public catalogues: allow more than the default function time. */
export const maxDuration = 30;

/** Search Project Gutenberg (English books with an EPUB edition). */
export const GET = authedRoute(null, async (_ctx, _body, request) => {
  const url = new URL(request.url);
  const page = Math.min(50, Math.max(1, Number(url.searchParams.get("page")) || 1));
  try {
    const result = await searchCatalog(url.searchParams.get("q") ?? "", page, url.searchParams.get("topic") ?? undefined);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, max-age=600" } });
  } catch (error) {
    console.error("Catalog search failed", error);
    return jsonError("catalog_unavailable", "The book catalogue is not reachable right now.", 502);
  }
});
