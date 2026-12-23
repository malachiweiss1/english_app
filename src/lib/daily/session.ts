"use client";

import { expressionSurface } from "@/lib/text/lemma";
import { useQuery } from "@tanstack/react-query";
import { getBookFile, openBookDocument } from "@/lib/books";
import type { BookDocument } from "@/lib/books/types";
import type { TranslationResult } from "@/lib/ai/schemas";
import { requireUserId } from "@/lib/data/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { parseLocation, pickLatestPosition, readLocalPosition, type ReaderLocation, type StoredPosition } from "@/lib/reader/position";
import type { ParagraphRef } from "./chunk";
import { DEFAULT_DAILY_WORDS } from "./chunk";
import type { DailyWord } from "./practice";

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
  /** The day's reading number for its book (1, 2, … when more than one reading was done that day). */
  seq?: number;
  book_id: string | null;
  book_title: string | null;
  start_loc: ParagraphRef;
  end_loc: ParagraphRef;
  word_count: number;
  status: DailyStatus;
  marks: DailyMark[];
  translations: Record<string, DailyTranslation>;
  summary_he: string | null;
  practice: DailyPracticeResult | null;
  /** Multi-word expressions of the passage ("lay down"); null until prepared. */
  phrases?: DailyPhrase[] | null;
}

/** The day's quiz: right answers (first try) out of all questions, and the questions still to get right. */
export interface DailyPracticeResult {
  correct: number;
  total: number;
  missed?: string[];
}

/** A multi-word expression as written in the passage, and its meaning there. */
export interface DailyPhrase {
  text: string;
  result: TranslationResult;
}

export interface DailyState {
  today: string;
  /** The daily book: the one chosen, else the one read last. */
  book_id: string | null;
  session: DailySession | null;
  previous: DailySession | null;
  /** The latest passage of this book with words to practise: what all practice is about. */
  focus: DailySession | null;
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

/** Chooses the book for daily reading (each book has its own daily passages and practice). */
export async function setDailyBook(bookId: string) {
  const userId = await requireUserId();
  const { error } = await getSupabaseBrowserClient().from("user_settings").update({ daily_book_id: bookId }).eq("user_id", userId);
  if (error) throw error;
}

/** The words tapped while reading a passage: that day's words (saved, and practised). */
export function dailyWordsOf(session: Pick<DailySession, "translations"> | null | undefined): DailyWord[] {
  return Object.entries(session?.translations ?? {})
    .filter(([key, r]) => !isGlossKey(key) && r.surface && r.sentence)
    .map(([key, r]) => ({ key, surface: expressionSurface(r.surface!, r.sentence, r.lemma ?? ""), sentence: r.sentence!, lemma: r.lemma, translation_he: r.translation_he, vocabulary_id: r.vocabulary_id }));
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
  const buffer = await getBookFile(book.id, book.storage_path, book.file_size);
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

export interface PhraseRange {
  start: number;
  end: number;
  /** The phrase as listed (lower case): its key in the prepared phrases. */
  phrase: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the passage's multi-word expressions occur in a paragraph (longest first, never overlapping). */
export function phraseRanges(text: string, phrases: string[]): PhraseRange[] {
  const ranges: PhraseRange[] = [];
  const sorted = [...new Set(phrases.map((p) => p.trim().toLowerCase()))].filter((p) => p.includes(" ")).sort((a, b) => b.length - a.length);
  for (const phrase of sorted) {
    const pattern = new RegExp(`(^|[^\\p{L}'’])(${phrase.split(/\s+/).map(escapeRe).join("\\s+")})(?![\\p{L}])`, "giu");
    for (const m of text.matchAll(pattern)) {
      const start = (m.index ?? 0) + m[1].length;
      const end = start + m[2].length;
      if (ranges.some((r) => start < r.end && end > r.start)) continue;
      ranges.push({ start, end, phrase });
    }
  }
  return ranges.sort((a, b) => a.start - b.start);
}

/** Prepared phrases by their lower-case text. */
export function phrasesOf(list: DailyPhrase[] | null | undefined): Record<string, TranslationResult> {
  const out: Record<string, TranslationResult> = {};
  for (const p of list ?? []) out[p.text.trim().toLowerCase()] = p.result;
  return out;
}

/** The text of a passage (its paragraphs), read from the book on this device. */
export async function loadSessionText(session: Pick<DailySession, "book_id" | "start_loc" | "end_loc">): Promise<string> {
  if (!session.book_id) return "";
  const opened = await openBookForDaily(session.book_id);
  try {
    const { paragraphs } = await readPassage(opened.doc, session.start_loc, session.end_loc);
    return paragraphs.map((p) => p.content.text).join("\n\n");
  } finally {
    opened.doc.destroy();
  }
}
