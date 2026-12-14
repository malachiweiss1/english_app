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
