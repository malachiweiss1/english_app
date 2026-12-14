-- Explicit, least-privilege table grants for the Data API roles.
--
-- Newer Supabase projects no longer grant anon/authenticated access to new tables in
-- `public` automatically, so every privilege the app needs is granted here. Row Level
-- Security still decides WHICH rows a user can reach; these grants decide which
-- operations are possible at all. `anon` gets nothing: every feature requires sign-in.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant usage on schema public to authenticated;

-- Profile and settings rows are created by a trigger; the owner may read and update them.
grant select, update on public.profiles, public.user_settings to authenticated;

-- Fully user-managed tables.
grant select, insert, update, delete on
  public.daily_goals, public.books, public.reading_positions, public.bookmarks,
  public.vocabulary, public.vocabulary_occurrences, public.vocabulary_cards,
  public.translation_cache, public.exercises, public.conversations, public.conversation_messages
to authenticated;

-- Append-only logs.
grant select, insert on public.exercise_attempts, public.user_mistakes, public.ai_usage to authenticated;
grant usage on sequence public.ai_usage_id_seq to authenticated;

-- Server-computed tables: read-only for clients (written by SECURITY DEFINER functions).
grant select on
  public.reading_sessions, public.vocabulary_reviews, public.daily_activity, public.xp_events,
  public.user_achievements, public.skill_levels, public.achievements
to authenticated;

-- Keep future tables closed by default; grant explicitly in their migration.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
