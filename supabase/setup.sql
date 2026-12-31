-- English Journey: full database setup for the Supabase SQL Editor.
-- Generated from supabase/migrations (run once, on an empty project).


-- ===== 20261213000001_schema.sql =====
-- English Journey: core schema
-- All user-owned rows carry user_id and are protected by Row Level Security.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Profiles & settings
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  total_xp integer not null default 0 check (total_xp >= 0),
  estimated_level numeric(3, 2) not null default 2.00 check (estimated_level between 1 and 6),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  timezone text not null default 'Asia/Jerusalem',
  ui_language text not null default 'en' check (ui_language in ('en', 'he')),
  theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  reader_font_size smallint not null default 19 check (reader_font_size between 12 and 36),
  reader_line_height numeric(3, 2) not null default 1.70 check (reader_line_height between 1.2 and 2.6),
  reader_theme text not null default 'auto' check (reader_theme in ('auto', 'light', 'sepia', 'dark')),
  reader_font_family text not null default 'serif' check (reader_font_family in ('serif', 'sans')),
  ai_daily_limit integer not null default 200 check (ai_daily_limit between 0 and 10000),
  chat_corrections boolean not null default true,
  new_cards_per_day smallint not null default 15 check (new_cards_per_day between 0 and 200),
  weekly_xp_goal integer not null default 500 check (weekly_xp_goal between 0 and 100000),
  weekly_reading_minutes_goal integer not null default 70 check (weekly_reading_minutes_goal between 0 and 10000),
  weekly_new_words_goal integer not null default 25 check (weekly_new_words_goal between 0 and 10000),
  updated_at timestamptz not null default now()
);

-- Configurable daily goals (the "daily challenge").
create table public.daily_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  goal_type text not null check (goal_type in (
    'reading_minutes', 'new_words', 'reviews', 'translations', 'comprehension', 'exercises')),
  target integer not null check (target between 1 and 1000),
  xp_reward integer not null check (xp_reward between 0 and 100),
  is_active boolean not null default true,
  sort_order smallint not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, goal_type)
);

-- ---------------------------------------------------------------------------
-- Library & reading
-- ---------------------------------------------------------------------------

create table public.books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 500),
  author text check (char_length(author) <= 300),
  description text check (char_length(description) <= 5000),
  format text not null check (format in ('pdf', 'epub', 'txt')),
  storage_path text not null,
  cover_path text,
  file_size bigint not null check (file_size > 0),
  page_count integer check (page_count >= 0),
  section_count integer check (section_count >= 0),
  total_chars bigint check (total_chars >= 0),
  text_status text not null default 'ok' check (text_status in ('ok', 'partial', 'scanned')),
  toc jsonb not null default '[]'::jsonb,
  -- Relative text length of each section (sums to 1), so progress reflects real reading.
  section_weights jsonb,
  last_opened_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, storage_path)
);
create index books_user_recent_idx on public.books (user_id, last_opened_at desc nulls last);
create index books_user_title_idx on public.books (user_id, lower(title));

create table public.reading_positions (
  book_id uuid primary key references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- { "section": int, "block": int, "offset": number(0..1 within section), "page": int }
  location jsonb not null default '{}'::jsonb,
  progress numeric(6, 5) not null default 0 check (progress between 0 and 1),
  mode text not null default 'text' check (mode in ('text', 'layout')),
  device_id text,
  updated_at timestamptz not null default now()
);
create index reading_positions_user_idx on public.reading_positions (user_id, updated_at desc);

create table public.reading_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid not null references public.books (id) on delete cascade,
  local_date date not null,
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  active_seconds integer not null default 0 check (active_seconds >= 0),
  pages_read integer not null default 0 check (pages_read >= 0),
  start_progress numeric(6, 5),
  end_progress numeric(6, 5)
);
create index reading_sessions_user_date_idx on public.reading_sessions (user_id, local_date);
create index reading_sessions_book_idx on public.reading_sessions (book_id);

create table public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid not null references public.books (id) on delete cascade,
  location jsonb not null,
  progress numeric(6, 5) not null default 0 check (progress between 0 and 1),
  label text check (char_length(label) <= 200),
  excerpt text check (char_length(excerpt) <= 500),
  created_at timestamptz not null default now()
);
create index bookmarks_book_idx on public.bookmarks (user_id, book_id, progress);

-- ---------------------------------------------------------------------------
-- Vocabulary & spaced repetition
-- ---------------------------------------------------------------------------

create table public.vocabulary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  word text not null check (char_length(word) between 1 and 200),
  lemma text not null check (char_length(lemma) between 1 and 200),
  part_of_speech text check (char_length(part_of_speech) <= 40),
  translation_he text not null check (char_length(translation_he) between 1 and 500),
  definition_en text check (char_length(definition_en) <= 1000),
  ipa text check (char_length(ipa) <= 100),
  forms text[] not null default '{}',
  examples jsonb not null default '[]'::jsonb,
  notes text check (char_length(notes) <= 2000),
  is_phrase boolean not null default false,
  source_book_id uuid references public.books (id) on delete set null,
  source_sentence text check (char_length(source_sentence) <= 2000),
  source_chapter text check (char_length(source_chapter) <= 300),
  status text not null default 'new' check (status in ('new', 'learning', 'reviewing', 'mastered')),
  mastery_level smallint not null default 0 check (mastery_level between 0 and 100),
  mastered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index vocabulary_user_lemma_sense_key
  on public.vocabulary (user_id, lower(lemma), lower(translation_he));
create index vocabulary_user_status_idx on public.vocabulary (user_id, status);
create index vocabulary_user_created_idx on public.vocabulary (user_id, created_at desc);
create index vocabulary_source_book_idx on public.vocabulary (source_book_id);

-- Every place a saved word was encountered.
create table public.vocabulary_occurrences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  vocabulary_id uuid not null references public.vocabulary (id) on delete cascade,
  book_id uuid references public.books (id) on delete set null,
  surface text not null check (char_length(surface) <= 200),
  sentence text not null check (char_length(sentence) <= 2000),
  chapter_label text check (char_length(chapter_label) <= 300),
  location jsonb,
  created_at timestamptz not null default now()
);
create index vocabulary_occurrences_vocab_idx on public.vocabulary_occurrences (vocabulary_id);
create index vocabulary_occurrences_user_book_idx on public.vocabulary_occurrences (user_id, book_id);

-- One FSRS card per direction.
create table public.vocabulary_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  vocabulary_id uuid not null references public.vocabulary (id) on delete cascade,
  direction text not null check (direction in ('en_he', 'he_en')),
  due timestamptz not null default now(),
  stability double precision not null default 0 check (stability >= 0),
  difficulty double precision not null default 0 check (difficulty >= 0),
  elapsed_days integer not null default 0,
  scheduled_days integer not null default 0,
  learning_steps integer not null default 0,
  reps integer not null default 0,
  lapses integer not null default 0,
  state smallint not null default 0 check (state between 0 and 3), -- 0 New, 1 Learning, 2 Review, 3 Relearning
  last_review timestamptz,
  created_at timestamptz not null default now(),
  unique (vocabulary_id, direction)
);
create index vocabulary_cards_due_idx on public.vocabulary_cards (user_id, due);
create index vocabulary_cards_state_idx on public.vocabulary_cards (user_id, state);

create table public.vocabulary_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  card_id uuid not null references public.vocabulary_cards (id) on delete cascade,
  vocabulary_id uuid not null references public.vocabulary (id) on delete cascade,
  rating smallint not null check (rating between 1 and 4), -- 1 Again, 2 Hard, 3 Good, 4 Easy
  state_before smallint not null,
  stability_after double precision not null,
  difficulty_after double precision not null,
  scheduled_days integer not null,
  duration_ms integer check (duration_ms between 0 and 3600000),
  local_date date not null,
  reviewed_at timestamptz not null default now()
);
create index vocabulary_reviews_user_date_idx on public.vocabulary_reviews (user_id, local_date);
create index vocabulary_reviews_card_idx on public.vocabulary_reviews (card_id, reviewed_at desc);

-- ---------------------------------------------------------------------------
-- AI translation cache & usage
-- ---------------------------------------------------------------------------

create table public.translation_cache (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cache_key text not null check (char_length(cache_key) = 64),
  selection text not null check (char_length(selection) <= 1000),
  selection_normalized text not null,
  context_sentence text not null check (char_length(context_sentence) <= 3000),
  response jsonb not null,
  model text not null,
  hit_count integer not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  unique (user_id, cache_key)
);
create index translation_cache_selection_idx on public.translation_cache (user_id, selection_normalized);

create table public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Gemini free-tier quotas reset at midnight Pacific time.
  quota_date date not null default (now() at time zone 'America/Los_Angeles')::date,
  feature text not null check (feature in (
    'translate', 'exercise_generate', 'exercise_evaluate', 'chat', 'vocabulary_enrich')),
  model text not null,
  status text not null check (status in ('ok', 'error', 'quota_exceeded', 'rate_limited', 'invalid_response')),
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  error_message text check (char_length(error_message) <= 1000),
  created_at timestamptz not null default now()
);
create index ai_usage_user_date_idx on public.ai_usage (user_id, quota_date);
create index ai_usage_user_created_idx on public.ai_usage (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Exercises & adaptive learning
-- ---------------------------------------------------------------------------

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in (
    'translation', 'fill_blank', 'grammar_correction', 'sentence_construction',
    'reading_comprehension', 'free_writing')),
  difficulty smallint not null check (difficulty between 1 and 5),
  -- Type-specific prompt payload, validated by the application schema.
  prompt jsonb not null,
  -- Reference solution; never sent to the client before an attempt.
  solution jsonb not null default '{}'::jsonb,
  target_skills text[] not null default '{}',
  vocabulary_ids uuid[] not null default '{}',
  source_book_id uuid references public.books (id) on delete set null,
  -- For comprehension: the furthest reading progress the passage covers (spoiler guard).
  source_progress numeric(6, 5),
  batch_id uuid,
  model text,
  times_served integer not null default 0,
  last_served_at timestamptz,
  created_at timestamptz not null default now()
);
create index exercises_user_type_idx on public.exercises (user_id, type, created_at desc);

create table public.exercise_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  exercise_type text not null,
  answer text not null check (char_length(answer) <= 5000),
  score smallint not null check (score between 0 and 100),
  is_correct boolean not null,
  feedback jsonb not null default '{}'::jsonb,
  evaluated_by text not null check (evaluated_by in ('ai', 'local')),
  local_date date not null,
  created_at timestamptz not null default now()
);
create index exercise_attempts_user_date_idx on public.exercise_attempts (user_id, local_date);
create index exercise_attempts_exercise_idx on public.exercise_attempts (exercise_id);

