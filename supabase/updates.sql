-- English Journey: all database updates since the first setup, in one file.
-- Paste the whole file into the Supabase SQL Editor and press Run. Safe to run more than once.

-- ===== 20261215000001_word_family =====
-- Word family for saved words: inflections (past, plural, -ing, ...) and related words
-- from the same root, each with a Hebrew label and meaning: [{form, label_he, translation_he, kind}].
alter table public.vocabulary
  add column if not exists word_family jsonb not null default '[]'::jsonb;

do $$ begin
  alter table public.vocabulary
    add constraint vocabulary_word_family_is_array check (jsonb_typeof(word_family) = 'array');
exception when duplicate_object then null;
end $$;

-- ===== 20261215000002_difficulty_feedback =====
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

-- ===== 20261216000001_reading_words =====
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

-- ===== 20261217000001_sentence_pairs =====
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

-- ===== 20261218000001_daily_sessions =====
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
