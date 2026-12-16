"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import type { KeyWord, TranslationResult } from "@/lib/ai/schemas";
import { apiFetch, queryKeys, useVocabularyIndex } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { rememberTranslation } from "@/lib/reader/translation-memory";
import { removeWord, saveWord } from "@/lib/vocabulary/save";
import { Button } from "@/components/ui/button";

interface TranslateResponse {
  result: TranslationResult;
  source: "cache" | "ai" | "fallback" | "reuse" | "saved";
}

const lower = (s: string) => s.trim().toLowerCase();

/**
 * The entry saved for a hard word: its meaning in this sentence (from the sentence
 * translation), with forms and examples from the word's own translation when it is the same word.
 */
export function keyWordEntry(k: KeyWord, details?: TranslationResult): TranslationResult {
  const same = details && lower(details.lemma) === lower(k.lemma);
  return {
    phrase_type: /\s/.test(k.word.trim()) ? "phrase" : "word",
    translation_he: k.translation_he,
    alternatives_he: [],
    lemma: k.lemma,
    part_of_speech: k.part_of_speech,
    definition_en: k.definition_en,
    example_en: same ? details.example_en : "",
    example_he: same ? details.example_he : "",
    ipa: "",
    forms: same ? details.forms : [],
    note: "",
    word_family: same ? details.word_family : [],
    key_words: [],
  };
}

export function KeyWords({
  words,
  sentence,
  bookId,
  chapterLabel,
  location,
}: {
  words: KeyWord[];
  sentence: string;
  bookId?: string;
  chapterLabel?: string;
  location?: Record<string, unknown>;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: index } = useVocabularyIndex();
  const [busy, setBusy] = useState<Set<string>>(new Set());

  /** The saved entry for this word with the same meaning, if any. */
  const savedId = (k: KeyWord): string | undefined => {
    const forms = new Set([lower(k.word), lower(k.lemma)]);
    const he = k.translation_he.replace(/[֑-ׇ]/g, "").trim();
    const matches = (index ?? []).filter((v) => forms.has(lower(v.lemma)) || forms.has(lower(v.word)) || (v.forms ?? []).some((f) => forms.has(lower(f))));
    return (matches.find((v) => v.translation_he.replace(/[֑-ׇ]/g, "").trim() === he) ?? matches[0])?.id;
  };

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabularyIndex });
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  };

  const addOne = async (k: KeyWord) => {
    // The word's own entry (forms, examples) — reused without AI when it was translated before.
    let details: TranslationResult | undefined;
    try {
      const res = await apiFetch<TranslateResponse>("/api/translate", { selection: k.word, sentence });
      rememberTranslation(k.word, sentence, res);
      details = res.result;
    } catch {
      // AI unavailable: the meaning from the sentence translation is enough to save the word.
    }
    await saveWord({ surface: k.word, translation: keyWordEntry(k, details), sentence, bookId, chapterLabel, location });
  };

  const run = async (keys: string[], task: () => Promise<void>) => {
    setBusy((b) => new Set([...b, ...keys]));
    try {
      await task();
    } finally {
      setBusy((b) => new Set([...b].filter((k) => !keys.includes(k))));
      refresh();
    }
  };

  const add = useMutation({
    mutationFn: (list: KeyWord[]) =>
      run(list.map((k) => k.word), async () => {
        for (const k of list) await addOne(k);
      }),
    onSuccess: (_, list) => toast.success(list.length > 1 ? t("translate.wordsAdded") : t("translate.added")),
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: ({ k, id }: { k: KeyWord; id: string }) => run([k.word], () => removeWord(id)),
    onSuccess: () => toast(t("translate.removed")),
    onError: (e: Error) => toast.error(e.message),
  });

  if (!words.length) return null;
  const unsaved = words.filter((k) => !savedId(k));

  return (
    <div className="rounded-lg border p-3" data-testid="key-words">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t("translate.keyWords")}</p>
        {unsaved.length > 1 && (
          <Button variant="link" size="sm" className="h-auto px-0 text-xs" disabled={add.isPending} onClick={() => add.mutate(unsaved)} data-testid="add-all-key-words">
            <PlusCircle /> {t("translate.addAll")}
          </Button>
        )}
      </div>
      <ul className="divide-y">
        {words.map((k) => {
          const id = savedId(k);
          const pending = busy.has(k.word);
          return (
            <li key={k.word} className="flex items-center gap-2 py-1.5" data-testid="key-word">
              <div className="min-w-0 flex-1">
                <p dir="ltr" lang="en" className="text-start font-serif font-semibold">
                  {k.word}
                  {lower(k.lemma) !== lower(k.word) && <span className="ms-1.5 text-xs font-normal text-muted-foreground">({k.lemma})</span>}
                </p>
                <p dir="rtl" lang="he" className="font-hebrew text-sm text-primary">{k.translation_he}</p>
              </div>
              {id ? (
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label={t("translate.removeWord", { word: k.word })}
                  aria-pressed
                  disabled={pending}
                  onClick={() => remove.mutate({ k, id })}
                >
                  <Check className="text-success" />
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("translate.addWord", { word: k.word })}
                  disabled={pending}
                  onClick={() => add.mutate([k])}
                >
                  <Plus className={pending ? "animate-pulse" : undefined} />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {unsaved.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{t("translate.keyWordsHint")}</p>}
    </div>
  );
}
