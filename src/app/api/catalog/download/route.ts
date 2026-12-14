import { authedRoute, jsonError } from "@/lib/api/route";
import { downloadEpub } from "@/lib/catalog/gutenberg";

/** Slow public catalogues: allow more than the default function time. */
export const maxDuration = 30;

/**
 * Fetches a Project Gutenberg EPUB for the signed-in user (gutenberg.org does not allow
 * browser downloads from other sites). The browser then adds it like an uploaded file.
 */
export const GET = authedRoute(null, async (_ctx, _body, request) => {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return jsonError("bad_request", "Invalid book id.", 400);
  try {
    const buffer = await downloadEpub(id);
    return new Response(buffer, {
      headers: {
        "Content-Type": "application/epub+zip",
        "Content-Disposition": `attachment; filename="gutenberg-${id}.epub"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    const code = (error as Error).message;
    if (code === "not_found") return jsonError("not_found", "No EPUB edition of this book was found.", 404);
    if (code === "too_large") return jsonError("too_large", "This book file is too large.", 413);
    console.error("Catalog download failed", error);
    return jsonError("catalog_unavailable", "The book could not be downloaded right now.", 502);
  }
});