create table public.user_mistakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  attempt_id uuid references public.exercise_attempts (id) on delete cascade,
  category text not null check (category in (
    'verb_tense', 'preposition', 'article', 'word_order', 'spelling', 'vocabulary',
    'sentence_structure', 'agreement', 'punctuation', 'word_choice', 'other')),
  description text not null check (char_length(description) <= 1000),
  wrong_text text check (char_length(wrong_text) <= 500),
  correct_text text check (char_length(correct_text) <= 500),
  created_at timestamptz not null default now()
);
create index user_mistakes_user_category_idx on public.user_mistakes (user_id, category, created_at desc);

create table public.skill_levels (
  user_id uuid not null references auth.users (id) on delete cascade,
  skill text not null,
  level numeric(4, 2) not null default 2.00 check (level between 1 and 5),
  attempts integer not null default 0,
  correct integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, skill)
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid references public.books (id) on delete set null,
  title text not null default 'Conversation' check (char_length(title) <= 200),
  corrections_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_idx on public.conversations (user_id, updated_at desc);

create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 8000),
  corrections jsonb,
  created_at timestamptz not null default now()
);
create index conversation_messages_conv_idx on public.conversation_messages (conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- Gamification
-- ---------------------------------------------------------------------------

create table public.daily_activity (
  user_id uuid not null references auth.users (id) on delete cascade,
  activity_date date not null,
  reading_seconds integer not null default 0,
  pages_read integer not null default 0,
  new_words integer not null default 0,
  reviews integer not null default 0,
  reviews_correct integer not null default 0,
  translations integer not null default 0,
  comprehension integer not null default 0,
  exercises integer not null default 0,
  exercises_correct integer not null default 0,
  words_mastered integer not null default 0,
  xp_earned integer not null default 0,
  goals_completed integer not null default 0,
  all_goals_completed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, activity_date)
);

create table public.xp_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in (
    'reading', 'new_word', 'review', 'exercise', 'daily_goal', 'achievement', 'book_completed')),
  -- Idempotency key: the same learning activity can only ever earn XP once.
  source_key text not null,
  amount integer not null check (amount > 0),
  local_date date not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, source, source_key)
);
create index xp_events_user_date_idx on public.xp_events (user_id, local_date);

create table public.achievements (
  code text primary key,
  title text not null,
  title_he text not null,
  description text not null,
  description_he text not null,
  icon text not null,
  metric text not null,
  threshold integer not null,
  xp_reward integer not null default 0,
  sort_order smallint not null default 0
);

create table public.user_achievements (
  user_id uuid not null references auth.users (id) on delete cascade,
  achievement_code text not null references public.achievements (code) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_code)
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.daily_goals enable row level security;
alter table public.books enable row level security;
alter table public.reading_positions enable row level security;
alter table public.reading_sessions enable row level security;
alter table public.bookmarks enable row level security;
alter table public.vocabulary enable row level security;
alter table public.vocabulary_occurrences enable row level security;
alter table public.vocabulary_cards enable row level security;
alter table public.vocabulary_reviews enable row level security;
alter table public.translation_cache enable row level security;
alter table public.ai_usage enable row level security;
alter table public.exercises enable row level security;
alter table public.exercise_attempts enable row level security;
alter table public.user_mistakes enable row level security;
alter table public.skill_levels enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.daily_activity enable row level security;
alter table public.xp_events enable row level security;
alter table public.achievements enable row level security;
alter table public.user_achievements enable row level security;

-- Profiles / settings: read and update own row (rows are created by a trigger).
create policy profiles_select on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy user_settings_select on public.user_settings for select to authenticated using (user_id = (select auth.uid()));
create policy user_settings_update on public.user_settings for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Fully user-managed tables: owner has full CRUD.
do $$
declare t text;
begin
  foreach t in array array[
    'daily_goals', 'books', 'reading_positions', 'bookmarks', 'vocabulary', 'vocabulary_occurrences',
    'vocabulary_cards', 'translation_cache', 'exercises', 'conversations', 'conversation_messages'
  ] loop
    execute format('create policy %1$s_owner_select on public.%1$s for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_owner_insert on public.%1$s for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_owner_update on public.%1$s for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_owner_delete on public.%1$s for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Append-only logs: owner may read and insert, never modify history.
do $$
declare t text;
begin
  foreach t in array array['exercise_attempts', 'user_mistakes', 'ai_usage'] loop
    execute format('create policy %1$s_owner_select on public.%1$s for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_owner_insert on public.%1$s for insert to authenticated with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Server-computed tables: read-only for the owner. Writes happen only in SECURITY DEFINER functions.
do $$
declare t text;
begin
  foreach t in array array['reading_sessions', 'vocabulary_reviews', 'daily_activity', 'xp_events', 'user_achievements', 'skill_levels'] loop
    execute format('create policy %1$s_owner_select on public.%1$s for select to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;

create policy achievements_read on public.achievements for select to authenticated using (true);

-- Cross-table ownership guards: a row may only reference the owner's own parents.
create or replace function public.assert_owned_book() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.book_id is not null and not exists (
    select 1 from public.books b where b.id = new.book_id and b.user_id = new.user_id) then
    raise exception 'book % does not belong to user', new.book_id using errcode = '42501';
  end if;
  return new;
end $$;

create trigger reading_positions_owned_book before insert or update on public.reading_positions
  for each row execute function public.assert_owned_book();
create trigger bookmarks_owned_book before insert or update on public.bookmarks
  for each row execute function public.assert_owned_book();
create trigger vocabulary_occurrences_owned_book before insert or update on public.vocabulary_occurrences
  for each row execute function public.assert_owned_book();
create trigger conversations_owned_book before insert or update on public.conversations
  for each row execute function public.assert_owned_book();

create or replace function public.assert_owned_vocabulary() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.vocabulary v where v.id = new.vocabulary_id and v.user_id = new.user_id) then
    raise exception 'vocabulary % does not belong to user', new.vocabulary_id using errcode = '42501';
  end if;
  return new;
end $$;
create trigger vocabulary_occurrences_owned_vocab before insert or update on public.vocabulary_occurrences
  for each row execute function public.assert_owned_vocabulary();
create trigger vocabulary_cards_owned_vocab before insert or update on public.vocabulary_cards
  for each row execute function public.assert_owned_vocabulary();

create or replace function public.assert_owned_exercise() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.exercises e where e.id = new.exercise_id and e.user_id = new.user_id) then
    raise exception 'exercise % does not belong to user', new.exercise_id using errcode = '42501';
  end if;
  return new;
end $$;
create trigger exercise_attempts_owned_exercise before insert on public.exercise_attempts
  for each row execute function public.assert_owned_exercise();

create or replace function public.assert_owned_conversation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.user_id = new.user_id) then
    raise exception 'conversation % does not belong to user', new.conversation_id using errcode = '42501';
  end if;
  return new;
end $$;
create trigger conversation_messages_owned before insert or update on public.conversation_messages
  for each row execute function public.assert_owned_conversation();

-- updated_at maintenance
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger user_settings_touch before update on public.user_settings for each row execute function public.touch_updated_at();
create trigger books_touch before update on public.books for each row execute function public.touch_updated_at();
create trigger vocabulary_touch before update on public.vocabulary for each row execute function public.touch_updated_at();
create trigger conversations_touch before update on public.conversations for each row execute function public.touch_updated_at();

-- Users may not tamper with their XP total or level estimate.
create or replace function public.protect_profile_columns() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.total_xp := old.total_xp;
    new.estimated_level := old.estimated_level;
  end if;
  return new;
end $$;
create trigger profiles_protect before update on public.profiles for each row execute function public.protect_profile_columns();

