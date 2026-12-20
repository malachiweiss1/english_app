"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ExerciseType } from "@/lib/ai/schemas";
import { apiFetch, ApiError } from "@/lib/data/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { dailyWordsOf, loadSessionText, useDailyState, type DailySession } from "./session";

/** Every exercise type, made ahead for each daily reading (the order they are prepared in). */
export const DAILY_EXERCISE_TYPES: ExerciseType[] = [
  "fill_blank", "translation", "sentence_construction", "grammar_correction", "reading_comprehension", "free_writing",
];

// ---------------------------------------------------------------- the book practised (this device)
const BOOK_KEY = "ej:practiceBook";
const bookListeners = new Set<() => void>();

export function setPracticeBook(bookId: string) {
  localStorage.setItem(BOOK_KEY, bookId);
  bookListeners.forEach((l) => l());
}

function usePracticeBookChoice(): string | null {
  return useSyncExternalStore(
    (l) => {
      bookListeners.add(l);
      return () => bookListeners.delete(l);
    },
    () => localStorage.getItem(BOOK_KEY),
    () => null,
  );
}

// ---------------------------------------------------------------- the reading practised (this device)
const READING_KEY = "ej:practiceReading";

/** Practise one reading (a day's, or the second reading of a day): only its words and tasks. */
export function setPracticeReading(sessionId: string) {
  localStorage.setItem(READING_KEY, sessionId);
  bookListeners.forEach((l) => l());
}

function usePracticeReadingChoice(): string | null {
  return useSyncExternalStore(
    (l) => {
      bookListeners.add(l);
      return () => bookListeners.delete(l);
    },
    () => localStorage.getItem(READING_KEY),
    () => null,
  );
}

export interface PracticeBook {
  id: string;
  title: string;
}

/**
 * What all practice is about: a book (chosen on the Practice page, else the daily book) and
 * its latest daily reading with words — only that day's words and passage.
 */
export function usePracticeFocus() {
  const daily = useDailyState();
  const chosen = usePracticeBookChoice();
  const chosenReading = usePracticeReadingChoice();
  const sessions = useQuery({
    queryKey: ["practice-sessions"],
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from("daily_sessions").select("*").in("status", ["reading", "practice", "done"])
        .order("session_date", { ascending: false }).order("seq", { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as DailySession[];
    },
  });
  // Books with a daily reading that has words, newest first.
  const withWords = (sessions.data ?? []).filter((s) => s.book_id && dailyWordsOf(s).length > 0);
  const books: PracticeBook[] = [];
  for (const s of withWords) if (!books.some((b) => b.id === s.book_id)) books.push({ id: s.book_id!, title: s.book_title ?? "" });
  const bookId = (chosen && books.some((b) => b.id === chosen) ? chosen : null)
    ?? (books.some((b) => b.id === daily.data?.book_id) ? daily.data!.book_id : books[0]?.id ?? null);
  // The book's readings with words, newest first; the one chosen, else the latest.
  const readings = withWords.filter((s) => s.book_id === bookId);
  const focus = readings.find((s) => s.id === chosenReading) ?? readings[0] ?? null;
  return { bookId, books, focus, readings, isLoading: daily.isLoading || sessions.isLoading };
}

// ---------------------------------------------------------------- preparing a day's exercises
export type PrepStatus = "waiting" | "making" | "ready" | "failed";
const prepStates = new Map<string, Partial<Record<ExerciseType, PrepStatus>>>();
const prepListeners = new Set<() => void>();
const prepJobs = new Map<string, Promise<void>>();

function setPrep(id: string, type: ExerciseType, status: PrepStatus) {
  prepStates.set(id, { ...prepStates.get(id), [type]: status });
  prepListeners.forEach((l) => l());
}

/** Live progress of making a day's exercises on this device (undefined when not running here). */
export function useExercisePrep(id: string | undefined) {
  return useSyncExternalStore(
    (l) => {
      prepListeners.add(l);
      return () => prepListeners.delete(l);
    },
    () => (id ? prepStates.get(id) : undefined),
    () => undefined,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Makes every exercise type of a daily reading ahead of time (one AI request each, one at a
 * time; types that still have unanswered exercises are skipped by the server), so practising
 * never waits for the AI. Safe to call again; runs once at a time per reading.
 */
export function prepareDailyPractice(session: Pick<DailySession, "id" | "book_id" | "start_loc" | "end_loc">): Promise<void> {
  if (typeof window !== "undefined" && localStorage.getItem("ej:dailyPrep") === "off") return Promise.resolve();
  const existing = prepJobs.get(session.id);
  if (existing) return existing;
  const job = (async () => {
    for (const type of DAILY_EXERCISE_TYPES) setPrep(session.id, type, "waiting");
    let passage: string | undefined;
    for (const type of DAILY_EXERCISE_TYPES) {
      setPrep(session.id, type, "making");
      if ((type === "reading_comprehension" || type === "free_writing") && passage === undefined) {
        passage = (await loadSessionText(session).catch(() => "")).slice(0, 12000);
      }
      let status: PrepStatus = "failed";
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await apiFetch("/api/exercises/prepare", {
            type, dailySessionId: session.id, bookId: session.book_id,
            passage: type === "reading_comprehension" || type === "free_writing" ? passage || undefined : undefined,
          });
          status = "ready";
          break;
        } catch (e) {
          // A per-minute limit or a dropped connection: wait and try again; anything else: next type.
          if (e instanceof ApiError && e.code === "rate_limited") await sleep(Math.min(60, e.retryAfterSeconds ?? 30) * 1000);
          else if (e instanceof ApiError && (e.code === "network" || e.status >= 500)) await sleep(3000 * (attempt + 1));
          else break;
        }
      }
      setPrep(session.id, type, status);
    }
  })().finally(() => prepJobs.delete(session.id));
  prepJobs.set(session.id, job);
  return job;
}
