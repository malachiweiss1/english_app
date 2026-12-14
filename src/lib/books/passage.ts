"use client";

import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { parseLocation } from "@/lib/reader/position";
import { getBookFile, openBookDocument } from "./index";
import type { BookFormat } from "./types";

export interface ReadPassage {
  bookId: string;
  title: string;
  /** Text that ends exactly at the reader's saved position (never beyond: no spoilers). */
  text: string;
  progress: number;
  chapterLabel?: string;
}

/**
 * Collects up to `maxChars` of text the learner has ALREADY read, walking backwards from
 * the saved reading position. Only this excerpt is sent to the AI — never the whole book.
 */
export async function getReadPassage(bookId: string, maxChars = 6000): Promise<ReadPassage | null> {
  const supabase = getSupabaseBrowserClient();
  const { data: book, error } = await supabase
    .from("books")
    .select("id, title, format, storage_path, section_weights, reading_positions(location, progress)")
    .eq("id", bookId)
    .single();
  if (error || !book) return null;
  const location = parseLocation(book.reading_positions?.location);
  if (!location) return null;

  const buffer = await getBookFile(book.id, book.storage_path);
  const doc = await openBookDocument(book.format as BookFormat, buffer, book.section_weights as number[] | null);
  try {
    const parts: string[] = [];
    let length = 0;
    let chapterLabel: string | undefined;
    for (let s = Math.min(location.section, doc.sectionCount - 1); s >= 0 && length < maxChars; s--) {
      const section = await doc.getSection(s);
      // In the current section, stop at the learner's "read up to here" mark (inclusive).
      const texts = section.blocks.map((b) => b.text);
      if (s === location.section) {
        texts.length = Math.min(location.block + 1, texts.length);
        const last = texts.length - 1;
        if (location.char !== undefined && last === location.block && last >= 0) {
          const end = texts[last].slice(location.char).search(/\s/);
          texts[last] = end < 0 ? texts[last] : texts[last].slice(0, location.char + end);
        }
      }
      const text = texts.join("\n");
      if (!chapterLabel) chapterLabel = doc.toc.filter((e) => e.section <= s).at(-1)?.title ?? section.title;
      parts.unshift(text);
      length += text.length;
    }
    const joined = parts.join("\n\n");
    return {
      bookId: book.id,
      title: book.title,
      text: joined.slice(-maxChars),
      progress: Number(book.reading_positions?.progress ?? 0),
      chapterLabel,
    };
  } finally {
    doc.destroy();
  }
}
