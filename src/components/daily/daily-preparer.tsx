"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createPassage, preparePassage } from "@/lib/daily/prepare";
import { prepareDailyPractice } from "@/lib/daily/practice-prep";
import { dailyKey, useDailyState, useDailyTarget, type DailySession } from "@/lib/daily/session";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * Runs whenever the app is open: makes sure today's passage exists and that today's and any
 * upcoming passage are prepared (every word translated, summary written), in the background.
 * So reading needs no AI call and no waiting.
 */
export function DailyPreparer() {
  const queryClient = useQueryClient();
  const state = useDailyState();
  const target = useDailyTarget();
  // Once per daily book while the app is open (choosing another book prepares that one).
  const started = useRef(new Set<string>());

  useEffect(() => {
    if (!state.data || target.data === undefined) return;
    const { today, session, book_id: book } = state.data;
    if (!book || started.current.has(book)) return;
    started.current.add(book);
    // Switched off on this device (used by the automated tests, which count AI calls).
    if (localStorage.getItem("ej:dailyPrep") === "off") return;
    void (async () => {
      try {
        let current: DailySession | null = session;
        if (!current) {
          current = await createPassage({ bookId: book, date: today, start: "position", target: target.data });
          if (current) await queryClient.invalidateQueries({ queryKey: dailyKey });
        }
        const queue: DailySession[] = current?.status === "marking" ? [current] : [];
        const { data: upcoming } = await getSupabaseBrowserClient()
          .from("daily_sessions").select("*").gt("session_date", today).eq("status", "marking").eq("book_id", book).order("session_date");
        queue.push(...((upcoming ?? []) as unknown as DailySession[]));
        for (const s of queue) await preparePassage(s).catch(() => undefined);
        if (queue.length) await queryClient.invalidateQueries({ queryKey: dailyKey });
        // A reading already finished: every exercise of its words is made too (if not yet).
        const focus = state.data?.focus;
        if (focus && (focus.status === "done" || focus.status === "practice")) await prepareDailyPractice(focus).catch(() => undefined);
      } catch {
        // Offline, or the database update has not been run yet: tried again on the next visit.
      }
    })();
  }, [state.data, target.data, queryClient]);

  return null;
}
