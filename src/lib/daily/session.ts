"use client";

import { useQuery } from "@tanstack/react-query";
import { getBookFile, openBookDocument } from "@/lib/books";
import type { BookDocument } from "@/lib/books/types";
import type { TranslationResult } from "@/lib/ai/schemas";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { parseLocation, pickLatestPosition, readLocalPosition, type ReaderLocation, type StoredPosition } from "@/lib/reader/position";
import type { ParagraphRef } from "./chunk";
import { DEFAULT_DAILY_WORDS } from "./chunk";

/** marking: the passage is still being prepared (its words and summary); reading: ready. */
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

// ---------------------------------------------------------------------------
// Passage text, prepared meanings and session rows
// ---------------------------------------------------------------------------

export interface PassageParagraph extends ParagraphRef {
  content: import("@/lib/books/types").Block;
  chapter?: string;
}

/** The paragraphs from the first to the last paragraph of a passage, with their chapter titles. */
export async function readPassage(doc: BookDocument, start: ParagraphRef, end: ParagraphRef) {
  const paragraphs: PassageParagraph[] = [];
  const blocksBySection: Record<number, import("@/lib/books/types").Block[]> = {};
  for (let s = start.section; s <= end.section && s < doc.sectionCount; s++) {
    const section = await doc.getSection(s);
    blocksBySection[s] = section.blocks;
    const chapter = [...doc.toc].reverse().find((e) => e.section <= s)?.title ?? section.title;
    section.blocks.forEach((content, block) => {
      if (s === start.section && block < start.block) return;
      if (s === end.section && block > end.block) return;
      if (content.text.trim()) paragraphs.push({ section: s, block, content, chapter });
    });
  }
  return { paragraphs, blocksBySection };
}

/**
 * `translations` holds two kinds of entries: "g:<word>" — the prepared meaning of every word
 * of the passage — and "<section>:<block>:<start>" — the words the learner tapped (today's
 * words, saved to the vocabulary and practised).
 */
export const glossKey = (form: string) => `g:${form}`;
export const isGlossKey = (key: string) => key.startsWith("g:");
/** The form a word is prepared under: lower case, straight apostrophes. */
export const wordForm = (surface: string) => surface.trim().toLowerCase().replace(/[’‘]/g, "'");

export function glossaryOf(translations: Record<string, DailyTranslation> | null | undefined): Record<string, TranslationResult> {
  const out: Record<string, TranslationResult> = {};
  for (const [key, value] of Object.entries(translations ?? {})) if (isGlossKey(key)) out[key.slice(2)] = value;
  return out;
}

const writes = new Map<string, Promise<unknown>>();

/**
 * Adds entries to a session's `translations` without losing ones written meanwhile (the
 * background preparation and the reader's own taps both write there): writes from this
 * device go one after another, each on top of the latest stored value.
 */
export function mergeDailyTranslations(id: string, patch: Record<string, DailyTranslation>): Promise<void> {
  const previous = writes.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const supabase = getSupabaseBrowserClient();
    const { data, error } = await supabase.from("daily_sessions").select("translations").eq("id", id).single();
    if (error) throw error;
    const merged = { ...((data.translations as Record<string, DailyTranslation>) ?? {}), ...patch };
    await updateDailySession(id, { translations: merged });
  });
  writes.set(id, next);
  return next;
}

/** The calendar day after a "YYYY-MM-DD" date. */
export function nextDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
