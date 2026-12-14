import "server-only";
import type { TypedSupabaseClient } from "@/lib/supabase/server";
import type { UsageEntry, UsageStore } from "./generate";

/** Pacific-time calendar date: Gemini free-tier daily quotas reset at midnight PT. */
export function pacificDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

// Statuses that correspond to a real upstream request (invalid_response marks an
// already-counted request whose content failed validation).
const COUNTED = ["ok", "error", "quota_exceeded", "rate_limited"] as const;

export function createSupabaseUsageStore(supabase: TypedSupabaseClient, userId: string): UsageStore {
  return {
    async countToday() {
      const { count, error } = await supabase
        .from("ai_usage")
        .select("id", { count: "exact", head: true })
        .eq("quota_date", pacificDate())
        .in("status", [...COUNTED]);
      if (error) throw error;
      return count ?? 0;
    },
    async countLastMinute() {
      const since = new Date(Date.now() - 60_000).toISOString();
      const { count, error } = await supabase
        .from("ai_usage")
        .select("id", { count: "exact", head: true })
        .gte("created_at", since)
        .in("status", [...COUNTED]);
      if (error) throw error;
      return count ?? 0;
    },
    async quotaExhaustedToday(model?: string) {
      let query = supabase
        .from("ai_usage")
        .select("id", { count: "exact", head: true })
        .eq("quota_date", pacificDate())
        .eq("status", "quota_exceeded");
      // Free-tier quotas are per model: the strong model running out must not block the main one.
      if (model) query = query.eq("model", model);
      const { count, error } = await query;
      if (error) throw error;
      return (count ?? 0) > 0;
    },
    async userDailyLimit() {
      const { data } = await supabase.from("user_settings").select("ai_daily_limit").maybeSingle();
      return data?.ai_daily_limit ?? null;
    },
    async record(entry: UsageEntry) {
      const { error } = await supabase.from("ai_usage").insert({
        user_id: userId,
        quota_date: pacificDate(),
        feature: entry.feature,
        model: entry.model,
        status: entry.status,
        input_tokens: entry.inputTokens ?? null,
        output_tokens: entry.outputTokens ?? null,
        latency_ms: entry.latencyMs ?? null,
        error_message: entry.errorMessage?.slice(0, 1000) ?? null,
      });
      if (error) console.error("Failed to record AI usage", error.message);
    },
  };
}
