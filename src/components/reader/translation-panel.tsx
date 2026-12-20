"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookmarkCheck, Check, ChevronsDown, ChevronsUp, Eraser, Plus, RefreshCw, Trash2, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import type { TranslationResult } from "@/lib/ai/schemas";
import { recallTranslation, rememberTranslation } from "@/lib/reader/translation-memory";
import { apiFetch, ApiError, queryKeys, useVocabularyIndex } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { canSpeak, speak } from "@/lib/reader/speech";
import { addSavedForms, removeWord, saveWord, updateSavedMeaning } from "@/lib/vocabulary/save";
import { countWords } from "@/lib/text/tokenize";
import { textDir } from "@/lib/text/direction";
import { quoted } from "@/lib/text/quote";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { WordFamily } from "@/components/vocabulary/word-family";
import { loadSavedMeaning } from "@/lib/vocabulary/saved-meaning";
import { KeyWords } from "./key-words";

export interface TranslationRequest {
  /** The exact text the reader selected. */
  surface: string;
  sentence: string;
  before?: string;
  chapterLabel?: string;
  location?: Record<string, unknown>;
}

interface TranslateResponse {
  result: TranslationResult;
  /** saved: the user's own saved word, read from the vocabulary (no AI). */
  source: "cache" | "ai" | "fallback" | "reuse" | "saved";
  fallbackContext?: string;
  /** Shown from this device's memory, with no request at all. */
  fromDevice?: boolean;
}

export function aiErrorMessage(t: (k: string) => string, error: unknown): string {
  if (error instanceof ApiError) {
    if (["not_configured", "daily_limit", "quota_exceeded", "rate_limited"].includes(error.code)) return t(`aiErrors.${error.code}`);
    if (error.code === "network") return t("common.offline");
    return error.message || t("aiErrors.generic");
  }
  return t("aiErrors.generic");
}