-- ---------------------------------------------------------------------------
-- Storage: private bucket for books and covers, one folder per user.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('books', 'books', false, 52428800, array[
  'application/pdf', 'application/epub+zip', 'text/plain', 'image/jpeg', 'image/png', 'image/webp',
  'application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy books_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy books_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy books_storage_update on storage.objects for update to authenticated
  using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy books_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ===== 20261213000002_functions.sql =====
-- English Journey: server-side learning logic.
-- XP, goals, streaks and achievements are computed here so that the client can never
-- grant itself XP directly: xp_events / daily_activity have no client write policies.

-- ---------------------------------------------------------------------------
-- Time & level helpers
-- ---------------------------------------------------------------------------

create or replace function public.user_timezone(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.timezone from public.user_settings s where s.user_id = p_user), 'Asia/Jerusalem')
$$;

create or replace function public.user_local_date(p_user uuid, p_at timestamptz default now()) returns date
language sql stable security definer set search_path = '' as $$
  select (p_at at time zone public.user_timezone(p_user))::date
$$;

-- XP required to reach level L is 50 * L * (L - 1): 0, 100, 300, 600, 1000, ...
create or replace function public.level_for_xp(p_xp integer) returns integer
language sql immutable set search_path = '' as $$
  select greatest(1, floor((1 + sqrt(1 + 4 * greatest(p_xp, 0) / 50.0)) / 2)::integer)
$$;

create or replace function public.validate_timezone() returns trigger
language plpgsql set search_path = '' as $$
begin
  begin
    perform now() at time zone new.timezone;
  exception when others then
    raise exception 'invalid timezone: %', new.timezone using errcode = '22023';
  end;
  return new;
end $$;
create trigger user_settings_validate_timezone before insert or update of timezone on public.user_settings
  for each row execute function public.validate_timezone();

-- ---------------------------------------------------------------------------
-- New user bootstrap
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.daily_goals (user_id, goal_type, target, xp_reward, sort_order) values
    (new.id, 'reading_minutes', 10, 30, 1),
    (new.id, 'new_words', 5, 20, 2),
    (new.id, 'reviews', 10, 20, 3),
    (new.id, 'translations', 5, 20, 4),
    (new.id, 'comprehension', 1, 10, 5)
  on conflict (user_id, goal_type) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Daily activity, goals and XP (internal; not callable by clients)
-- ---------------------------------------------------------------------------

create or replace function public.bump_activity(
  p_user uuid,
  p_reading_seconds integer default 0,
  p_pages integer default 0,
  p_new_words integer default 0,
  p_reviews integer default 0,
  p_reviews_correct integer default 0,
  p_translations integer default 0,
  p_comprehension integer default 0,
  p_exercises integer default 0,
  p_exercises_correct integer default 0,
  p_words_mastered integer default 0
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := public.user_local_date(p_user);
begin
  insert into public.daily_activity as a (
    user_id, activity_date, reading_seconds, pages_read, new_words, reviews, reviews_correct,
    translations, comprehension, exercises, exercises_correct, words_mastered)
  values (p_user, v_date, p_reading_seconds, p_pages, p_new_words, p_reviews, p_reviews_correct,
    p_translations, p_comprehension, p_exercises, p_exercises_correct, p_words_mastered)
  on conflict (user_id, activity_date) do update set
    reading_seconds = a.reading_seconds + excluded.reading_seconds,
    pages_read = a.pages_read + excluded.pages_read,
    new_words = a.new_words + excluded.new_words,
    reviews = a.reviews + excluded.reviews,
    reviews_correct = a.reviews_correct + excluded.reviews_correct,
    translations = a.translations + excluded.translations,
    comprehension = a.comprehension + excluded.comprehension,
    exercises = a.exercises + excluded.exercises,
    exercises_correct = a.exercises_correct + excluded.exercises_correct,
    words_mastered = a.words_mastered + excluded.words_mastered,
    updated_at = now();
  perform public.evaluate_daily_goals(p_user);
end $$;

-- Awards XP at most once per (source, key). Per-source daily caps stop farming.
create or replace function public.award_xp(
  p_user uuid, p_source text, p_key text, p_amount integer, p_metadata jsonb default '{}'::jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := public.user_local_date(p_user);
  v_cap integer;
  v_today integer;
  v_amount integer := p_amount;
begin
  if p_amount is null or p_amount <= 0 then
    return 0;
  end if;

  v_cap := case p_source
    when 'reading' then 60
    when 'new_word' then 40
    when 'review' then 150
    when 'exercise' then 250
    else null end;

  if v_cap is not null then
    select coalesce(sum(x.amount), 0) into v_today
    from public.xp_events x
    where x.user_id = p_user and x.source = p_source and x.local_date = v_date;
    v_amount := least(v_amount, v_cap - v_today);
    if v_amount <= 0 then
      return 0;
    end if;
  end if;

  insert into public.xp_events (user_id, source, source_key, amount, local_date, metadata)
  values (p_user, p_source, p_key, v_amount, v_date, coalesce(p_metadata, '{}'::jsonb))
  on conflict (user_id, source, source_key) do nothing;
  if not found then
    return 0;
  end if;

  insert into public.daily_activity as a (user_id, activity_date, xp_earned)
  values (p_user, v_date, v_amount)
  on conflict (user_id, activity_date) do update set xp_earned = a.xp_earned + excluded.xp_earned, updated_at = now();

  update public.profiles set total_xp = total_xp + v_amount where id = p_user;

  if p_source <> 'achievement' then
    perform public.check_achievements(p_user);
  end if;
  return v_amount;
end $$;

create or replace function public.evaluate_daily_goals(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := public.user_local_date(p_user);
  v_act public.daily_activity;
  r record;
  v_value integer;
  v_done integer := 0;
  v_total integer := 0;
begin
  select * into v_act from public.daily_activity a where a.user_id = p_user and a.activity_date = v_date;
  if not found then
    return;
  end if;

  for r in
    select g.goal_type, g.target, g.xp_reward from public.daily_goals g
    where g.user_id = p_user and g.is_active order by g.sort_order
  loop
    v_total := v_total + 1;
    v_value := case r.goal_type
      when 'reading_minutes' then v_act.reading_seconds / 60
      when 'new_words' then v_act.new_words
      when 'reviews' then v_act.reviews
      when 'translations' then v_act.translations
      when 'comprehension' then v_act.comprehension
      when 'exercises' then v_act.exercises
      else 0 end;
    if v_value >= r.target then
      v_done := v_done + 1;
      perform public.award_xp(p_user, 'daily_goal', r.goal_type || ':' || v_date::text, r.xp_reward,
        jsonb_build_object('goal_type', r.goal_type, 'target', r.target));
    end if;
  end loop;

  update public.daily_activity a
  set goals_completed = v_done,
      all_goals_completed = (v_total > 0 and v_done = v_total) or a.all_goals_completed
  where a.user_id = p_user and a.activity_date = v_date;
end $$;

-- ---------------------------------------------------------------------------
-- Streaks & achievements
-- ---------------------------------------------------------------------------

create or replace function public.get_streaks(p_user uuid)
returns table (current_streak integer, longest_streak integer)
language sql stable security definer set search_path = '' as $$
  with d as (
    select a.activity_date from public.daily_activity a
    where a.user_id = p_user and (a.xp_earned > 0 or a.reading_seconds >= 60)
  ), g as (
    select activity_date, activity_date - (row_number() over (order by activity_date))::integer as grp from d
  ), runs as (
    select max(activity_date) as last_day, count(*)::integer as len from g group by grp
  )
  select
    coalesce((select r.len from runs r
              where r.last_day >= public.user_local_date(p_user) - 1
              order by r.last_day desc limit 1), 0),
    coalesce((select max(r.len) from runs r), 0)
$$;

create or replace function public.check_achievements(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_value integer;
  v_metrics jsonb;
  v_longest integer;
begin
  if not exists (
    select 1 from public.achievements a
    where not exists (select 1 from public.user_achievements u where u.user_id = p_user and u.achievement_code = a.code)
  ) then
    return;
  end if;

  select s.longest_streak into v_longest from public.get_streaks(p_user) s;

  v_metrics := jsonb_build_object(
    'books_uploaded', (select count(*) from public.books b where b.user_id = p_user),
    'books_completed', (select count(*) from public.books b where b.user_id = p_user and b.completed_at is not null),
    'words_saved', (select count(*) from public.vocabulary v where v.user_id = p_user),
    'words_mastered', (select count(*) from public.vocabulary v where v.user_id = p_user and v.status = 'mastered'),
    'reviews_done', (select count(*) from public.vocabulary_reviews x where x.user_id = p_user),
    'reading_minutes', (select coalesce(sum(a.reading_seconds), 0) / 60 from public.daily_activity a where a.user_id = p_user),
    'exercises_done', (select count(distinct e.exercise_id) from public.exercise_attempts e where e.user_id = p_user),
    'perfect_scores', (select count(*) from public.exercise_attempts e where e.user_id = p_user and e.score = 100),
    'streak', coalesce(v_longest, 0),
    'level', (select public.level_for_xp(p.total_xp) from public.profiles p where p.id = p_user),
    'full_challenge_days', (select count(*) from public.daily_activity a where a.user_id = p_user and a.all_goals_completed)
  );

  for r in
    select a.* from public.achievements a
    where not exists (select 1 from public.user_achievements u where u.user_id = p_user and u.achievement_code = a.code)
  loop
    v_value := coalesce((v_metrics ->> r.metric)::integer, 0);
    if v_value >= r.threshold then
      insert into public.user_achievements (user_id, achievement_code) values (p_user, r.code)
      on conflict do nothing;
      if found and r.xp_reward > 0 then
        perform public.award_xp(p_user, 'achievement', r.code, r.xp_reward, jsonb_build_object('code', r.code));
      end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Vocabulary: cards, status and reviews
-- ---------------------------------------------------------------------------

create or replace function public.on_vocabulary_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.vocabulary_cards (user_id, vocabulary_id, direction)
  values (new.user_id, new.id, 'en_he'), (new.user_id, new.id, 'he_en')
  on conflict (vocabulary_id, direction) do nothing;
  perform public.bump_activity(new.user_id, p_new_words => 1);
  perform public.award_xp(new.user_id, 'new_word', new.id::text, 2, jsonb_build_object('lemma', new.lemma));
  return new;
end $$;
create trigger vocabulary_after_insert after insert on public.vocabulary
  for each row execute function public.on_vocabulary_created();

-- A word is mastered only when BOTH directions are in long-term review with
-- stability >= 21 days after at least 3 successful repetitions.
create or replace function public.refresh_vocabulary_status(p_vocabulary_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_total integer; v_new integer; v_review integer; v_mastered integer; v_level integer;
  v_status text; v_old text; v_user uuid;
begin
  select v.status, v.user_id into v_old, v_user from public.vocabulary v where v.id = p_vocabulary_id;
  if not found then return null; end if;

  select count(*),
         count(*) filter (where c.state = 0),
         count(*) filter (where c.state = 2),
         count(*) filter (where c.state = 2 and c.stability >= 21 and c.reps >= 3),
         coalesce(round(100 * avg(least(c.stability, 21) / 21.0)), 0)
    into v_total, v_new, v_review, v_mastered, v_level
  from public.vocabulary_cards c where c.vocabulary_id = p_vocabulary_id;

  v_status := case
    when v_total = 0 or v_new = v_total then 'new'
    when v_mastered = v_total then 'mastered'
    when v_review = v_total then 'reviewing'
    else 'learning' end;

  update public.vocabulary v set
    status = v_status,
    mastery_level = least(100, greatest(0, v_level)),
    mastered_at = case when v_status = 'mastered' then coalesce(v.mastered_at, now()) else null end
  where v.id = p_vocabulary_id;

  if v_status = 'mastered' and v_old <> 'mastered' then
    perform public.bump_activity(v_user, p_words_mastered => 1);
  end if;
  return v_status;
end $$;

-- Atomically applies an FSRS scheduling result computed by the client (ts-fsrs)
-- and logs the review. Rejects replays: reps must advance by exactly one.
create or replace function public.record_review(
  p_card_id uuid,
  p_rating integer,
  p_due timestamptz,
  p_stability double precision,
  p_difficulty double precision,
  p_elapsed_days integer,
  p_scheduled_days integer,
  p_learning_steps integer,
  p_reps integer,
  p_lapses integer,
  p_state integer,
  p_duration_ms integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_card public.vocabulary_cards;
  v_date date;
  v_xp integer;
  v_status text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_rating not between 1 and 4 or p_state not between 0 and 3 then
    raise exception 'invalid rating or state' using errcode = '22023';
  end if;

  select * into v_card from public.vocabulary_cards c where c.id = p_card_id and c.user_id = v_uid for update;
  if not found then
    raise exception 'card not found' using errcode = 'P0002';
  end if;
  if p_reps <> v_card.reps + 1 then
    raise exception 'stale review (expected reps %)', v_card.reps + 1 using errcode = '40001';
  end if;
  if p_lapses < v_card.lapses or p_stability < 0 or p_difficulty < 0 or p_due < now() - interval '1 minute' then
    raise exception 'invalid scheduling state' using errcode = '22023';
  end if;

  update public.vocabulary_cards set
    due = p_due, stability = p_stability, difficulty = p_difficulty, elapsed_days = p_elapsed_days,
    scheduled_days = p_scheduled_days, learning_steps = p_learning_steps, reps = p_reps,
    lapses = p_lapses, state = p_state, last_review = now()
  where id = p_card_id;

  v_date := public.user_local_date(v_uid);
  insert into public.vocabulary_reviews (user_id, card_id, vocabulary_id, rating, state_before,
    stability_after, difficulty_after, scheduled_days, duration_ms, local_date)
  values (v_uid, p_card_id, v_card.vocabulary_id, p_rating, v_card.state, p_stability, p_difficulty,
    p_scheduled_days, least(greatest(p_duration_ms, 0), 3600000), v_date);

  perform public.bump_activity(v_uid, p_reviews => 1, p_reviews_correct => case when p_rating >= 3 then 1 else 0 end);
  v_xp := public.award_xp(v_uid, 'review', p_card_id::text || ':' || v_date::text, 1);
  v_status := public.refresh_vocabulary_status(v_card.vocabulary_id);

  return jsonb_build_object('xp', v_xp, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------------
-- Reading: active time heartbeats and completion
-- ---------------------------------------------------------------------------

-- The client sends the number of ACTIVE seconds (visible tab + recent interaction)
-- since its previous heartbeat. The server never accepts more than the wall-clock
-- time elapsed since the previous heartbeat, so idle or duplicated beats earn nothing.
create or replace function public.reading_heartbeat(
  p_session_id uuid, p_book_id uuid, p_active_seconds integer, p_pages integer, p_progress numeric
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_session public.reading_sessions;
  v_date date;
  v_allowed integer;
  v_secs integer;
  v_pages integer;
  v_before integer;
  v_after integer;
  v_xp integer := 0;
  v_new boolean := false;
  m integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.books b where b.id = p_book_id and b.user_id = v_uid) then
    raise exception 'book not found' using errcode = 'P0002';
  end if;
  v_date := public.user_local_date(v_uid);

  select * into v_session from public.reading_sessions s where s.id = p_session_id for update;
  if not found then
    insert into public.reading_sessions (id, user_id, book_id, local_date, started_at, last_heartbeat_at,
      start_progress, end_progress)
    values (p_session_id, v_uid, p_book_id, v_date,
      now() - make_interval(secs => least(greatest(coalesce(p_active_seconds, 0), 0), 60)),
      now() - make_interval(secs => least(greatest(coalesce(p_active_seconds, 0), 0), 60)),
      least(greatest(p_progress, 0), 1), least(greatest(p_progress, 0), 1))
    returning * into v_session;
    v_new := true;
  elsif v_session.user_id <> v_uid or v_session.book_id <> p_book_id then
    raise exception 'session mismatch' using errcode = '42501';
  end if;

  if v_new then
    -- The first beat of a session may report at most one minute of earlier activity.
    v_allowed := 60;
  else
    v_allowed := greatest(0, ceil(extract(epoch from (now() - v_session.last_heartbeat_at)))::integer + 2);
  end if;
  v_secs := least(greatest(coalesce(p_active_seconds, 0), 0), v_allowed, 120);
  v_pages := least(greatest(coalesce(p_pages, 0), 0), 10);

  update public.reading_sessions set
    active_seconds = active_seconds + v_secs,
    pages_read = pages_read + v_pages,
    last_heartbeat_at = now(),
    end_progress = least(greatest(p_progress, 0), 1)
  where id = p_session_id;

  update public.books set last_opened_at = now() where id = p_book_id;

  select coalesce((select a.reading_seconds from public.daily_activity a
                   where a.user_id = v_uid and a.activity_date = v_date), 0) into v_before;
  if v_secs > 0 or v_pages > 0 then
    perform public.bump_activity(v_uid, p_reading_seconds => v_secs, p_pages => v_pages);
  end if;
  v_after := v_before + v_secs;

  -- 1 XP per completed active reading minute (daily cap applies in award_xp).
  for m in (v_before / 60) + 1 .. (v_after / 60) loop
    v_xp := v_xp + public.award_xp(v_uid, 'reading', v_date::text || ':' || m::text, 1);
  end loop;

  return jsonb_build_object('accepted_seconds', v_secs, 'today_seconds', v_after, 'xp', v_xp);
end $$;

create or replace function public.on_reading_position_saved() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.progress >= 0.98 then
    update public.books set completed_at = now() where id = new.book_id and completed_at is null;
    if found then
      perform public.award_xp(new.user_id, 'book_completed', new.book_id::text, 50);
    end if;
  end if;
  return new;
end $$;
create trigger reading_positions_after_save after insert or update on public.reading_positions
  for each row execute function public.on_reading_position_saved();

create or replace function public.on_book_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.check_achievements(new.user_id);
  return new;
end $$;
create trigger books_after_insert after insert on public.books
  for each row execute function public.on_book_created();

-- ---------------------------------------------------------------------------
-- Exercises: counters, XP and adaptive difficulty
-- ---------------------------------------------------------------------------

create or replace function public.before_exercise_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select e.type into new.exercise_type from public.exercises e where e.id = new.exercise_id;
  new.local_date := public.user_local_date(new.user_id);
  return new;
end $$;
create trigger exercise_attempts_before_insert before insert on public.exercise_attempts
  for each row execute function public.before_exercise_attempt();

create or replace function public.after_exercise_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_first boolean;
  v_avg numeric;
begin
  -- Only the first attempt at an exercise counts toward goals, XP and skill level,
  -- so resubmitting the same exercise can never farm progress.
  v_first := not exists (
    select 1 from public.exercise_attempts a
    where a.exercise_id = new.exercise_id and a.id <> new.id);
  if not v_first then
    return new;
  end if;

  perform public.bump_activity(new.user_id,
    p_exercises => 1,
    p_exercises_correct => case when new.is_correct then 1 else 0 end,
    p_translations => case when new.exercise_type = 'translation' then 1 else 0 end,
    p_comprehension => case when new.exercise_type = 'reading_comprehension' then 1 else 0 end);

  perform public.award_xp(new.user_id, 'exercise', new.exercise_id::text,
    greatest(1, round(new.score / 10.0)::integer),
    jsonb_build_object('type', new.exercise_type, 'score', new.score));

  insert into public.skill_levels as s (user_id, skill, level, attempts, correct)
  values (new.user_id, new.exercise_type,
    least(5, greatest(1, 2 + (new.score - 70) / 100.0 * 0.4)), 1, case when new.is_correct then 1 else 0 end)
  on conflict (user_id, skill) do update set
    level = least(5, greatest(1, s.level + (new.score - 70) / 100.0 * 0.4)),
    attempts = s.attempts + 1,
    correct = s.correct + case when new.is_correct then 1 else 0 end,
    updated_at = now();

  select avg(s.level) into v_avg from public.skill_levels s where s.user_id = new.user_id and s.attempts >= 3;
  if v_avg is not null then
    update public.profiles set estimated_level = least(6, greatest(1, 1 + (v_avg - 1) * 1.25))
    where id = new.user_id;
  end if;
  return new;
end $$;
create trigger exercise_attempts_after_insert after insert on public.exercise_attempts
  for each row execute function public.after_exercise_attempt();

-- ---------------------------------------------------------------------------
-- Read models for the UI
-- ---------------------------------------------------------------------------

create or replace function public.get_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_tz text;
  v_settings public.user_settings;
  v_today public.daily_activity;
  v_xp integer;
  v_level integer;
  v_streak record;
  v_new_today integer;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_date := public.user_local_date(v_uid);
  v_tz := public.user_timezone(v_uid);
  select * into v_settings from public.user_settings s where s.user_id = v_uid;
  select * into v_today from public.daily_activity a where a.user_id = v_uid and a.activity_date = v_date;
  select p.total_xp into v_xp from public.profiles p where p.id = v_uid;
  v_xp := coalesce(v_xp, 0);
  v_level := public.level_for_xp(v_xp);
  select * into v_streak from public.get_streaks(v_uid);
  select count(*) into v_new_today from public.vocabulary_reviews r
    where r.user_id = v_uid and r.local_date = v_date and r.state_before = 0;

  v_result := jsonb_build_object(
    'date', v_date,
    'timezone', v_tz,
    'total_xp', v_xp,
    'level', v_level,
    'level_floor_xp', 50 * v_level * (v_level - 1),
    'next_level_xp', 50 * (v_level + 1) * v_level,
    'today_xp', coalesce(v_today.xp_earned, 0),
    'today', jsonb_build_object(
      'reading_seconds', coalesce(v_today.reading_seconds, 0),
      'new_words', coalesce(v_today.new_words, 0),
      'reviews', coalesce(v_today.reviews, 0),
      'translations', coalesce(v_today.translations, 0),
      'comprehension', coalesce(v_today.comprehension, 0),
      'exercises', coalesce(v_today.exercises, 0)),
    'current_streak', coalesce(v_streak.current_streak, 0),
    'longest_streak', coalesce(v_streak.longest_streak, 0),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'goal_type', g.goal_type, 'target', g.target, 'xp_reward', g.xp_reward,
        'value', case g.goal_type
          when 'reading_minutes' then coalesce(v_today.reading_seconds, 0) / 60
          when 'new_words' then coalesce(v_today.new_words, 0)
          when 'reviews' then coalesce(v_today.reviews, 0)
          when 'translations' then coalesce(v_today.translations, 0)
          when 'comprehension' then coalesce(v_today.comprehension, 0)
          when 'exercises' then coalesce(v_today.exercises, 0) end) order by g.sort_order)
      from public.daily_goals g where g.user_id = v_uid and g.is_active), '[]'::jsonb),
    'due_reviews', (select count(*) from public.vocabulary_cards c
      where c.user_id = v_uid and c.state <> 0 and c.due <= now()),
    'new_cards_available', least(
      greatest(coalesce(v_settings.new_cards_per_day, 15) - v_new_today, 0),
      (select count(*) from public.vocabulary_cards c where c.user_id = v_uid and c.state = 0)),
    'total_words', (select count(*) from public.vocabulary v where v.user_id = v_uid),
    'mastered_words', (select count(*) from public.vocabulary v where v.user_id = v_uid and v.status = 'mastered'),
    'week', (
      select jsonb_agg(jsonb_build_object(
        'date', d::date,
        'xp', coalesce(a.xp_earned, 0),
        'reading_seconds', coalesce(a.reading_seconds, 0),
        'new_words', coalesce(a.new_words, 0)) order by d)
      from generate_series((v_date - 6)::timestamp, v_date::timestamp, interval '1 day') d
      left join public.daily_activity a on a.user_id = v_uid and a.activity_date = d::date),
    'weekly_goals', jsonb_build_object(
      'xp', coalesce(v_settings.weekly_xp_goal, 500),
      'reading_minutes', coalesce(v_settings.weekly_reading_minutes_goal, 70),
      'new_words', coalesce(v_settings.weekly_new_words_goal, 25)),
    'week_start', date_trunc('week', v_date)::date,
    'week_totals', (
      select jsonb_build_object(
        'xp', coalesce(sum(a.xp_earned), 0),
        'reading_minutes', coalesce(sum(a.reading_seconds), 0) / 60,
        'new_words', coalesce(sum(a.new_words), 0))
      from public.daily_activity a
      where a.user_id = v_uid and a.activity_date between date_trunc('week', v_date)::date and v_date),
    'current_book', (
      select jsonb_build_object(
        'id', b.id, 'title', b.title, 'author', b.author, 'format', b.format, 'cover_path', b.cover_path,
        'progress', coalesce(rp.progress, 0), 'location', rp.location, 'page_count', b.page_count,
        'section_count', b.section_count)
      from public.books b
      left join public.reading_positions rp on rp.book_id = b.id
      where b.user_id = v_uid
      order by greatest(b.last_opened_at, rp.updated_at) desc nulls last, b.created_at desc
      limit 1),
    'recent_achievements', coalesce((
      select jsonb_agg(x) from (
        select a.code, a.title, a.title_he, a.icon, u.unlocked_at
        from public.user_achievements u join public.achievements a on a.code = u.achievement_code
        where u.user_id = v_uid order by u.unlocked_at desc limit 3) x), '[]'::jsonb),
    'estimated_level', (select p.estimated_level from public.profiles p where p.id = v_uid)
  );
  return v_result;
end $$;

create or replace function public.get_stats(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_tz text;
  v_from date;
  v_streak record;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  p_days := least(greatest(coalesce(p_days, 30), 7), 366);
  v_date := public.user_local_date(v_uid);
  v_tz := public.user_timezone(v_uid);
  v_from := v_date - (p_days - 1);
  select * into v_streak from public.get_streaks(v_uid);

  return jsonb_build_object(
    'from', v_from,
    'to', v_date,
    'daily', (
      select jsonb_agg(jsonb_build_object(
        'date', d::date,
        'reading_minutes', round(coalesce(a.reading_seconds, 0) / 60.0, 1),
        'pages', coalesce(a.pages_read, 0),
        'xp', coalesce(a.xp_earned, 0),
        'new_words', coalesce(a.new_words, 0),
        'reviews', coalesce(a.reviews, 0),
        'reviews_correct', coalesce(a.reviews_correct, 0),
        'exercises', coalesce(a.exercises, 0),
        'exercises_correct', coalesce(a.exercises_correct, 0),
        'total_words', (select count(*) from public.vocabulary v
          where v.user_id = v_uid and (v.created_at at time zone v_tz)::date <= d::date),
        'mastered_words', (select count(*) from public.vocabulary v
          where v.user_id = v_uid and v.mastered_at is not null and (v.mastered_at at time zone v_tz)::date <= d::date)
      ) order by d)
      from generate_series(v_from::timestamp, v_date::timestamp, interval '1 day') d
      left join public.daily_activity a on a.user_id = v_uid and a.activity_date = d::date),
    'retention', (
      select jsonb_build_object(
        'reviews', count(*),
        'recalled', count(*) filter (where r.rating >= 2),
        'rate', case when count(*) = 0 then null else round(count(*) filter (where r.rating >= 2)::numeric / count(*), 3) end)
      from public.vocabulary_reviews r
      where r.user_id = v_uid and r.local_date >= v_from and r.state_before in (2, 3)),
    'accuracy_by_type', coalesce((
      select jsonb_agg(jsonb_build_object('type', t.exercise_type, 'attempts', t.n, 'avg_score', t.avg_score,
        'correct_rate', t.correct_rate) order by t.exercise_type)
      from (
        select e.exercise_type, count(*) as n, round(avg(e.score), 1) as avg_score,
          round(count(*) filter (where e.is_correct)::numeric / count(*), 3) as correct_rate
        from public.exercise_attempts e
        where e.user_id = v_uid and e.local_date >= v_from
        group by e.exercise_type) t), '[]'::jsonb),
    'mistakes_by_category', coalesce((
      select jsonb_agg(jsonb_build_object('category', m.category, 'count', m.n) order by m.n desc)
      from (
        select um.category, count(*) as n from public.user_mistakes um
        where um.user_id = v_uid and (um.created_at at time zone v_tz)::date >= v_from
        group by um.category) m), '[]'::jsonb),
    'recent_mistakes', coalesce((
      select jsonb_agg(x) from (
        select um.category, um.description, um.wrong_text, um.correct_text, um.created_at
        from public.user_mistakes um where um.user_id = v_uid order by um.created_at desc limit 8) x), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('skill', s.skill, 'level', s.level, 'attempts', s.attempts, 'correct', s.correct))
      from public.skill_levels s where s.user_id = v_uid), '[]'::jsonb),
    'totals', jsonb_build_object(
      'total_xp', (select p.total_xp from public.profiles p where p.id = v_uid),
      'estimated_level', (select p.estimated_level from public.profiles p where p.id = v_uid),
      'reading_minutes', (select coalesce(sum(a.reading_seconds), 0) / 60 from public.daily_activity a where a.user_id = v_uid),
      'pages_read', (select coalesce(sum(a.pages_read), 0) from public.daily_activity a where a.user_id = v_uid),
      'books_completed', (select count(*) from public.books b where b.user_id = v_uid and b.completed_at is not null),
      'books_total', (select count(*) from public.books b where b.user_id = v_uid),
      'words_total', (select count(*) from public.vocabulary v where v.user_id = v_uid),
      'words_mastered', (select count(*) from public.vocabulary v where v.user_id = v_uid and v.status = 'mastered'),
      'current_streak', coalesce(v_streak.current_streak, 0),
      'longest_streak', coalesce(v_streak.longest_streak, 0)),
    'records', jsonb_build_object(
      'best_day_xp', (select coalesce(max(a.xp_earned), 0) from public.daily_activity a where a.user_id = v_uid),
      'best_day_reading_minutes', (select coalesce(max(a.reading_seconds), 0) / 60 from public.daily_activity a where a.user_id = v_uid),
      'most_words_in_day', (select coalesce(max(a.new_words), 0) from public.daily_activity a where a.user_id = v_uid),
      'most_reviews_in_day', (select coalesce(max(a.reviews), 0) from public.daily_activity a where a.user_id = v_uid),
      'longest_session_minutes', (select coalesce(max(s.active_seconds), 0) / 60 from public.reading_sessions s where s.user_id = v_uid)),
    'books_completed_in_range', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'completed_at', b.completed_at))
      from public.books b
      where b.user_id = v_uid and b.completed_at is not null and (b.completed_at at time zone v_tz)::date >= v_from), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Privileges: internal helpers are not callable through the API.
-- ---------------------------------------------------------------------------

revoke execute on function public.bump_activity(uuid, integer, integer, integer, integer, integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.award_xp(uuid, text, text, integer, jsonb) from public, anon, authenticated;
revoke execute on function public.evaluate_daily_goals(uuid) from public, anon, authenticated;
revoke execute on function public.check_achievements(uuid) from public, anon, authenticated;
revoke execute on function public.refresh_vocabulary_status(uuid) from public, anon, authenticated;
revoke execute on function public.get_streaks(uuid) from public, anon, authenticated;
revoke execute on function public.user_timezone(uuid) from public, anon, authenticated;
revoke execute on function public.user_local_date(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

revoke execute on function public.record_review(uuid, integer, timestamptz, double precision, double precision, integer, integer, integer, integer, integer, integer, integer) from public, anon;
revoke execute on function public.reading_heartbeat(uuid, uuid, integer, integer, numeric) from public, anon;
revoke execute on function public.get_dashboard() from public, anon;
revoke execute on function public.get_stats(integer) from public, anon;
grant execute on function public.record_review(uuid, integer, timestamptz, double precision, double precision, integer, integer, integer, integer, integer, integer, integer) to authenticated;
grant execute on function public.reading_heartbeat(uuid, uuid, integer, integer, numeric) to authenticated;
grant execute on function public.get_dashboard() to authenticated;
grant execute on function public.get_stats(integer) to authenticated;

-- ===== 20261213000003_achievements.sql =====
-- Achievement catalogue (global, read-only for users).
insert into public.achievements (code, title, title_he, description, description_he, icon, metric, threshold, xp_reward, sort_order) values
  ('first_book', 'Bookworm', 'תולעת ספרים', 'Add your first book to the library.', 'הוסף את הספר הראשון לספרייה.', 'book-plus', 'books_uploaded', 1, 10, 1),
  ('first_word', 'First Word', 'מילה ראשונה', 'Save your first vocabulary word.', 'שמור את המילה הראשונה שלך.', 'sparkles', 'words_saved', 1, 10, 2),
  ('words_50', 'Collector', 'אספן מילים', 'Save 50 vocabulary words.', 'שמור 50 מילים.', 'library', 'words_saved', 50, 30, 3),
  ('words_250', 'Word Hoarder', 'אוצר מילים', 'Save 250 vocabulary words.', 'שמור 250 מילים.', 'gem', 'words_saved', 250, 75, 4),
  ('mastered_10', 'It Sticks', 'זה נדבק', 'Master 10 words through spaced repetition.', 'שלוט ב-10 מילים בחזרה מרווחת.', 'brain', 'words_mastered', 10, 40, 5),
  ('mastered_100', 'Long-Term Memory', 'זיכרון ארוך טווח', 'Master 100 words.', 'שלוט ב-100 מילים.', 'crown', 'words_mastered', 100, 150, 6),
  ('reviews_100', 'Diligent', 'חרוץ', 'Complete 100 flashcard reviews.', 'השלם 100 חזרות בכרטיסיות.', 'layers', 'reviews_done', 100, 30, 7),
  ('reading_60', 'Hour of Reading', 'שעת קריאה', 'Read actively for 60 minutes in total.', 'קרא באופן פעיל 60 דקות בסך הכול.', 'clock', 'reading_minutes', 60, 30, 8),
  ('reading_600', 'Devoted Reader', 'קורא מסור', 'Read actively for 10 hours in total.', 'קרא באופן פעיל 10 שעות בסך הכול.', 'book-open', 'reading_minutes', 600, 100, 9),
  ('book_done', 'The End', 'הסוף', 'Finish reading a book.', 'סיים לקרוא ספר.', 'flag', 'books_completed', 1, 50, 10),
  ('exercises_10', 'Practice Makes Progress', 'תרגול מביא התקדמות', 'Complete 10 exercises.', 'השלם 10 תרגילים.', 'pencil', 'exercises_done', 10, 20, 11),
  ('exercises_100', 'Practice Machine', 'מכונת תרגול', 'Complete 100 exercises.', 'השלם 100 תרגילים.', 'dumbbell', 'exercises_done', 100, 100, 12),
  ('perfect_5', 'Flawless', 'ללא רבב', 'Score 100 on five exercises.', 'קבל ציון 100 בחמישה תרגילים.', 'target', 'perfect_scores', 5, 30, 13),
  ('streak_3', 'On a Roll', 'ברצף', 'Keep a 3-day learning streak.', 'שמור על רצף למידה של 3 ימים.', 'flame', 'streak', 3, 15, 14),
  ('streak_7', 'Week Warrior', 'לוחם שבועי', 'Keep a 7-day learning streak.', 'שמור על רצף למידה של 7 ימים.', 'flame', 'streak', 7, 40, 15),
  ('streak_30', 'Unstoppable', 'בלתי ניתן לעצירה', 'Keep a 30-day learning streak.', 'שמור על רצף למידה של 30 ימים.', 'flame', 'streak', 30, 150, 16),
  ('challenge_1', 'Challenge Accepted', 'האתגר התקבל', 'Complete every daily goal in one day.', 'השלם את כל היעדים היומיים ביום אחד.', 'trophy', 'full_challenge_days', 1, 20, 17),
  ('challenge_7', 'Consistency', 'עקביות', 'Complete the full daily challenge on 7 days.', 'השלם את האתגר היומי המלא ב-7 ימים.', 'trophy', 'full_challenge_days', 7, 70, 18),
  ('level_5', 'Level 5', 'רמה 5', 'Reach level 5.', 'הגע לרמה 5.', 'star', 'level', 5, 0, 19),
  ('level_10', 'Level 10', 'רמה 10', 'Reach level 10.', 'הגע לרמה 10.', 'star', 'level', 10, 0, 20)
on conflict (code) do update set
  title = excluded.title, title_he = excluded.title_he, description = excluded.description,
  description_he = excluded.description_he, icon = excluded.icon, metric = excluded.metric,
  threshold = excluded.threshold, xp_reward = excluded.xp_reward, sort_order = excluded.sort_order;

-- ===== 20261214000001_grants.sql =====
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

-- ===== 20261215000001_word_family.sql =====
-- Word family for saved words: inflections (past, plural, -ing, ...) and related words
-- from the same root, each with a Hebrew label and meaning: [{form, label_he, translation_he, kind}].
alter table public.vocabulary
  add column if not exists word_family jsonb not null default '[]'::jsonb;

do $$ begin
  alter table public.vocabulary
    add constraint vocabulary_word_family_is_array check (jsonb_typeof(word_family) = 'array');
exception when duplicate_object then null;
end $$;

-- ===== 20261215000002_difficulty_feedback.sql =====
-- "Too easy" / "Too hard" on an exercise moves the learner's level for that exercise type
-- by one whole step (1-5), so the next generated exercises are harder or easier.
create or replace function public.rate_exercise_difficulty(p_exercise_id uuid, p_rating text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_type text;
  v_difficulty smallint;
  v_current numeric;
  v_level numeric;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_rating not in ('easy', 'hard') then
    raise exception 'invalid rating' using errcode = '22023';
  end if;
  select e.type, e.difficulty into v_type, v_difficulty
  from public.exercises e where e.id = p_exercise_id and e.user_id = v_uid;
  if v_type is null then
    raise exception 'exercise not found' using errcode = 'P0002';
  end if;

  select s.level into v_current from public.skill_levels s where s.user_id = v_uid and s.skill = v_type;
  v_current := coalesce(v_current, 2);
  if p_rating = 'easy' then
    v_level := least(5, round(greatest(v_current, v_difficulty)) + 1);
  else
    v_level := greatest(1, round(least(v_current, v_difficulty)) - 1);
  end if;

  insert into public.skill_levels as s (user_id, skill, level)
  values (v_uid, v_type, v_level)
  on conflict (user_id, skill) do update set level = excluded.level, updated_at = now();
  return v_level::integer;
end $$;

revoke execute on function public.rate_exercise_difficulty(uuid, text) from public, anon;
grant execute on function public.rate_exercise_difficulty(uuid, text) to authenticated;

-- ===== 20261216000001_reading_words.sql =====
-- Daily reading goal measured in words read (how far the "read up to here" mark moves
-- forward) instead of active minutes.

alter table public.daily_activity add column if not exists words_read integer not null default 0;

alter table public.daily_goals drop constraint if exists daily_goals_goal_type_check;
alter table public.daily_goals add constraint daily_goals_goal_type_check check (goal_type in (
  'reading_minutes', 'reading_words', 'new_words', 'reviews', 'translations', 'comprehension', 'exercises'));
alter table public.daily_goals drop constraint if exists daily_goals_target_check;
alter table public.daily_goals add constraint daily_goals_target_check check (target between 1 and 100000);

-- Existing users: the reading-minutes goal becomes a 1,000-word goal (same reward and order).
insert into public.daily_goals (user_id, goal_type, target, xp_reward, is_active, sort_order)
select g.user_id, 'reading_words', 1000, g.xp_reward, g.is_active, g.sort_order
from public.daily_goals g
where g.goal_type = 'reading_minutes'
on conflict (user_id, goal_type) do nothing;
update public.daily_goals set is_active = false where goal_type = 'reading_minutes';

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.daily_goals (user_id, goal_type, target, xp_reward, sort_order) values
    (new.id, 'reading_words', 1000, 30, 1),
    (new.id, 'new_words', 5, 20, 2),
    (new.id, 'reviews', 10, 20, 3),
    (new.id, 'translations', 5, 20, 4),
    (new.id, 'comprehension', 1, 10, 5)
  on conflict (user_id, goal_type) do nothing;
  return new;
end $$;

create or replace function public.evaluate_daily_goals(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := public.user_local_date(p_user);
  v_act public.daily_activity;
  r record;
  v_value integer;
  v_done integer := 0;
  v_total integer := 0;
begin
  select * into v_act from public.daily_activity a where a.user_id = p_user and a.activity_date = v_date;
  if not found then
    return;
  end if;

  for r in
    select g.goal_type, g.target, g.xp_reward from public.daily_goals g
    where g.user_id = p_user and g.is_active order by g.sort_order
  loop
    v_total := v_total + 1;
    v_value := case r.goal_type
      when 'reading_minutes' then v_act.reading_seconds / 60
      when 'reading_words' then v_act.words_read
      when 'new_words' then v_act.new_words
      when 'reviews' then v_act.reviews
      when 'translations' then v_act.translations
      when 'comprehension' then v_act.comprehension
      when 'exercises' then v_act.exercises
      else 0 end;
    if v_value >= r.target then
      v_done := v_done + 1;
      perform public.award_xp(p_user, 'daily_goal', r.goal_type || ':' || v_date::text, r.xp_reward,
        jsonb_build_object('goal_type', r.goal_type, 'target', r.target));
    end if;
  end loop;

  update public.daily_activity a
  set goals_completed = v_done,
      all_goals_completed = (v_total > 0 and v_done = v_total) or a.all_goals_completed
  where a.user_id = p_user and a.activity_date = v_date;
end $$;

create or replace function public.get_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_tz text;
  v_settings public.user_settings;
  v_today public.daily_activity;
  v_xp integer;
  v_level integer;
  v_streak record;
  v_new_today integer;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_date := public.user_local_date(v_uid);
  v_tz := public.user_timezone(v_uid);
  select * into v_settings from public.user_settings s where s.user_id = v_uid;
  select * into v_today from public.daily_activity a where a.user_id = v_uid and a.activity_date = v_date;
  select p.total_xp into v_xp from public.profiles p where p.id = v_uid;
  v_xp := coalesce(v_xp, 0);
  v_level := public.level_for_xp(v_xp);
  select * into v_streak from public.get_streaks(v_uid);
  select count(*) into v_new_today from public.vocabulary_reviews r
    where r.user_id = v_uid and r.local_date = v_date and r.state_before = 0;

  v_result := jsonb_build_object(
    'date', v_date,
    'timezone', v_tz,
    'total_xp', v_xp,
    'level', v_level,
    'level_floor_xp', 50 * v_level * (v_level - 1),
    'next_level_xp', 50 * (v_level + 1) * v_level,
    'today_xp', coalesce(v_today.xp_earned, 0),
    'today', jsonb_build_object(
      'reading_seconds', coalesce(v_today.reading_seconds, 0),
      'words_read', coalesce(v_today.words_read, 0),
      'new_words', coalesce(v_today.new_words, 0),
      'reviews', coalesce(v_today.reviews, 0),
      'translations', coalesce(v_today.translations, 0),
      'comprehension', coalesce(v_today.comprehension, 0),
      'exercises', coalesce(v_today.exercises, 0)),
    'current_streak', coalesce(v_streak.current_streak, 0),
    'longest_streak', coalesce(v_streak.longest_streak, 0),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'goal_type', g.goal_type, 'target', g.target, 'xp_reward', g.xp_reward,
        'value', case g.goal_type
          when 'reading_minutes' then coalesce(v_today.reading_seconds, 0) / 60
          when 'reading_words' then coalesce(v_today.words_read, 0)
          when 'new_words' then coalesce(v_today.new_words, 0)
          when 'reviews' then coalesce(v_today.reviews, 0)
          when 'translations' then coalesce(v_today.translations, 0)
          when 'comprehension' then coalesce(v_today.comprehension, 0)
          when 'exercises' then coalesce(v_today.exercises, 0) end) order by g.sort_order)
      from public.daily_goals g where g.user_id = v_uid and g.is_active), '[]'::jsonb),
    'due_reviews', (select count(*) from public.vocabulary_cards c
      where c.user_id = v_uid and c.state <> 0 and c.due <= now()),
    'new_cards_available', least(
      greatest(coalesce(v_settings.new_cards_per_day, 15) - v_new_today, 0),
      (select count(*) from public.vocabulary_cards c where c.user_id = v_uid and c.state = 0)),
    'total_words', (select count(*) from public.vocabulary v where v.user_id = v_uid),
    'mastered_words', (select count(*) from public.vocabulary v where v.user_id = v_uid and v.status = 'mastered'),
    'week', (
      select jsonb_agg(jsonb_build_object(
        'date', d::date,
        'xp', coalesce(a.xp_earned, 0),
        'reading_seconds', coalesce(a.reading_seconds, 0),
        'new_words', coalesce(a.new_words, 0)) order by d)
      from generate_series((v_date - 6)::timestamp, v_date::timestamp, interval '1 day') d
      left join public.daily_activity a on a.user_id = v_uid and a.activity_date = d::date),
    'weekly_goals', jsonb_build_object(
      'xp', coalesce(v_settings.weekly_xp_goal, 500),
      'reading_minutes', coalesce(v_settings.weekly_reading_minutes_goal, 70),
      'new_words', coalesce(v_settings.weekly_new_words_goal, 25)),
    'week_start', date_trunc('week', v_date)::date,
    'week_totals', (
      select jsonb_build_object(
        'xp', coalesce(sum(a.xp_earned), 0),
        'reading_minutes', coalesce(sum(a.reading_seconds), 0) / 60,
        'new_words', coalesce(sum(a.new_words), 0))
      from public.daily_activity a
      where a.user_id = v_uid and a.activity_date between date_trunc('week', v_date)::date and v_date),
    'current_book', (
      select jsonb_build_object(
        'id', b.id, 'title', b.title, 'author', b.author, 'format', b.format, 'cover_path', b.cover_path,
        'progress', coalesce(rp.progress, 0), 'location', rp.location, 'page_count', b.page_count,
        'section_count', b.section_count)
      from public.books b
      left join public.reading_positions rp on rp.book_id = b.id
      where b.user_id = v_uid
      order by greatest(b.last_opened_at, rp.updated_at) desc nulls last, b.created_at desc
      limit 1),
    'recent_achievements', coalesce((
      select jsonb_agg(x) from (
        select a.code, a.title, a.title_he, a.icon, u.unlocked_at
        from public.user_achievements u join public.achievements a on a.code = u.achievement_code
        where u.user_id = v_uid order by u.unlocked_at desc limit 3) x), '[]'::jsonb),
    'estimated_level', (select p.estimated_level from public.profiles p where p.id = v_uid)
  );
  return v_result;
end $$;

-- Adds words read in a book today (the client counts the words the mark moved past).
create or replace function public.record_words_read(p_book_id uuid, p_words integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_words integer := least(greatest(coalesce(p_words, 0), 0), 10000);
  v_xp_before integer;
  v_xp_after integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.books b where b.id = p_book_id and b.user_id = v_uid) then
    raise exception 'book not found' using errcode = 'P0002';
  end if;
  v_date := public.user_local_date(v_uid);
  select coalesce((select a.xp_earned from public.daily_activity a
                   where a.user_id = v_uid and a.activity_date = v_date), 0) into v_xp_before;
  if v_words > 0 then
    insert into public.daily_activity as a (user_id, activity_date, words_read)
    values (v_uid, v_date, v_words)
    on conflict (user_id, activity_date) do update set words_read = a.words_read + excluded.words_read, updated_at = now();
    perform public.evaluate_daily_goals(v_uid);
  end if;
  select coalesce(a.xp_earned, 0), a.words_read into v_xp_after, v_words
  from public.daily_activity a where a.user_id = v_uid and a.activity_date = v_date;
  return jsonb_build_object('today_words', coalesce(v_words, 0), 'xp', greatest(0, coalesce(v_xp_after, 0) - v_xp_before));
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.evaluate_daily_goals(uuid) from public, anon, authenticated;
revoke execute on function public.get_dashboard() from public, anon;
grant execute on function public.get_dashboard() to authenticated;
revoke execute on function public.record_words_read(uuid, integer) from public, anon;
grant execute on function public.record_words_read(uuid, integer) to authenticated;

-- ===== 20261217000001_sentence_pairs.sql =====
-- "Which sentence is correct?": pairs of the learner's own answer and its corrected version
-- (from exercise attempts). The learner can retire a pair once the lesson is learned.

create table if not exists public.sentence_pair_dismissals (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  attempt_id uuid not null references public.exercise_attempts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, attempt_id)
);

