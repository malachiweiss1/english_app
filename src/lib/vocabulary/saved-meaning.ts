"use client";

import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { parseWordFamily, type TranslationResult } from "@/lib/ai/schemas";

/** A saved word as a translation: read straight from the database (no server function, no AI). */
export async function loadSavedMeaning(vocabularyId: string): Promise<{ result: TranslationResult; sentence?: string } | null> {
  const { data: v } = await getSupabaseBrowserClient()
    .from("vocabulary")
    .select("lemma, part_of_speech, translation_he, definition_en, ipa, forms, examples, notes, is_phrase, word_family, source_sentence")
    .eq("id", vocabularyId)
    .maybeSingle();
  if (!v) return null;
  return { result: savedToResult(v), sentence: v.source_sentence ?? undefined };
}

export interface SavedRow {
  lemma: string;
  translation_he: string;
  part_of_speech?: string | null;
  definition_en?: string | null;
  ipa?: string | null;
  forms?: string[] | null;
  examples?: unknown;
  notes?: string | null;
  is_phrase?: boolean | null;
  word_family?: unknown;
}

export function savedToResult(v: SavedRow): TranslationResult {
  const example = Array.isArray(v.examples) ? (v.examples[0] as { en?: string; he?: string } | undefined) : undefined;
  return {
    phrase_type: v.is_phrase ? "phrase" : "word",
    translation_he: v.translation_he,
    alternatives_he: [],
    lemma: v.lemma,
    part_of_speech: v.part_of_speech ?? "",
    definition_en: v.definition_en ?? "",
    example_en: example?.en ?? "",
    example_he: example?.he ?? "",
    ipa: v.ipa ?? "",
    forms: v.forms ?? [],
    note: v.notes ?? "",
    word_family: parseWordFamily(v.word_family).map((f) => ({ ...f, example_en: f.example_en ?? "", example_he: f.example_he ?? "" })),
    key_words: [],
  };
}
