"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createPassage, preparePassage } from "@/lib/daily/prepare";
import { dailyKey, useDailyState, useDailyTarget, type DailySession } from "@/lib/daily/session";
import { useDashboard } from "@/lib/data/hooks";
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
  const dashboard = useDashboard();
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !state.data || target.data === undefined || dashboard.isLoading) return;
    started.current = true;
    // Switched off on this device (used by the automated tests, which count AI calls).
    if (localStorage.getItem("ej:dailyPrep") === "off") return;
    const { today, session } = state.data;
    const book = dashboard.data?.current_book;
    void (async () => {
      try {
        let current: DailySession | null = session;
        if (!current && book) {
          current = await createPassage({ bookId: book.id, date: today, start: "position", target: target.data });
          if (current) await queryClient.invalidateQueries({ queryKey: dailyKey });
        }
        const queue: DailySession[] = current?.status === "marking" ? [current] : [];
        const { data: upcoming } = await getSupabaseBrowserClient()
          .from("daily_sessions").select("*").gt("session_date", today).eq("status", "marking").order("session_date");
        queue.push(...((upcoming ?? []) as unknown as DailySession[]));
        for (const s of queue) await preparePassage(s).catch(() => undefined);
        if (queue.length) await queryClient.invalidateQueries({ queryKey: dailyKey });
      } catch {
        // Offline, or the database update has not been run yet: tried again on the next visit.
      }
    })();
  }, [state.data, target.data, dashboard.isLoading, dashboard.data, queryClient]);

  return null;
}
