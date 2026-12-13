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
