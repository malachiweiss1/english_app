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
