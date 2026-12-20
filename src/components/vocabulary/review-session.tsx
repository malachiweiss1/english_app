"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCircle2, EyeOff, PartyPopper, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { scheduleReview, type CardRow, type ReviewRating } from "@/lib/srs/fsrs";
import { buildChoices, cardPair, type ChoiceWord } from "@/lib/srs/choices";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { queryKeys } from "@/lib/data/hooks";
import { dailyWordsOf } from "@/lib/daily/session";
import { usePracticeFocus } from "@/lib/daily/practice-prep";
import { useT } from "@/lib/i18n/context";
import { canSpeak, speak } from "@/lib/reader/speech";
import { parseWordFamily } from "@/lib/ai/schemas";
import { quoted } from "@/lib/text/quote";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WordFamily } from "./word-family";
import { Badge, EmptyState, ErrorState, Progress, Skeleton } from "@/components/ui/misc";

interface ReviewCard extends CardRow {
  direction: "en_he" | "he_en";
  vocabulary: {
    id: string; word: string; lemma: string; translation_he: string; definition_en: string | null;
    part_of_speech: string | null; source_sentence: string | null; examples: unknown; word_family?: unknown;
  };
}

const CARD_FIELDS = "id, direction, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, state, last_review, vocabulary!inner(id, word, lemma, translation_he, definition_en, part_of_speech, source_sentence, examples, word_family)";

/** Interleaves new cards between due cards so a session does not start with only new words. */
function interleave<T>(due: T[], fresh: T[]): T[] {
  if (!fresh.length) return due;
  const out: T[] = [];
  const step = Math.max(1, Math.floor(due.length / fresh.length));
  let f = 0;
  due.forEach((card, i) => {
    out.push(card);
    if ((i + 1) % step === 0 && f < fresh.length) out.push(fresh[f++]);
  });
  while (f < fresh.length) out.push(fresh[f++]);
  return out;
}

/** How long a right answer stays on screen before the next card. */
const AUTO_NEXT_MS = 500;

function highlight(sentence: string, word: string) {
  const index = sentence.toLowerCase().indexOf(word.toLowerCase());
  if (index < 0) return sentence;
  return (
    <>
      {sentence.slice(0, index)}
      <mark className="rounded bg-highlight px-0.5 text-inherit">{sentence.slice(index, index + word.length)}</mark>
      {sentence.slice(index + word.length)}
    </>
  );
}

