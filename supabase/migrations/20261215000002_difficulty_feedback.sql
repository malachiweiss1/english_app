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
