"use client";

import { expressionSurface } from "@/lib/text/lemma";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { requireUserId } from "@/lib/data/hooks";
import type { TranslationResult } from "@/lib/ai/schemas";

export interface SaveWordInput {
  surface: string;
  translation: TranslationResult;
  sentence: string;
  bookId?: string | null;
  chapterLabel?: string | null;
  location?: Record<string, unknown> | null;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Saves a word/phrase with its context. If the same sense (lemma + Hebrew meaning) is
 * already saved, only a new occurrence (book + sentence) is recorded.
 */
export async function saveWord(input: SaveWordInput): Promise<{ vocabularyId: string; created: boolean }> {
  const supabase = getSupabaseBrowserClient();
  const userId = await requireUserId();
  const t = input.translation;
  const lemma = t.lemma.trim().slice(0, 200);
  // "dry" tapped in "dry goods": the expression is what is saved, not the single word.
  const surface = expressionSurface(input.surface, input.sentence, lemma);
  const translation = t.translation_he.trim().slice(0, 500);
  // The book sentence is stored once, as an occurrence ("Source"), not repeated as an example.
  const examples = t.example_en ? [{ en: t.example_en, he: t.example_he, source: "ai" }] : [];
  const family = (t.word_family ?? []).slice(0, 12);
  const inflections = family.filter((f) => f.kind === "inflection").map((f) => f.form.toLowerCase());

  let vocabularyId: string;
  let created = true;
  const row = {
    user_id: userId,
    word: surface.slice(0, 200),
    lemma,
    part_of_speech: t.part_of_speech?.slice(0, 40) || null,
    translation_he: translation,
    definition_en: t.definition_en?.slice(0, 1000) || null,
    ipa: t.ipa?.slice(0, 100) || null,
    forms: [...new Set([surface.toLowerCase(), ...t.forms.map((f) => f.toLowerCase()), ...inflections])].slice(0, 20),
    examples,
    notes: t.note?.slice(0, 2000) || null,
    is_phrase: t.phrase_type !== "word",
    source_book_id: input.bookId ?? null,
    source_sentence: input.sentence.slice(0, 2000) || null,
    source_chapter: input.chapterLabel?.slice(0, 300) || null,
    word_family: family as unknown as never,
  };
  let { data, error } = await supabase.from("vocabulary").insert(row).select("id").single();
  if (error?.code === "PGRST204" && /word_family/.test(error.message)) {
    // Database not migrated yet: save without the word family rather than failing.
    const { word_family: _omit, ...withoutFamily } = row;
    void _omit;
    ({ data, error } = await supabase.from("vocabulary").insert(withoutFamily).select("id").single());
  }

  if (error) {
    if (error.code !== "23505") throw error;
    const { data: existing, error: findError } = await supabase
      .from("vocabulary")
      .select("id")
      .ilike("lemma", escapeLike(lemma))
      .ilike("translation_he", escapeLike(translation))
      .limit(1)
      .single();
    if (findError || !existing) throw findError ?? error;
    vocabularyId = existing.id;
    created = false;
  } else {
    vocabularyId = data!.id;
  }

  if (input.sentence) {
    await supabase.from("vocabulary_occurrences").insert({
      user_id: userId,
      vocabulary_id: vocabularyId,
      book_id: input.bookId ?? null,
      surface: input.surface.slice(0, 200),
      sentence: input.sentence.slice(0, 2000),
      chapter_label: input.chapterLabel?.slice(0, 300) || null,
      location: (input.location ?? null) as never,
    });
  }
  return { vocabularyId, created };
}

/** Removes a saved word (its cards, reviews and occurrences go with it). */
export async function removeWord(vocabularyId: string): Promise<void> {
  const { error } = await getSupabaseBrowserClient().from("vocabulary").delete().eq("id", vocabularyId);
  if (error) throw error;
}

/** Replaces the meaning of a saved word (after "translate again"), keeping its cards and history. */
export async function updateSavedMeaning(vocabularyId: string, t: TranslationResult): Promise<void> {
  const { error } = await getSupabaseBrowserClient()
    .from("vocabulary")
    .update({
      translation_he: t.translation_he.trim().slice(0, 500),
      definition_en: t.definition_en?.slice(0, 1000) || null,
      examples: (t.example_en ? [{ en: t.example_en, he: t.example_he, source: "ai" }] : []) as never,
      word_family: (t.word_family ?? []).slice(0, 12) as never,
      notes: t.note?.slice(0, 2000) || null,
    })
    .eq("id", vocabularyId);
  if (error) throw error;
}

/** Adds word forms to a saved word that has none (e.g. saved from a short daily-reading meaning). */
export async function addSavedForms(vocabularyId: string, t: TranslationResult): Promise<void> {
  if (!t.word_family?.length) return;
  const inflections = t.word_family.filter((f) => f.kind === "inflection").map((f) => f.form.toLowerCase());
  const { data } = await getSupabaseBrowserClient().from("vocabulary").select("word_family, forms, examples").eq("id", vocabularyId).maybeSingle();
  if (!data || (Array.isArray(data.word_family) && data.word_family.length)) return;
  const examples = Array.isArray(data.examples) && data.examples.length ? data.examples : t.example_en ? [{ en: t.example_en, he: t.example_he, source: "ai" }] : [];
  const { error } = await getSupabaseBrowserClient()
    .from("vocabulary")
    .update({
      word_family: t.word_family.slice(0, 12) as never,
      forms: [...new Set([...(data.forms ?? []), ...t.forms.map((f) => f.toLowerCase()), ...inflections])].slice(0, 20),
      examples: examples as never,
    })
    .eq("id", vocabularyId);
  if (error) throw error;
}