export function TranslationPanel({
  request,
  bookId,
  savedVocabularyId,
  savedSense,
  highlighted = false,
  onTranslated,
  onRemoveHighlight,
  preset,
  autoSave = false,
  noAutoSave = false,
  defaultExpanded = false,
  onSaved,
  onExpression,
  onClose,
}: {
  request: TranslationRequest;
  bookId?: string;
  /** Vocabulary entry the tapped word matched (any sense). */
  savedVocabularyId?: string;
  /** Hebrew meaning of that saved entry, to detect a different sense in this context. */
  savedSense?: string;
  /** The selection is a highlighted translated passage. */
  highlighted?: boolean;
  /** Called once a translation is shown (used to keep phrases highlighted). */
  onTranslated?: () => void;
  onRemoveHighlight?: () => void;
  /** A translation prepared in advance (daily reading): shown at once, with no request. */
  preset?: TranslationResult;
  /** Expressions are saved automatically too, like single words (daily reading). */
  autoSave?: boolean;
  /** Never saved automatically (words looked up while practising). */
  noAutoSave?: boolean;
  /** Opens with the word's forms shown (the expanded panel). */
  defaultExpanded?: boolean;
  /** Called when the word is saved to the vocabulary. */
  onSaved?: (vocabularyId: string, result: TranslationResult) => void;
  /**
   * A tapped word turned out to be part of an expression ("dry" of "dry goods"): the reader can
   * widen the selection to the whole expression (returns true), which is then saved instead.
   */
  onExpression?: (result: TranslationResult) => boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [savedId, setSavedId] = useState<string | undefined>(savedVocabularyId);

  // Reset the saved state whenever a new selection is shown (render-phase update).
  const resetKey = `${savedVocabularyId ?? ""}\u0000${request.surface}\u0000${request.sentence}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setSavedId(savedVocabularyId);
  }

  const { data: vocabIndex } = useVocabularyIndex();
  const savedEntry = savedVocabularyId ? vocabIndex?.find((v) => v.id === savedVocabularyId) : undefined;

  const query = useQuery<TranslateResponse>({
    queryKey: ["translate", request.surface, request.sentence],
    queryFn: async () => {
      // A saved (highlighted) word: its saved meaning, straight from the vocabulary — no AI.
      const saved = savedVocabularyId ? await loadSavedMeaning(savedVocabularyId).catch(() => null) : null;
      const res: TranslateResponse = saved
        ? { result: saved.result, source: "saved", fallbackContext: saved.sentence }
        : await apiFetch<TranslateResponse>("/api/translate", { selection: request.surface, sentence: request.sentence, before: request.before });
      rememberTranslation(request.surface, request.sentence, res);
      return res;
    },
    // Remembered on this device: shown instantly, with no request and no AI call.
    initialData: () => {
      if (preset) return { result: preset, source: "cache" as const, fromDevice: true };
      const remembered = recallTranslation<TranslateResponse["result"]>(request.surface, request.sentence);
      // For a saved word, its saved meaning beats a meaning remembered from another sentence.
      if (!remembered || (savedVocabularyId && remembered.source === "reuse")) return undefined;
      return { ...remembered, fromDevice: true };
    },
    // A saved word shows its meaning at once while the details load.
    placeholderData: () =>
      savedEntry
        ? {
            source: "saved" as const,
            result: {
              phrase_type: "word" as const, translation_he: savedEntry.translation_he, alternatives_he: [], lemma: savedEntry.lemma, part_of_speech: "",
              definition_en: "", example_en: "", example_he: "", ipa: "", forms: [], note: "", word_family: [], key_words: [],
            },
          }
        : undefined,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    // Only a dropped connection is repeated; a slow or failed AI answer is not (it would double the wait).
    retry: (count, error) => error instanceof ApiError && error.code === "network" && count < 1,
  });

  // A long wait says so, rather than looking stuck.
  const [slow, setSlow] = useState(false);
  const loading = query.isLoading;
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 6000);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading, resetKey]);

  const invalidateVocabulary = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabularyIndex });
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  };

  // Variables: { auto } — whether the save was automatic (read in onSuccess).
  const save = useMutation<Awaited<ReturnType<typeof saveWord>>, Error, { auto: boolean }>({
    mutationFn: () =>
      saveWord({
        surface: request.surface,
        translation: query.data!.result,
        sentence: request.sentence,
        bookId,
        chapterLabel: request.chapterLabel,
        location: request.location,
      }),
    onSuccess: ({ vocabularyId }, { auto }) => {
      setSavedId(vocabularyId);
      if (query.data) onSaved?.(vocabularyId, query.data.result);
      // Automatic saves are shown by the panel's own "Saved" state; no toast for every tap.
      if (!auto) toast.success(t("translate.added"));
      invalidateVocabulary();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // "Translate again": a fresh answer from the stronger model, replacing the cached one.
  const retranslate = useMutation({
    mutationFn: () =>
      apiFetch<TranslateResponse>("/api/translate", { selection: request.surface, sentence: request.sentence, before: request.before, retry: true }),
    onSuccess: async (res) => {
      rememberTranslation(request.surface, request.sentence, res);
      queryClient.setQueryData(["translate", request.surface, request.sentence], res);
      // A word saved automatically from the rejected translation takes the new meaning.
      if (savedId && autoSaved.current === resetKey) {
        await updateSavedMeaning(savedId, res.result).catch(() => undefined);
        invalidateVocabulary();
      }
    },
    onError: (e: Error) => toast.error(aiErrorMessage(t, e)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => removeWord(id),
    onSuccess: () => {
      setSavedId(undefined);
      toast(t("translate.removed"));
      invalidateVocabulary();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const r = query.data?.result;
  const translatedRef = useRef(onTranslated);
  useEffect(() => {
    translatedRef.current = onTranslated;
  });
  const hasResult = !!r;
  useEffect(() => {
    if (hasResult) translatedRef.current?.();
  }, [hasResult, resetKey]);
  const isSentence = r?.phrase_type === "sentence";
  const norm = (x: string) => x.replace(/[\u0591-\u05C7]/g, "").trim();
  // A saved word in a new sense (e.g. "bank" of a river vs. a bank account) can be saved again.
  const differentSense = Boolean(savedId && savedId === savedVocabularyId && savedSense && r && norm(savedSense) !== norm(r.translation_he));
  const showSaved = Boolean(savedId) && !differentSense;

  // A single tapped word is saved automatically (once per selection); it can be removed again.
  const singleWord = countWords(request.surface) === 1;
  const autoSaved = useRef<string | null>(null);
  const mutateSave = save.mutate;
  useEffect(() => {
    if (!r || isSentence || noAutoSave || !(singleWord || autoSave) || savedVocabularyId || autoSaved.current === resetKey) return;
    autoSaved.current = resetKey;
    if (singleWord && countWords(r.lemma) > 1 && onExpression?.(r)) return;
    mutateSave({ auto: true });
  }, [r, isSentence, noAutoSave, singleWord, autoSave, savedVocabularyId, resetKey, mutateSave, onExpression]);

  // "Expand": a taller panel with every form of the word. A short meaning (daily reading, a
  // meaning reused from another sentence) has no forms: the full entry is fetched once.
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [prevExpandKey, setPrevExpandKey] = useState(resetKey);
  if (prevExpandKey !== resetKey) {
    setPrevExpandKey(resetKey);
    setExpanded(defaultExpanded);
  }
  const needsFull = expanded && !!r && !isSentence && !(r.word_family?.length > 0);
  const full = useQuery({
    queryKey: ["translate-full", request.surface, request.sentence],
    enabled: needsFull,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const res = await apiFetch<TranslateResponse>("/api/translate", { selection: request.surface, sentence: request.sentence, before: request.before, full: true });
      // The saved word keeps these forms (its flashcards show them).
      if (savedId) await addSavedForms(savedId, res.result).then(invalidateVocabulary).catch(() => undefined);
      return res.result;
    },
  });
  const family = r?.word_family?.length ? r.word_family : (full.data?.word_family ?? []);

  return (
    <section
      role="dialog"
      aria-label={request.surface}
      data-testid="translation-panel"
      className={cn("fixed inset-x-0 bottom-0 z-50 mx-auto w-full", expanded ? "max-h-[92dvh]" : "max-h-[62dvh]", " max-w-xl overflow-y-auto rounded-t-2xl border bg-popover pb-[calc(1rem+env(safe-area-inset-bottom))] text-popover-foreground shadow-[0_-8px_30px_rgb(0_0_0/0.18)] animate-in slide-in-from-bottom-6 duration-200 sm:bottom-4 sm:rounded-2xl sm:pb-4")}
    >
      <div className="sticky top-0 z-10 flex items-start gap-2 border-b bg-popover/95 px-4 pb-3 pt-3 backdrop-blur">
        <div className="min-w-0 flex-1" dir="ltr">
          <p className={cn("font-serif font-bold", request.surface.length > 40 ? "text-base" : "text-xl")} lang="en">{request.surface}</p>
          {r && !isSentence && (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              {r.lemma.toLowerCase() !== request.surface.toLowerCase() && <span><span className="sr-only">{t("translate.lemma")}: </span>{r.lemma}</span>}
              {r.part_of_speech && <Badge variant="secondary">{r.part_of_speech}</Badge>}
            </p>
          )}
        </div>
        {canSpeak() && (
          <Button variant="ghost" size="icon-sm" aria-label={t("translate.pronounce")} onClick={() => speak(isSentence || !r ? request.surface : r.lemma)}>
            <Volume2 />
          </Button>
        )}
        {r && !isSentence && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={expanded ? t("translate.collapse") : t("translate.expand")}
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
            data-testid="expand-translation"
          >
            {expanded ? <ChevronsDown /> : <ChevronsUp />}
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={onClose}>
          <X />
        </Button>
      </div>

      <div className="space-y-3 px-4 pt-3">
        {query.isLoading && (
          <div className="space-y-2" aria-busy="true" aria-label={t("translate.translating")}>
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            {slow && <p className="pt-1 text-xs text-muted-foreground" data-testid="translate-slow">{t("translate.slow")}</p>}
          </div>
        )}

        {query.error && (
          <div role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {aiErrorMessage(t, query.error)}
            <Button variant="link" size="sm" className="h-auto px-1" onClick={() => query.refetch()}>{t("common.retry")}</Button>
          </div>
        )}

        {r && (
          <>
            {query.data?.source === "fallback" && (
              <p className="rounded-md bg-warning/15 px-2 py-1.5 text-xs">{t("translate.fallback")}</p>
            )}
            {(query.data?.fromDevice || query.data?.source === "cache" || query.data?.source === "saved") && query.data?.source !== "reuse" && (
              <p className="text-xs text-muted-foreground" data-testid="no-ai-note">{t(query.data.source === "saved" ? "translate.fromVocabulary" : "translate.fromMemory")}</p>
            )}
            {query.data?.source === "reuse" && (
              <div className="rounded-md bg-accent/60 px-2 py-1.5 text-xs" data-testid="reused-translation">
                <p>{t("translate.reused")}</p>
                {query.data.fallbackContext && query.data.fallbackContext !== request.sentence && (
                  <p dir="ltr" lang="en" className="mt-0.5 line-clamp-2 italic text-muted-foreground">{quoted(query.data.fallbackContext)}</p>
                )}
              </div>
            )}
            <p dir="rtl" lang="he" className="font-hebrew text-2xl font-semibold leading-snug text-primary" data-testid="translation-he">
              {r.translation_he}
            </p>
            {r.alternatives_he.length > 0 && (
              <p dir="rtl" lang="he" className="text-sm text-muted-foreground">
                {t("translate.alternatives")} {r.alternatives_he.join(", ")}
              </p>
            )}
            {!isSentence && r.definition_en && (
              <p dir="ltr" lang="en" className="text-sm"><span className="font-medium text-muted-foreground">{t("translate.definition")}: </span>{r.definition_en}</p>
            )}
            {r.example_en && !isSentence && (
              <div dir="ltr" className="rounded-lg bg-muted/60 p-3 text-sm">
                <p lang="en" className="italic">{quoted(r.example_en)}</p>
                {r.example_he && <p dir="rtl" lang="he" className="mt-1 text-muted-foreground">{r.example_he}</p>}
              </div>
            )}
            {!isSentence && (family.length > 0 || expanded) && (
              <div data-testid="word-forms">
                <p className="mb-1 text-sm font-semibold">{t("translate.wordFamily")}</p>
                {family.length > 0 ? (
                  <WordFamily items={family} />
                ) : full.isFetching ? (
                  <div className="space-y-2" aria-busy="true"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-4 w-2/3" /></div>
                ) : full.error ? (
                  <p className="text-sm text-destructive">{aiErrorMessage(t, full.error)}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("translate.noForms")}</p>
                )}
              </div>
            )}
            {!expanded && !isSentence && family.length === 0 && (
              <Button variant="outline" size="sm" className="w-full" onClick={() => setExpanded(true)} data-testid="show-forms">
                <ChevronsUp /> {t("translate.expand")}
              </Button>
            )}
            {(r.key_words?.length ?? 0) > 0 && (
              <KeyWords
                words={r.key_words}
                sentence={request.sentence}
                bookId={bookId}
                chapterLabel={request.chapterLabel}
                location={request.location}
              />
            )}
            {query.data?.source !== "fallback" && (
              <Button
                variant="link"
                size="sm"
                className="h-auto px-0 text-xs text-muted-foreground"
                onClick={() => retranslate.mutate()}
                disabled={retranslate.isPending}
                data-testid="retranslate"
              >
                <RefreshCw className={cn(retranslate.isPending && "animate-spin")} /> {query.data?.source === "reuse" || query.data?.source === "saved" ? t("translate.inContext") : t("translate.again")}
              </Button>
            )}
            {r.note && <p dir={textDir(r.note)} className="text-xs text-muted-foreground"><span className="font-medium">{t("translate.note")}: </span>{r.note}</p>}

            {highlighted && onRemoveHighlight && (
              <Button variant="link" size="sm" className="h-auto px-0 text-xs text-muted-foreground" onClick={onRemoveHighlight} data-testid="remove-highlight">
                <Eraser /> {t("translate.removeHighlight")}
              </Button>
            )}

            {!isSentence && (
              <div className="pt-1">
                {showSaved ? (
                  <div className="flex gap-2">
                    <Button variant="secondary" className="flex-1" disabled>
                      <BookmarkCheck /> {t("translate.saved")}
                    </Button>
                    <Button
                      variant="outline"
                      className="text-destructive"
                      onClick={() => savedId && remove.mutate(savedId)}
                      disabled={remove.isPending}
                      data-testid="remove-from-vocabulary"
                    >
                      <Trash2 /> {t("translate.remove")}
                    </Button>
                  </div>
                ) : save.isPending ? (
                  <Button variant="secondary" className="w-full" disabled>{t("common.saving")}</Button>
                ) : (
                  <Button className="w-full" size="lg" onClick={() => save.mutate({ auto: false })} data-testid="add-to-vocabulary">
                    {save.isSuccess ? <Check /> : <Plus />} {t("translate.add")}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