alter table public.sentence_pair_dismissals enable row level security;

drop policy if exists sentence_pair_dismissals_select on public.sentence_pair_dismissals;
create policy sentence_pair_dismissals_select on public.sentence_pair_dismissals
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists sentence_pair_dismissals_insert on public.sentence_pair_dismissals;
create policy sentence_pair_dismissals_insert on public.sentence_pair_dismissals
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.exercise_attempts a where a.id = attempt_id and a.user_id = (select auth.uid())));
drop policy if exists sentence_pair_dismissals_delete on public.sentence_pair_dismissals;
create policy sentence_pair_dismissals_delete on public.sentence_pair_dismissals
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.sentence_pair_dismissals from anon, public;
grant select, insert, delete on public.sentence_pair_dismissals to authenticated;

-- ===== 20261218000001_daily_sessions.sql =====
-- Daily reading session: each day a short passage of whole paragraphs (about the daily
-- words goal). The learner first marks the words they need, all of them are translated in
-- one go, then they read (taps show the ready meanings), practise the day's words, and an
-- AI summary in Hebrew is kept as tomorrow's reminder.

create table if not exists public.daily_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_date date not null,
  book_id uuid references public.books (id) on delete set null,
  book_title text check (char_length(book_title) <= 500),
  -- First and last paragraph of the passage: { "section": int, "block": int }
  start_loc jsonb not null,
  end_loc jsonb not null,
  word_count integer not null default 0 check (word_count between 0 and 100000),
  status text not null default 'marking' check (status in ('marking', 'reading', 'practice', 'done')),
  -- Words the learner marked: [{ "section", "block", "start", "end", "surface", "sentence" }]
  marks jsonb not null default '[]'::jsonb check (jsonb_typeof(marks) = 'array'),
  -- Meanings by mark key "section:block:start"
  translations jsonb not null default '{}'::jsonb check (jsonb_typeof(translations) = 'object'),
  summary_he text check (char_length(summary_he) <= 4000),
  practice jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, session_date)
);
create index if not exists daily_sessions_user_idx on public.daily_sessions (user_id, session_date desc);

