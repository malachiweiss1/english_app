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
