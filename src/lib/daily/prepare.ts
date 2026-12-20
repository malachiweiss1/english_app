"use client";

import { useSyncExternalStore } from "react";
import type { TranslationResult } from "@/lib/ai/schemas";
import { apiFetch, ApiError } from "@/lib/data/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { extractSentence } from "@/lib/text/sentence";
import { tokenize } from "@/lib/text/tokenize";
import { buildChunk, startParagraph, type ParagraphRef } from "./chunk";
import {
  glossaryOf, glossKey, mergeDailyTranslations, openBookForDaily, readPassage, updateDailySession, wordForm,
  type DailyPhrase, type DailySession, type DailyTranslation, type PassageParagraph,
} from "./session";

/** Words per request to the server (one AI request each). */
const WORDS_PER_CALL = 25;
/** A passage counts as ready when nearly every word has its meaning (a stray symbol may not). */
const READY_SHARE = 0.97;

export interface PreparationState {
  running: boolean;
  done: number;
  total: number;
  glossary: Record<string, TranslationResult>;
  summary: string | null;
  phrases: DailyPhrase[] | null;
  /** Why the preparation stopped early (e.g. the free AI quota is used up). */
  error?: string;
  ready: boolean;
}

// ---------------------------------------------------------------- shared progress (per session)
const states = new Map<string, PreparationState>();
const listeners = new Set<() => void>();
const running = new Map<string, Promise<void>>();

function setState(id: string, patch: Partial<PreparationState>) {
  const current = states.get(id) ?? { running: false, done: 0, total: 0, glossary: {}, summary: null, phrases: null, ready: false };
  states.set(id, { ...current, ...patch });
  listeners.forEach((l) => l());
}

/** Live progress of a passage's preparation on this device (undefined when not started here). */
export function usePreparation(id: string | undefined): PreparationState | undefined {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (id ? states.get(id) : undefined),
    () => undefined,
  );
}

/** Every distinct word of the passage, with the first sentence it appears in. */
export function passageWords(paragraphs: { content: { text: string } }[]): Map<string, { surface: string; sentence: string }> {
  const words = new Map<string, { surface: string; sentence: string }>();
  for (const p of paragraphs) {
    const text = p.content.text;
    for (const token of tokenize(text)) {
      if (token.kind !== "word" || !/\p{L}/u.test(token.text)) continue;
      const form = wordForm(token.text);
      if (words.has(form)) continue;
      const sentence = extractSentence(text, token.start, token.end).sentence;
      words.set(form, { surface: token.text, sentence: sentence.slice(0, 1200) });
    }
  }
  return words;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A request that waits out a per-minute limit or a dropped connection, a few times. */
async function call<T>(body: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await apiFetch<T>("/api/daily/prepare", body);
    } catch (e) {
      if (!(e instanceof ApiError) || attempt >= 3) throw e;
      if (e.code === "rate_limited") await sleep(Math.min(60, e.retryAfterSeconds ?? 30) * 1000);
      else if (e.code === "network" || e.status >= 500) await sleep(3000 * (attempt + 1));
      else throw e;
    }
  }
}

/**
 * Prepares a passage in the background: the meaning of every word in its sentence (25 words
 * per AI request) and a Hebrew summary, all stored with the session so that reading needs no
 * AI call. Safe to call again: it continues where it stopped, and runs once at a time.
 */
export function preparePassage(session: Pick<DailySession, "id" | "book_id" | "book_title" | "start_loc" | "end_loc">): Promise<void> {
  const existing = running.get(session.id);
  if (existing) return existing;
  const job = run(session).finally(() => {
    running.delete(session.id);
    setState(session.id, { running: false });
  });
  running.set(session.id, job);
  return job;
}