alter table public.daily_sessions enable row level security;

drop policy if exists daily_sessions_select on public.daily_sessions;
create policy daily_sessions_select on public.daily_sessions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists daily_sessions_insert on public.daily_sessions;
create policy daily_sessions_insert on public.daily_sessions
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and (book_id is null or exists (select 1 from public.books b where b.id = book_id and b.user_id = (select auth.uid()))));
drop policy if exists daily_sessions_update on public.daily_sessions;
create policy daily_sessions_update on public.daily_sessions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists daily_sessions_delete on public.daily_sessions;
create policy daily_sessions_delete on public.daily_sessions
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.daily_sessions from anon, public;
grant select, insert, update, delete on public.daily_sessions to authenticated;

-- Today's date in the learner's own time zone, today's session and the latest earlier one.
create or replace function public.get_daily_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  v_date := public.user_local_date(v_uid);
  return jsonb_build_object(
    'today', v_date,
    'session', (select to_jsonb(s) from public.daily_sessions s where s.user_id = v_uid and s.session_date = v_date),
    'previous', (select to_jsonb(s) from public.daily_sessions s
                 where s.user_id = v_uid and s.session_date < v_date
                 order by s.session_date desc limit 1)
  );
end $$;

revoke execute on function public.get_daily_state() from public, anon;
grant execute on function public.get_daily_state() to authenticated;

