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