async function run(session: Pick<DailySession, "id" | "book_id" | "book_title" | "start_loc" | "end_loc">) {
  if (!session.book_id) return;
  setState(session.id, { running: true, error: undefined });
  const supabase = getSupabaseBrowserClient();
  const { data: row, error } = await supabase.from("daily_sessions").select("translations, summary_he, status, phrases").eq("id", session.id).single();
  if (error) throw error;

  const opened = await openBookForDaily(session.book_id);
  let paragraphs: PassageParagraph[];
  try {
    paragraphs = (await readPassage(opened.doc, session.start_loc, session.end_loc)).paragraphs;
  } finally {
    opened.doc.destroy();
  }

  const words = passageWords(paragraphs);
  const glossary = glossaryOf(row.translations as Record<string, DailyTranslation>);
  let summary = row.summary_he;
  let phrases = (row.phrases as unknown as DailyPhrase[] | null) ?? null;
  const count = () => [...words.keys()].filter((f) => glossary[f]).length;
  setState(session.id, { total: words.size, done: count(), glossary: { ...glossary }, summary, phrases });

  try {
    const missing = [...words.entries()].filter(([form]) => !glossary[form]);
    for (let i = 0; i < missing.length; i += WORDS_PER_CALL) {
      const chunk = missing.slice(i, i + WORDS_PER_CALL);
      const res = await call<{ translations: (TranslationResult | null)[] }>({ words: chunk.map(([, w]) => w) });
      const patch: Record<string, DailyTranslation> = {};
      chunk.forEach(([form], n) => {
        const r = res.translations[n];
        if (r) {
          patch[glossKey(form)] = r;
          glossary[form] = r;
        }
      });
      if (Object.keys(patch).length) await mergeDailyTranslations(session.id, patch);
      setState(session.id, { done: count(), glossary: { ...glossary } });
    }

    // The summary, and the passage's multi-word expressions ("lay down"), in one request.
    if (!summary || !phrases) {
      const text = paragraphs.map((p) => p.content.text).join("\n\n");
      const res = await call<{ summary_he: string | null; phrases: DailyPhrase[] | null }>({ words: [], passage: text, bookTitle: session.book_title ?? undefined });
      if (res.summary_he) {
        summary = summary || res.summary_he;
        phrases = res.phrases ?? [];
        await updateDailySession(session.id, { summary_he: summary, phrases });
        setState(session.id, { summary, phrases });
      }
    }
  } catch (e) {
    setState(session.id, { error: e instanceof ApiError ? e.code : "error" });
  }

  const ready = !!summary && !!phrases && count() >= Math.floor(words.size * READY_SHARE);
  setState(session.id, { ready });
  if (ready && row.status === "marking") await updateDailySession(session.id, { status: "reading" });
}

/**
 * Creates a day's passage (whole paragraphs from `start`, about `target` words) as a session
 * row that is then prepared in the background. Returns null at the end of the book, or when
 * that day already has a passage.
 */
export async function createPassage(args: {
  bookId: string;
  date: string;
  /** The first paragraph, or "position": where the book's reading mark is. */
  start: ParagraphRef | "position";
  target: number;
  /** The day's reading number (another reading the same day: 2, 3, …). */
  seq?: number;
}): Promise<DailySession | null> {
  const opened = await openBookForDaily(args.bookId);
  try {
    let start: ParagraphRef;
    if (args.start === "position") {
      const location = opened.position?.location ?? null;
      start = startParagraph(location, location ? (await opened.doc.getSection(location.section)).blocks : undefined);
    } else {
      start = args.start;
    }
    const chunk = await buildChunk((i) => opened.doc.getSection(i), opened.doc.sectionCount, start, args.target);
    if (!chunk) return null;
    const { data, error } = await getSupabaseBrowserClient()
      .from("daily_sessions")
      .insert({
        session_date: args.date, book_id: opened.id, book_title: opened.title,
        start_loc: chunk.start as never, end_loc: chunk.end as never, word_count: chunk.words, status: "marking",
        ...(args.seq && args.seq > 1 ? { seq: args.seq } : {}),
      })
      .select("*")
      .single();
    if (error) {
      // That day already has a passage (e.g. made on another device).
      if (error.code === "23505") return null;
      throw error;
    }
    return data as unknown as DailySession;
  } finally {
    opened.doc.destroy();
  }
}

/**
 * Another daily reading today (after finishing one): the next passage of the book — tomorrow's,
 * already prepared, when there is one — becomes today's next reading. Returns null when the
 * book has no more text.
 */
export async function startAnotherPassage(current: DailySession, today: string, target: number): Promise<DailySession | null> {
  if (!current.book_id) return null;
  const db = getSupabaseBrowserClient();
  const { data: latest } = await db.from("daily_sessions").select("seq")
    .eq("session_date", today).eq("book_id", current.book_id).order("seq", { ascending: false }).limit(1).maybeSingle();
  const seq = Math.max(latest?.seq ?? 1, current.seq ?? 1) + 1;
  const { data: next, error } = await db.from("daily_sessions").select("*")
    .gt("session_date", today).eq("book_id", current.book_id)
    .order("session_date").order("seq").limit(1).maybeSingle();
  if (error) throw error;
  if (next) {
    const { data, error: moveError } = await db.from("daily_sessions")
      .update({ session_date: today, seq }).eq("id", next.id).select("*").single();
    if (moveError) throw moveError;
    return data as unknown as DailySession;
  }
  return createPassage({ bookId: current.book_id, date: today, seq, start: { section: current.end_loc.section, block: current.end_loc.block + 1 }, target });
}
