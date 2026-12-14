-- Word family for saved words: inflections (past, plural, -ing, ...) and related words
-- from the same root, each with a Hebrew label and meaning: [{form, label_he, translation_he, kind}].
alter table public.vocabulary
  add column if not exists word_family jsonb not null default '[]'::jsonb;

do $$ begin
  alter table public.vocabulary
    add constraint vocabulary_word_family_is_array check (jsonb_typeof(word_family) = 'array');
exception when duplicate_object then null;
end $$;