-- The daily words goal becomes about 200 words: one short passage a day.
update public.daily_goals set target = 200 where goal_type = 'reading_words' and target = 1000;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.daily_goals (user_id, goal_type, target, xp_reward, sort_order) values
    (new.id, 'reading_words', 200, 30, 1),
    (new.id, 'new_words', 5, 20, 2),
    (new.id, 'reviews', 10, 20, 3),
    (new.id, 'translations', 5, 20, 4),
    (new.id, 'comprehension', 1, 10, 5)
  on conflict (user_id, goal_type) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ===== 20261220000001_daily_books =====
-- Daily reading per book: each book has its own daily passage and practice (one day one book,
-- the next day another). The chosen book is kept in the settings. Phrases of a passage
-- (e.g. "lay down") are prepared with it, and exercises can be made for one day's words.

alter table public.daily_sessions drop constraint if exists daily_sessions_user_id_session_date_key;
create unique index if not exists daily_sessions_user_date_book_key on public.daily_sessions (user_id, session_date, book_id);

-- Multi-word expressions of the passage: [{ "text": as written, "result": translation }]; null = not prepared yet.
alter table public.daily_sessions add column if not exists phrases jsonb
  check (phrases is null or jsonb_typeof(phrases) = 'array');

alter table public.user_settings add column if not exists daily_book_id uuid references public.books (id) on delete set null;

