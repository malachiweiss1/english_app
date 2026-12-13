"use client";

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
  const translation = t.translation_he.trim().slice(0, 500);
  const examples = t.example_en ? [{ en: t.example_en, he: t.example_he, source: "ai" }] : [];
  if (input.sentence) examples.push({ en: input.sentence, he: "", source: "book" });

  let vocabularyId: string;
  let created = true;
  const { data, error } = await supabase
    .from("vocabulary")
    .insert({
      user_id: userId,
      word: input.surface.trim().slice(0, 200),
      lemma,
      part_of_speech: t.part_of_speech?.slice(0, 40) || null,
      translation_he: translation,
      definition_en: t.definition_en?.slice(0, 1000) || null,
      ipa: t.ipa?.slice(0, 100) || null,
      forms: [...new Set([input.surface.toLowerCase(), ...t.forms.map((f) => f.toLowerCase())])].slice(0, 12),
      examples,
      notes: t.note?.slice(0, 2000) || null,
      is_phrase: t.phrase_type !== "word",
      source_book_id: input.bookId ?? null,
      source_sentence: input.sentence.slice(0, 2000) || null,
      source_chapter: input.chapterLabel?.slice(0, 300) || null,
    })
    .select("id")
    .single();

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
    vocabularyId = data.id;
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