export function ReviewSession() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const supabase = getSupabaseBrowserClient();

  // Synced with the daily reading: by default the cards of the words tapped there.
  const practice = usePracticeFocus();
  const focusIds = useMemo(
    () => [...new Set(dailyWordsOf(practice.focus).flatMap((w) => (w.vocabulary_id ? [w.vocabulary_id] : [])))],
    [practice.focus],
  );
  const [mode, setMode] = useState<"today" | "all" | null>(null);
  const effectiveMode = mode ?? (focusIds.length ? "today" : "all");

  const sessionQuery = useQuery({
    queryKey: ["review-session", effectiveMode, focusIds],
    staleTime: Infinity,
    gcTime: 0,
    enabled: !practice.isLoading,
    queryFn: async () => {
      if (effectiveMode === "today") {
        const [{ data, error }, { data: pool }] = await Promise.all([
          supabase.from("vocabulary_cards").select(CARD_FIELDS).in("vocabulary_id", focusIds).eq("vocabulary.skip_practice", false),
          supabase.from("vocabulary").select("id, word, lemma, translation_he, word_family").limit(500),
        ]);
        if (error) throw error;
        // English→Hebrew for every word first, then the reverse.
        const cards = (data as unknown as ReviewCard[]) ?? [];
        return { cards: [...cards.filter((c) => c.direction === "en_he"), ...cards.filter((c) => c.direction === "he_en")], pool: (pool ?? []) as ChoiceWord[] };
      }
      const [{ data: settings }, dueRes] = await Promise.all([
        supabase.from("user_settings").select("new_cards_per_day, timezone").single(),
        supabase.from("vocabulary_cards").select(CARD_FIELDS).neq("state", 0).lte("due", new Date().toISOString()).eq("vocabulary.skip_practice", false).order("due").limit(200),
      ]);
      if (dueRes.error) throw dueRes.error;
      const { data: dash } = await supabase.rpc("get_dashboard");
      const newAllowed = Number((dash as { new_cards_available?: number } | null)?.new_cards_available ?? settings?.new_cards_per_day ?? 10);
      let fresh: ReviewCard[] = [];
      if (newAllowed > 0) {
        const { data, error } = await supabase.from("vocabulary_cards").select(CARD_FIELDS).eq("state", 0).eq("vocabulary.skip_practice", false).order("created_at").limit(newAllowed * 2);
        if (error) throw error;
        // Introduce English→Hebrew first; the reverse card of a word follows later.
        const cards = (data as unknown as ReviewCard[]) ?? [];
        fresh = [...cards.filter((c) => c.direction === "en_he"), ...cards.filter((c) => c.direction === "he_en")].slice(0, newAllowed);
      }
      // Other saved words supply the wrong options of each multiple-choice question.
      const { data: pool } = await supabase.from("vocabulary").select("id, word, lemma, translation_he, word_family").limit(500);
      return { cards: interleave((dueRes.data as unknown as ReviewCard[]) ?? [], fresh), pool: (pool ?? []) as ChoiceWord[] };
    },
  });

  const [queue, setQueue] = useState<ReviewCard[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [done, setDone] = useState(0);
  const [xp, setXp] = useState(0);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(0); // set when each card is shown (effect below)

  // Snapshot the session queue once it has loaded (render-phase update).
  if (sessionQuery.data && queue === null) setQueue(sessionQuery.data.cards);

  const card = queue?.[0];
  const pool = sessionQuery.data?.pool;
  const choices = useMemo(
    () => (card ? buildChoices(card.vocabulary, card.direction, pool ?? [], `${card.id}:${card.reps}`) : null),
    [card, pool],
  );
  const revealed = chosen !== null;
  const nextRef = useRef<HTMLButtonElement>(null);
  // Keep the Continue button on screen (above the mobile tab bar) once an option is picked.
  useEffect(() => {
    if (revealed) nextRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [revealed]);
  const answeredRight = chosen !== null && chosen === choices?.correct;

  // Reset the answer UI whenever a different card (or a requeued one) is shown.
  const cardKey = card ? `${card.id}:${card.reps}` : "";
  const [prevCardKey, setPrevCardKey] = useState(cardKey);
  if (prevCardKey !== cardKey) {
    setPrevCardKey(cardKey);
    setChosen(null);
  }
  useEffect(() => {
    shownAt.current = Date.now();
  }, [cardKey]);

  // A right answer moves on by itself after half a second; a wrong one waits for "Continue".
  const rateRef = useRef<(rating: ReviewRating) => Promise<void>>(async () => undefined);
  useEffect(() => {
    if (!answeredRight) return;
    const timer = window.setTimeout(() => void rateRef.current(3), AUTO_NEXT_MS);
    return () => window.clearTimeout(timer);
  }, [answeredRight, cardKey]);

  /** "No need to practise this word": its cards leave the reviews (it stays in the vocabulary). */
  async function skipWord() {
    if (!card || busy) return;
    const vocabularyId = card.vocabulary.id;
    setBusy(true);
    const { error } = await supabase.from("vocabulary").update({ skip_practice: true }).eq("id", vocabularyId);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setQueue((q) => (q ? q.filter((c) => c.vocabulary.id !== vocabularyId) : q));
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary });
    toast.success(t("review.skipped", { word: cardPair(card.vocabulary).en }), {
      action: {
        label: t("review.undo"),
        onClick: () => {
          void supabase.from("vocabulary").update({ skip_practice: false }).eq("id", vocabularyId).then(() => {
            queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
            queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary });
          });
        },
      },
    });
  }

  async function rate(rating: ReviewRating) {
    if (!card || busy) return;
    setBusy(true);
    const next = scheduleReview(card, rating, new Date());
    const { data, error } = await supabase.rpc("record_review", {
      p_card_id: card.id,
      p_rating: rating,
      p_due: next.due.toISOString(),
      p_stability: next.stability,
      p_difficulty: next.difficulty,
      p_elapsed_days: next.elapsed_days,
      p_scheduled_days: next.scheduled_days,
      p_learning_steps: next.learning_steps,
      p_reps: next.reps,
      p_lapses: next.lapses,
      p_state: next.state,
      p_duration_ms: Date.now() - shownAt.current,
    });
    setBusy(false);
    if (error) {
      if (/stale review/.test(error.message)) toast.warning(t("review.stale"));
      else {
        toast.error(error.message);
        return;
      }
      setQueue((q) => (q ? q.slice(1) : q));
      return;
    }
    setXp((x) => x + Number((data as { xp?: number } | null)?.xp ?? 0));
    setDone((d) => d + 1);
    const updated: ReviewCard = { ...card, ...next, due: next.due.toISOString(), last_review: new Date().toISOString() };
    setQueue((q) => {
      if (!q) return q;
      const rest = q.slice(1);
      // Short learning steps are repeated within the same session.
      if (next.due.getTime() - Date.now() < 15 * 60_000) {
        const position = Math.min(rest.length, 4);
        return [...rest.slice(0, position), updated, ...rest.slice(position)];
      }
      return rest;
    });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  }
  useEffect(() => {
    rateRef.current = rate;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!choices) return;
      if (!revealed && ["1", "2", "3", "4"].includes(e.key)) {
        const index = Number(e.key) - 1;
        if (index < choices.options.length) setChosen(index);
      } else if (revealed && !answeredRight && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        void rate(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const header = (
    <div className="mb-4 flex items-center gap-3">
      <Button asChild variant="ghost" size="icon" aria-label={t("common.back")}>
        <Link href="/vocabulary"><ArrowLeft className="rtl:rotate-180" /></Link>
      </Button>
      <h1 className="flex-1 text-xl font-bold">{t("review.title")}</h1>
      {queue && queue.length > 0 && <Badge variant="secondary">{t("review.remaining", { n: queue.length })}</Badge>}
    </div>
  );
  const switchMode = (next: "today" | "all") => {
    if (next === effectiveMode) return;
    setMode(next);
    setQueue(null);
    setDone(0);
  };
  const modes = focusIds.length > 0 && (
    <div className="mb-4 grid grid-cols-2 gap-2" role="group">
      {(["today", "all"] as const).map((m) => (
        <Button key={m} size="sm" variant={effectiveMode === m ? "default" : "outline"} aria-pressed={effectiveMode === m} onClick={() => switchMode(m)} data-testid={`review-mode-${m}`}>
          {t(m === "today" ? "review.todayOnly" : "review.allDue")}
        </Button>
      ))}
    </div>
  );
  const withModes = <>{header}{modes}</>;

  if (sessionQuery.isLoading || queue === null) {
    if (sessionQuery.error) return <div>{withModes}<ErrorState message={t("common.error")} onRetry={() => sessionQuery.refetch()} retryLabel={t("common.retry")} /></div>;
    return <div>{withModes}<Skeleton className="h-72" /></div>;
  }

  if (!card) {
    return (
      <div>
        {withModes}
        {done > 0 ? (
          <EmptyState
            icon={<PartyPopper className="text-xp" />}
            title={t("review.done")}
            description={`${t("review.doneHint", { n: done })}${xp ? ` +${xp} XP` : ""}`}
            action={<Button asChild><Link href="/">{t("common.continue")}</Link></Button>}
          />
        ) : (
          <EmptyState icon={<CheckCircle2 />} title={t("review.nothingDue")} description={t("review.nothingDueHint")} action={<Button asChild variant="outline"><Link href="/library">{t("nav.library")}</Link></Button>} />
        )}
      </div>
    );
  }

  const v = card.vocabulary;
  const pair = cardPair(v);
  const bookForm = pair.en.toLowerCase() !== v.word.trim().toLowerCase();
  const enFront = card.direction === "en_he";
  const total = done + queue.length;
  const examples = (Array.isArray(v.examples) ? v.examples : []) as { en?: string; he?: string }[];

  return (
    <div className="mx-auto max-w-lg">
      {withModes}
      <Progress value={(done / Math.max(1, total)) * 100} className="mb-4" />
      <Card className="flex min-h-[22rem] flex-col p-5" data-testid="flashcard">
        <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>{enFront ? t("review.enHe") : t("review.heEn")}</span>
          <span className="flex items-center gap-2">
            {card.state === 0 && <Badge variant="default">{t("vocabulary.status.new")}</Badge>}
            <button type="button" onClick={() => void skipWord()} disabled={busy} className="flex items-center gap-1 rounded-full px-2 py-1 hover:bg-accent hover:text-foreground" data-testid="skip-word">
              <EyeOff className="size-3.5" /> {t("review.skipWord")}
            </button>
          </span>
        </div>

        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          {enFront ? (
            <>
              <p className="flex items-center gap-2 font-serif text-3xl font-bold" dir="ltr" lang="en">
                {pair.en}
                {canSpeak() && (
                  <button type="button" aria-label={t("translate.pronounce")} onClick={() => speak(pair.en)} className="rounded-full p-1.5 text-muted-foreground hover:bg-accent"><Volume2 className="size-5" /></button>
                )}
              </p>
              {v.source_sentence && <p dir="ltr" lang="en" className="max-w-sm text-sm italic text-muted-foreground">{highlight(v.source_sentence, v.word)}</p>}
            </>
          ) : (
            <>
              <p dir="rtl" lang="he" className="text-3xl font-bold">{pair.he}</p>
              {v.part_of_speech && <Badge variant="secondary">{v.part_of_speech}</Badge>}
            </>
          )}

          {revealed && (
            <div className="mt-3 w-full space-y-2 border-t pt-4 animate-in fade-in-0" data-testid="flashcard-answer">
              {enFront ? (
                <p dir="rtl" lang="he" className="text-2xl font-semibold text-primary">{pair.he}</p>
              ) : (
                <p dir="ltr" lang="en" className="flex items-center justify-center gap-2 font-serif text-2xl font-semibold text-primary">
                  {pair.en}
                  {canSpeak() && <button type="button" aria-label={t("translate.pronounce")} onClick={() => speak(pair.en)} className="rounded-full p-1 text-muted-foreground hover:bg-accent"><Volume2 className="size-4" /></button>}
                </p>
              )}
              {bookForm && (
                <p className="text-sm text-muted-foreground" data-testid="book-form">
                  {t("review.inBook")}: <span dir="ltr" lang="en" className="font-semibold text-foreground">{v.word}</span> = <span dir="rtl" lang="he" className="font-semibold text-foreground">{v.translation_he}</span>
                </p>
              )}
              {v.definition_en && <p dir="ltr" className="text-sm">{v.definition_en}</p>}
              {!enFront && v.source_sentence && <p dir="ltr" lang="en" className="text-sm italic text-muted-foreground">{highlight(v.source_sentence, v.word)}</p>}
              {examples[0]?.en && examples[0].en !== v.source_sentence && <p dir="ltr" lang="en" className="text-sm text-muted-foreground">{quoted(examples[0].en)}</p>}
              <WordFamily items={parseWordFamily(v.word_family)} compact className="pt-1 text-start" />
            </div>
          )}
        </div>

        <div className="mt-4 space-y-2">
          <p className="text-center text-sm font-medium">{enFront ? t("review.chooseHe") : t("review.chooseEn")}</p>
          <div className="grid gap-2" data-testid="choices">
            {choices?.options.map((option, index) => {
              const isCorrect = index === choices.correct;
              const state = !revealed ? "idle" : isCorrect ? "right" : index === chosen ? "wrong" : "dim";
              return (
                <button
                  key={`${index}:${option}`}
                  type="button"
                  disabled={revealed}
                  onClick={() => setChosen(index)}
                  data-testid="choice"
                  data-correct={isCorrect ? "true" : undefined}
                  dir={enFront ? "rtl" : "ltr"}
                  lang={enFront ? "he" : "en"}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 rounded-xl border-2 px-4 py-2.5 text-start text-base font-medium transition-colors",
                    state === "idle" && "border-border bg-card hover:border-primary hover:bg-accent active:scale-[0.99]",
                    state === "right" && "border-success bg-success/10 text-success",
                    state === "wrong" && "border-destructive bg-destructive/10 text-destructive",
                    state === "dim" && "border-border opacity-50",
                    !enFront && "font-serif",
                  )}
                >
                  <span className="flex-1">{option}</span>
                  {state === "right" && <Check className="size-5 shrink-0" />}
                  {state === "wrong" && <X className="size-5 shrink-0" />}
                </button>
              );
            })}
          </div>
          {revealed && (
            <>
              <p className={cn("pt-1 text-center text-sm font-medium", answeredRight ? "text-success" : "text-destructive")} data-testid="choice-result">
                {answeredRight ? t("review.correct") : t("review.wrongChoice")}
              </p>
              {!answeredRight && (
                <Button size="lg" className="w-full scroll-mb-24" disabled={busy} onClick={() => void rate(1)} data-testid="next-card" ref={nextRef}>
                  {t("common.continue")}
                </Button>
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
