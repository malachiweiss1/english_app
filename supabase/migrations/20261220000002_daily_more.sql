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
