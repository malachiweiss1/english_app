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
