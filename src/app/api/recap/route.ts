import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/lib/api/route";
import { MAX_RECAP_CHARS, recapPassage } from "@/lib/ai/recap";

const body = z.object({
  bookId: z.uuid(),
  passage: z.string().min(1).max(MAX_RECAP_CHARS + 2000),
  chapterLabel: z.string().max(300).optional(),
});

/** "Where was I?": an AI recap of the text read so far (only text before the reader's mark). */
export const POST = authedRoute(body, async ({ supabase, store }, input) => {
  const { data: book } = await supabase.from("books").select("title").eq("id", input.bookId).maybeSingle();
  if (!book) return NextResponse.json({ error: "not_found", message: "Book not found." }, { status: 404 });
  const recap = await recapPassage({ passage: input.passage, bookTitle: book.title, chapterLabel: input.chapterLabel }, store);
  return NextResponse.json({ recap });
});
