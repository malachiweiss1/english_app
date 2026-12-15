import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingDatabaseUpdates } from "@/lib/data/db-status";

function fakeDb(errors: { table?: Record<string, { code: string; message: string }>; rpc?: { code: string; message: string } }) {
  const result = (error: unknown) => ({ limit: async () => ({ error: error ?? null }) });
  return {
    from: (table: string) => ({ select: () => result(errors.table?.[table]) }),
    rpc: async () => ({ error: errors.rpc ?? { code: "P0002", message: "exercise not found" } }),
  } as unknown as SupabaseClient;
}

describe("database update check", () => {
  it("reports nothing when every update is in place", async () => {
    expect(await missingDatabaseUpdates(fakeDb({}))).toEqual([]);
  });

  it("names each missing column, table and function", async () => {
    const missing = await missingDatabaseUpdates(fakeDb({
      table: {
        daily_activity: { code: "42703", message: "column daily_activity.words_read does not exist" },
        sentence_pair_dismissals: { code: "PGRST205", message: "Could not find the table 'public.sentence_pair_dismissals' in the schema cache" },
      },
      rpc: { code: "PGRST202", message: "Could not find the function public.rate_exercise_difficulty" },
    }));
    expect(missing).toEqual(["reading_words", "sentence_pairs", "difficulty"]);
  });

  it("does not treat other errors (e.g. offline) as a missing update", async () => {
    expect(await missingDatabaseUpdates(fakeDb({ table: { vocabulary: { code: "", message: "TypeError: Failed to fetch" } } }))).toEqual([]);
  });
});
