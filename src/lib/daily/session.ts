"use client";

import { useQuery } from "@tanstack/react-query";
import { getBookFile, openBookDocument } from "@/lib/books";
import type { BookDocument } from "@/lib/books/types";
import type { TranslationResult } from "@/lib/ai/schemas";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { parseLocation, pickLatestPosition, readLocalPosition, type ReaderLocation, type StoredPosition } from "@/lib/reader/position";
import type { ParagraphRef } from "./chunk";
import { DEFAULT_DAILY_WORDS } from "./chunk";

export type DailyStatus = "marking" | "reading" | "practice" | "done";

/** A word the learner marked in today's passage (character offsets in its paragraph). */
export interface DailyMark extends ParagraphRef {
  start: number;
  end: number;
  surface: string;
  sentence: string;
}

/** A prepared meaning, and the vocabulary entry it was saved as. */
export type DailyTranslation = TranslationResult & { vocabulary_id?: string; surface?: string; sentence?: string };

export interface DailySession {
  id: string;
  session_date: string;
  book_id: string | null;
  book_title: string | null;
  start_loc: ParagraphRef;
  end_loc: ParagraphRef;
  word_count: number;
  status: DailyStatus;
  marks: DailyMark[];
  translations: Record<string, DailyTranslation>;
  summary_he: string | null;
  practice: { correct: number; total: number } | null;
}

export interface DailyState {
  today: string;
  session: DailySession | null;
  previous: DailySession | null;
}

export const dailyKey = ["daily-state"] as const;

export function useDailyState() {
  return useQuery({
    queryKey: dailyKey,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().rpc("get_daily_state");
      if (error) throw error;
      return data as unknown as DailyState;
    },
  });
}

/** The daily words target: the "reading_words" goal, about 200 words by default. */
export function useDailyTarget() {
  return useQuery({
    queryKey: ["daily-target"],
    queryFn: async () => {
      const { data } = await getSupabaseBrowserClient().from("daily_goals").select("target").eq("goal_type", "reading_words").maybeSingle();
      return data?.target ?? DEFAULT_DAILY_WORDS;
    },
  });
}

export async function updateDailySession(id: string, patch: Partial<Omit<DailySession, "id">>) {
  const { error } = await getSupabaseBrowserClient()
    .from("daily_sessions")
    .update({ ...patch, updated_at: new Date().toISOString() } as never)
    .eq("id", id);
  if (error) throw error;
}

export interface OpenedBook {
  id: string;
  title: string;
  doc: BookDocument;
  /** The latest reading mark (this device or the server). */
  position: StoredPosition | null;
}

/** Opens a book's file (cached on the device after the first download) and its reading mark. */
export async function openBookForDaily(bookId: string): Promise<OpenedBook> {
  const supabase = getSupabaseBrowserClient();
  const { data: book, error } = await supabase.from("books").select("*, reading_positions(*)").eq("id", bookId).single();
  if (error) throw error;
  const buffer = await getBookFile(book.id, book.storage_path);
  const doc = await openBookDocument(book.format as "pdf" | "epub" | "txt", buffer, book.section_weights as number[] | null);
  const row = book.reading_positions as { location: unknown; progress: number; mode: string; updated_at: string } | null;
  const location: ReaderLocation | null = parseLocation(row?.location);
  const remote: StoredPosition | null = row && location
    ? { location, progress: Number(row.progress), mode: row.mode as "text" | "layout", updatedAt: row.updated_at }
    : null;
  return { id: book.id, title: book.title, doc, position: pickLatestPosition(readLocalPosition(book.id), remote) };
}
