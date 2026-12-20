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