alter table public.exercises add column if not exists daily_session_id uuid references public.daily_sessions (id) on delete set null;
create index if not exists exercises_daily_session_idx on public.exercises (daily_session_id) where daily_session_id is not null;

-- Today's date (learner's time zone), the daily book, its passage today, its latest earlier
-- passage (the reminder) and the latest passage with words to practise (the practice focus).
create or replace function public.get_daily_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_book uuid;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  v_date := public.user_local_date(v_uid);
  select s.daily_book_id into v_book from public.user_settings s
    join public.books b on b.id = s.daily_book_id and b.user_id = v_uid
    where s.user_id = v_uid;
  if v_book is null then
    select d.book_id into v_book from public.daily_sessions d
      where d.user_id = v_uid and d.book_id is not null and d.session_date <= v_date
      order by d.session_date desc, d.updated_at desc limit 1;
  end if;
  if v_book is null then
    select p.book_id into v_book from public.reading_positions p
      join public.books b on b.id = p.book_id
      where p.user_id = v_uid order by p.updated_at desc limit 1;
  end if;
  if v_book is null then
    select b.id into v_book from public.books b
      where b.user_id = v_uid and b.text_status is distinct from 'scanned'
      order by b.last_opened_at desc nulls last, b.created_at desc limit 1;
  end if;
  return jsonb_build_object(
    'today', v_date,
    'book_id', v_book,
    'session', (select to_jsonb(s) from public.daily_sessions s
                where s.user_id = v_uid and s.session_date = v_date and s.book_id is not distinct from v_book),
    'previous', (select to_jsonb(s) from public.daily_sessions s
                 where s.user_id = v_uid and s.session_date < v_date and s.book_id is not distinct from v_book
                 order by s.session_date desc limit 1),
    'focus', (select to_jsonb(s) from public.daily_sessions s
              where s.user_id = v_uid and s.session_date <= v_date and s.book_id is not distinct from v_book
                and s.status in ('practice', 'done', 'reading')
                and exists (select 1 from jsonb_object_keys(s.translations) k where k not like 'g:%')
              order by s.session_date desc limit 1)
  );
