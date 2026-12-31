import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Database updates the app relies on. Each is checked with a harmless request; a missing
 * column, table or function means supabase/updates.sql has not been run yet.
 */
const CHECKS: { name: string; probe: (db: SupabaseClient) => PromiseLike<{ error: { code?: string; message?: string } | null }> }[] = [
  { name: "reading_words", probe: (db) => db.from("daily_activity").select("words_read").limit(1) },
  { name: "word_family", probe: (db) => db.from("vocabulary").select("word_family").limit(1) },
  { name: "daily_sessions", probe: (db) => db.from("daily_sessions").select("id").limit(1) },
  { name: "daily_books", probe: (db) => db.from("daily_sessions").select("phrases").limit(1) },
  { name: "daily_more", probe: (db) => db.from("daily_sessions").select("seq").limit(1) },
  { name: "skip_practice", probe: (db) => db.from("vocabulary").select("skip_practice").limit(1) },
  { name: "sentence_pairs", probe: (db) => db.from("sentence_pair_dismissals").select("attempt_id").limit(1) },
  { name: "conversation_sessions", probe: (db) => db.from("conversation_sessions").select("id").limit(1) },
  // A random id: an existing function answers "exercise not found", a missing one "could not find the function".
  { name: "difficulty", probe: (db) => db.rpc("rate_exercise_difficulty", { p_exercise_id: "00000000-0000-4000-8000-000000000000", p_rating: "easy" }) },
];

const MISSING = /PGRST20[0-5]|42703|42P01|42883|does not exist|could not find/i;

export async function missingDatabaseUpdates(db: SupabaseClient): Promise<string[]> {
  const results = await Promise.all(CHECKS.map(async (c) => {
    const { error } = await c.probe(db);
    return error && MISSING.test(`${error.code ?? ""} ${error.message ?? ""}`) ? c.name : null;
  }));
  return results.filter((n): n is string => n !== null);
}
