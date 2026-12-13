"use client";
import type { GoalType } from "@/lib/gamification";

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
export type Book = Tables<"books">;
export type Vocabulary = Tables<"vocabulary">;
export type VocabularyCard = Tables<"vocabulary_cards">;
export type UserSettings = Tables<"user_settings">;
export type DailyGoal = Tables<"daily_goals">;

export const queryKeys = {
  session: ["session"] as const,
  settings: ["settings"] as const,
  goals: ["goals"] as const,
  books: ["books"] as const,
  book: (id: string) => ["book", id] as const,
  dashboard: ["dashboard"] as const,
  stats: (days: number) => ["stats", days] as const,
  vocabulary: ["vocabulary"] as const,
  vocabularyIndex: ["vocabulary-index"] as const,
  aiStatus: ["ai-status"] as const,
  achievements: ["achievements"] as const,
};

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly retryAfterSeconds?: number) {
    super(message);
  }
}

/** JSON POST/GET to our route handlers; maps `{ error: { code, message } }` to ApiError. */
export async function apiFetch<T>(path: string, body?: unknown, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...init,
    });
  } catch {
    throw new ApiError("network", navigator.onLine ? "Network error." : "You are offline.", 0);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string; retryAfterSeconds?: number } }).error;
    throw new ApiError(err?.code ?? "error", err?.message ?? `Request failed (${res.status})`, res.status, err?.retryAfterSeconds);
  }
  return json as T;
}

export function useSession() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    const { data } = supabase.auth.onAuthStateChange(() => {
      queryClient.invalidateQueries({ queryKey: queryKeys.session });
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);
  return useQuery({
    queryKey: queryKeys.session,
    staleTime: Infinity,
    queryFn: async () => {
      const { data } = await getSupabaseBrowserClient().auth.getSession();
      const user = data.session?.user;
      return user ? { userId: user.id, email: user.email ?? "" } : null;
    },
  });
}

/** Returns the current user id; throws if the session is missing (pages are behind auth). */
export async function requireUserId(): Promise<string> {
  const { data } = await getSupabaseBrowserClient().auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new ApiError("unauthorized", "Please sign in again.", 401);
  return id;
}

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().from("user_settings").select("*").single();
      if (error) throw error;
      return data;
    },
    staleTime: 5 * 60_000,
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<Omit<UserSettings, "user_id" | "updated_at">>) => {
      const userId = await requireUserId();
      const { data, error } = await getSupabaseBrowserClient()
        .from("user_settings")
        .update(patch)
        .eq("user_id", userId)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.settings, data);
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export interface DashboardData {
  date: string;
  timezone: string;
  total_xp: number;
  level: number;
  level_floor_xp: number;
  next_level_xp: number;
  today_xp: number;
  today: Record<string, number>;
  current_streak: number;
  longest_streak: number;
  goals: { goal_type: GoalType; target: number; xp_reward: number; value: number }[];
  due_reviews: number;
  new_cards_available: number;
  total_words: number;
  mastered_words: number;
  week: { date: string; xp: number; reading_seconds: number; new_words: number }[];
  weekly_goals: { xp: number; reading_minutes: number; new_words: number };
  week_totals: { xp: number; reading_minutes: number; new_words: number };
  current_book: null | {
    id: string; title: string; author: string | null; format: string; cover_path: string | null;
    progress: number; location: unknown; page_count: number | null; section_count: number | null;
  };
  recent_achievements: { code: string; title: string; title_he: string; icon: string; unlocked_at: string }[];
  estimated_level: number;
}

export function useDashboard() {
  return useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().rpc("get_dashboard");
      if (error) throw error;
      return data as unknown as DashboardData;
    },
  });
}

export interface StatsData {
  from: string;
  to: string;
  daily: {
    date: string; reading_minutes: number; pages: number; xp: number; new_words: number; reviews: number;
    reviews_correct: number; exercises: number; exercises_correct: number; total_words: number; mastered_words: number;
  }[];
  retention: { reviews: number; recalled: number; rate: number | null };
  accuracy_by_type: { type: string; attempts: number; avg_score: number; correct_rate: number }[];
  mistakes_by_category: { category: string; count: number }[];
  recent_mistakes: { category: string; description: string; wrong_text: string | null; correct_text: string | null; created_at: string }[];
  skills: { skill: string; level: number; attempts: number; correct: number }[];
  totals: {
    total_xp: number; estimated_level: number; reading_minutes: number; pages_read: number; books_completed: number;
    books_total: number; words_total: number; words_mastered: number; current_streak: number; longest_streak: number;
  };
  records: {
    best_day_xp: number; best_day_reading_minutes: number; most_words_in_day: number; most_reviews_in_day: number;
    longest_session_minutes: number;
  };
  books_completed_in_range: { id: string; title: string; completed_at: string }[];
}

export function useStats(days: number) {
  return useQuery({
    queryKey: queryKeys.stats(days),
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().rpc("get_stats", { p_days: days });
      if (error) throw error;
      return data as unknown as StatsData;
    },
  });
}

export function useBooks() {
  return useQuery({
    queryKey: queryKeys.books,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from("books")
        .select("*, reading_positions(progress, updated_at)")
        .order("last_opened_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export type BookWithProgress = NonNullable<ReturnType<typeof useBooks>["data"]>[number];

/** Lightweight index of saved words used for highlighting in the reader. */
export function useVocabularyIndex() {
  return useQuery({
    queryKey: queryKeys.vocabularyIndex,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from("vocabulary")
        .select("id, word, lemma, forms, translation_he")
        .limit(10000);
      if (error) throw error;
      return data;
    },
    staleTime: 60_000,
  });
}

export interface AiStatusResponse {
  configured: boolean;
  model: string;
  usedToday: number;
  limit: number;
  quotaExhausted: boolean;
  available: boolean;
}

export function useAiStatus() {
  return useQuery({
    queryKey: queryKeys.aiStatus,
    queryFn: () => apiFetch<AiStatusResponse>("/api/ai/status"),
    staleTime: 30_000,
  });
}

/** Signed URL for a private storage object (book cover or file). */
export function useSignedUrl(path: string | null | undefined, expiresIn = 3600) {
  return useQuery({
    queryKey: ["signed-url", path],
    enabled: Boolean(path),
    staleTime: (expiresIn - 300) * 1000,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().storage.from("books").createSignedUrl(path!, expiresIn);
      if (error) throw error;
      return data.signedUrl;
    },
  });
}