end $$;

revoke execute on function public.get_daily_state() from public, anon;
grant execute on function public.get_daily_state() to authenticated;

-- ===== 20261220000002_daily_more =====
-- More than one daily reading on the same day: each reading of a day (per book) has its own
-- number (seq 1, 2, …). "Today's reading" is the latest one of the day.

alter table public.daily_sessions add column if not exists seq int not null default 1 check (seq >= 1);
drop index if exists public.daily_sessions_user_date_book_key;
create unique index if not exists daily_sessions_user_date_book_seq_key on public.daily_sessions (user_id, session_date, book_id, seq);

create or replace function public.get_daily_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_book uuid;
  v_session public.daily_sessions;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  v_date := public.user_local_date(v_uid);
  select s.daily_book_id into v_book from public.user_settings s
    join public.books b on b.id = s.daily_book_id and b.user_id = v_uid
    where s.user_id = v_uid;
  if v_book is null then
    select d.book_id into v_book from public.daily_sessions d
      where d.user_id = v_uid and d.book_id is not null and d.session_date <= v_date
      order by d.session_date desc, d.seq desc, d.updated_at desc limit 1;
  end if;
  if v_book is null then
    select p.book_id into v_book from public.reading_positions p
      join public.books b on b.id = p.book_id
      where p.user_id = v_uid order by p.updated_at desc limit 1;
  end if;
  if v_book is null then
    select b.id into v_book from public.books b
      where b.user_id = v_uid and b.text_status is distinct from 'scanned'
      order by b.last_opened_at desc nulls last, b.created_at desc limit 1;
  end if;
  select * into v_session from public.daily_sessions s
    where s.user_id = v_uid and s.session_date = v_date and s.book_id is not distinct from v_book
    order by s.seq desc limit 1;
  return jsonb_build_object(
    'today', v_date,
    'book_id', v_book,
    'session', case when v_session.id is null then null else to_jsonb(v_session) end,
    -- The reading before today's latest one (an earlier day, or earlier the same day).
    'previous', (select to_jsonb(s) from public.daily_sessions s
                 where s.user_id = v_uid and s.book_id is not distinct from v_book
                   and (s.session_date < v_date or (s.session_date = v_date and s.seq < coalesce(v_session.seq, 1)))
                 order by s.session_date desc, s.seq desc limit 1),
    'focus', (select to_jsonb(s) from public.daily_sessions s
              where s.user_id = v_uid and s.session_date <= v_date and s.book_id is not distinct from v_book
                and s.status in ('practice', 'done', 'reading')
                and exists (select 1 from jsonb_object_keys(s.translations) k where k not like 'g:%')
              order by s.session_date desc, s.seq desc limit 1)
  );
end $$;

revoke execute on function public.get_daily_state() from public, anon;
grant execute on function public.get_daily_state() to authenticated;

-- ===== 20261221000001_skip_practice =====
-- Words the learner chose not to practise: they stay in the vocabulary, but their cards are
-- left out of reviews (and of the dashboard's counts) until practice is turned on again.

alter table public.vocabulary add column if not exists skip_practice boolean not null default false;

create or replace function public.get_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_tz text;
  v_settings public.user_settings;
  v_today public.daily_activity;
  v_xp integer;
  v_level integer;
  v_streak record;
  v_new_today integer;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_date := public.user_local_date(v_uid);
  v_tz := public.user_timezone(v_uid);
  select * into v_settings from public.user_settings s where s.user_id = v_uid;
  select * into v_today from public.daily_activity a where a.user_id = v_uid and a.activity_date = v_date;
  select p.total_xp into v_xp from public.profiles p where p.id = v_uid;
  v_xp := coalesce(v_xp, 0);
  v_level := public.level_for_xp(v_xp);
  select * into v_streak from public.get_streaks(v_uid);
  select count(*) into v_new_today from public.vocabulary_reviews r
    where r.user_id = v_uid and r.local_date = v_date and r.state_before = 0;

  v_result := jsonb_build_object(
    'date', v_date,
    'timezone', v_tz,
    'total_xp', v_xp,
    'level', v_level,
    'level_floor_xp', 50 * v_level * (v_level - 1),
    'next_level_xp', 50 * (v_level + 1) * v_level,
    'today_xp', coalesce(v_today.xp_earned, 0),
    'today', jsonb_build_object(
      'reading_seconds', coalesce(v_today.reading_seconds, 0),
      'words_read', coalesce(v_today.words_read, 0),
      'new_words', coalesce(v_today.new_words, 0),
      'reviews', coalesce(v_today.reviews, 0),
      'translations', coalesce(v_today.translations, 0),
      'comprehension', coalesce(v_today.comprehension, 0),
      'exercises', coalesce(v_today.exercises, 0)),
    'current_streak', coalesce(v_streak.current_streak, 0),
    'longest_streak', coalesce(v_streak.longest_streak, 0),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'goal_type', g.goal_type, 'target', g.target, 'xp_reward', g.xp_reward,
        'value', case g.goal_type
          when 'reading_minutes' then coalesce(v_today.reading_seconds, 0) / 60
          when 'reading_words' then coalesce(v_today.words_read, 0)
          when 'new_words' then coalesce(v_today.new_words, 0)
          when 'reviews' then coalesce(v_today.reviews, 0)
          when 'translations' then coalesce(v_today.translations, 0)
          when 'comprehension' then coalesce(v_today.comprehension, 0)
          when 'exercises' then coalesce(v_today.exercises, 0) end) order by g.sort_order)
      from public.daily_goals g where g.user_id = v_uid and g.is_active), '[]'::jsonb),
    'due_reviews', (select count(*) from public.vocabulary_cards c
      where c.user_id = v_uid and c.state <> 0 and c.due <= now() and not exists (select 1 from public.vocabulary v where v.id = c.vocabulary_id and v.skip_practice)),
    'new_cards_available', least(
      greatest(coalesce(v_settings.new_cards_per_day, 15) - v_new_today, 0),
      (select count(*) from public.vocabulary_cards c where c.user_id = v_uid and c.state = 0 and not exists (select 1 from public.vocabulary v where v.id = c.vocabulary_id and v.skip_practice))),
    'total_words', (select count(*) from public.vocabulary v where v.user_id = v_uid),
    'mastered_words', (select count(*) from public.vocabulary v where v.user_id = v_uid and v.status = 'mastered'),
    'week', (
      select jsonb_agg(jsonb_build_object(
        'date', d::date,
        'xp', coalesce(a.xp_earned, 0),
        'reading_seconds', coalesce(a.reading_seconds, 0),
        'new_words', coalesce(a.new_words, 0)) order by d)
      from generate_series((v_date - 6)::timestamp, v_date::timestamp, interval '1 day') d
      left join public.daily_activity a on a.user_id = v_uid and a.activity_date = d::date),
    'weekly_goals', jsonb_build_object(
      'xp', coalesce(v_settings.weekly_xp_goal, 500),
      'reading_minutes', coalesce(v_settings.weekly_reading_minutes_goal, 70),
      'new_words', coalesce(v_settings.weekly_new_words_goal, 25)),
    'week_start', date_trunc('week', v_date)::date,
    'week_totals', (
      select jsonb_build_object(
        'xp', coalesce(sum(a.xp_earned), 0),
        'reading_minutes', coalesce(sum(a.reading_seconds), 0) / 60,
        'new_words', coalesce(sum(a.new_words), 0))
      from public.daily_activity a
      where a.user_id = v_uid and a.activity_date between date_trunc('week', v_date)::date and v_date),
    'current_book', (
      select jsonb_build_object(
        'id', b.id, 'title', b.title, 'author', b.author, 'format', b.format, 'cover_path', b.cover_path,
        'progress', coalesce(rp.progress, 0), 'location', rp.location, 'page_count', b.page_count,
        'section_count', b.section_count)
      from public.books b
      left join public.reading_positions rp on rp.book_id = b.id
      where b.user_id = v_uid
      order by greatest(b.last_opened_at, rp.updated_at) desc nulls last, b.created_at desc
      limit 1),
    'recent_achievements', coalesce((
      select jsonb_agg(x) from (
        select a.code, a.title, a.title_he, a.icon, u.unlocked_at
        from public.user_achievements u join public.achievements a on a.code = u.achievement_code
        where u.user_id = v_uid order by u.unlocked_at desc limit 3) x), '[]'::jsonb),
    'estimated_level', (select p.estimated_level from public.profiles p where p.id = v_uid)
  );
  return v_result;
end $$;
revoke execute on function public.get_dashboard() from public, anon;
grant execute on function public.get_dashboard() to authenticated;

-- ===== 20261231000001_conversation_sessions =====
-- Conversation mode: one row per finished voice session (Gemini Live) or typed-fallback
-- session, with the full transcript and the end-of-session corrections summary, so daily
-- speaking practice is trackable. Written by the server at the end of a session; the
-- owner can read the history back.

create table if not exists public.conversation_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_date date not null default current_date,
  scenario text not null check (scenario in ('free', 'job_interview', 'travel', 'small_talk', 'debate')),
  mode text not null default 'voice' check (mode in ('voice', 'typed')),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 7200),
  -- [{ "role": "user" | "model", "text": "..." }]
  transcript jsonb not null default '[]'::jsonb check (jsonb_typeof(transcript) = 'array'),
  -- End-of-session summary: { "summary_he": "...", "mistakes": [...], "vocabulary": [...] }
  corrections jsonb check (corrections is null or jsonb_typeof(corrections) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists conversation_sessions_user_idx on public.conversation_sessions (user_id, created_at desc);

alter table public.conversation_sessions enable row level security;

drop policy if exists conversation_sessions_select on public.conversation_sessions;
create policy conversation_sessions_select on public.conversation_sessions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists conversation_sessions_insert on public.conversation_sessions;
create policy conversation_sessions_insert on public.conversation_sessions
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists conversation_sessions_update on public.conversation_sessions;
create policy conversation_sessions_update on public.conversation_sessions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists conversation_sessions_delete on public.conversation_sessions;
create policy conversation_sessions_delete on public.conversation_sessions
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.conversation_sessions from anon, public;
grant select, insert, update, delete on public.conversation_sessions to authenticated;
