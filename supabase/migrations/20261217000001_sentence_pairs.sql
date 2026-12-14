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
