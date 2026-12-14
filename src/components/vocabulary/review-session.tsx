"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, PartyPopper, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { intervalParts, previewIntervalMs, scheduleReview, type CardRow, type ReviewRating } from "@/lib/srs/fsrs";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { queryKeys } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { canSpeak, speak } from "@/lib/reader/speech";
import { checkTypedAnswer } from "@/lib/text/similarity";
import { parseWordFamily } from "@/lib/ai/schemas";
import { quoted } from "@/lib/text/quote";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { WordFamily } from "./word-family";
import { Badge, EmptyState, ErrorState, Progress, Skeleton } from "@/components/ui/misc";

interface ReviewCard extends CardRow {
  direction: "en_he" | "he_en";
  vocabulary: {
    id: string; word: string; lemma: string; translation_he: string; definition_en: string | null;
    part_of_speech: string | null; source_sentence: string | null; examples: unknown; ipa: string | null; word_family?: unknown;
  };
}

const CARD_FIELDS = "id, direction, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, state, last_review, vocabulary(id, word, lemma, translation_he, definition_en, part_of_speech, source_sentence, examples, ipa, word_family)";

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

  const sessionQuery = useQuery({
    queryKey: ["review-session"],
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const [{ data: settings }, dueRes] = await Promise.all([
        supabase.from("user_settings").select("new_cards_per_day, timezone").single(),
        supabase.from("vocabulary_cards").select(CARD_FIELDS).neq("state", 0).lte("due", new Date().toISOString()).order("due").limit(200),
      ]);
      if (dueRes.error) throw dueRes.error;
      const { data: dash } = await supabase.rpc("get_dashboard");
      const newAllowed = Number((dash as { new_cards_available?: number } | null)?.new_cards_available ?? settings?.new_cards_per_day ?? 10);
      let fresh: ReviewCard[] = [];
      if (newAllowed > 0) {
        const { data, error } = await supabase.from("vocabulary_cards").select(CARD_FIELDS).eq("state", 0).order("created_at").limit(newAllowed * 2);
        if (error) throw error;
        // Introduce English→Hebrew first; the reverse card of a word follows later.
        const cards = (data as unknown as ReviewCard[]) ?? [];
        fresh = [...cards.filter((c) => c.direction === "en_he"), ...cards.filter((c) => c.direction === "he_en")].slice(0, newAllowed);
      }
      return interleave((dueRes.data as unknown as ReviewCard[]) ?? [], fresh);
    },
  });

  const [queue, setQueue] = useState<ReviewCard[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [typed, setTyped] = useState("");
  const [check, setCheck] = useState<null | "correct" | "close" | "wrong">(null);
  const [done, setDone] = useState(0);
  const [xp, setXp] = useState(0);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(Date.now());

  // Snapshot the session queue once it has loaded (render-phase update).
  if (sessionQuery.data && queue === null) setQueue(sessionQuery.data);

  const card = queue?.[0];
  const intervals = useMemo(() => (card ? previewIntervalMs(card) : null), [card]);
  // When the typed answer was checked, highlight the matching rating as a hint.
  const suggested = check === "correct" ? 3 : check === "close" ? 2 : check === "wrong" ? 1 : null;
  const intervalLabel = (ms: number) => {
    const { n, unit } = intervalParts(ms);
    return t(`review.unit.${n === "1" && unit !== "y" ? `${unit}1` : unit}`, { n });
  };

  // Reset the answer UI whenever a different card (or a requeued one) is shown.
  const cardKey = card ? `${card.id}:${card.reps}` : "";
  const [prevCardKey, setPrevCardKey] = useState(cardKey);
  if (prevCardKey !== cardKey) {
    setPrevCardKey(cardKey);
    setRevealed(false);
    setTyped("");
    setCheck(null);
  }
  useEffect(() => {
    shownAt.current = Date.now();
  }, [cardKey]);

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
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") {
        if (e.key === "Enter" && !revealed) {
          e.preventDefault();
          reveal();
        }
        return;
      }
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        reveal();
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        void rate(Number(e.key) as ReviewRating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function reveal() {
    if (!card) return;
    if (typed.trim()) {
      const expected = card.direction === "en_he" ? card.vocabulary.translation_he : `${card.vocabulary.lemma}, ${card.vocabulary.word}`;
      setCheck(checkTypedAnswer(typed, expected));
    }
    setRevealed(true);
  }

  const header = (
    <div className="mb-4 flex items-center gap-3">
      <Button asChild variant="ghost" size="icon" aria-label={t("common.back")}>
        <Link href="/vocabulary"><ArrowLeft className="rtl:rotate-180" /></Link>
      </Button>
      <h1 className="flex-1 text-xl font-bold">{t("review.title")}</h1>
      {queue && queue.length > 0 && <Badge variant="secondary">{t("review.remaining", { n: queue.length })}</Badge>}
    </div>
  );

  if (sessionQuery.isLoading || queue === null) {
    if (sessionQuery.error) return <div>{header}<ErrorState message={t("common.error")} onRetry={() => sessionQuery.refetch()} retryLabel={t("common.retry")} /></div>;
    return <div>{header}<Skeleton className="h-72" /></div>;
  }

  if (!card) {
    return (
      <div>
        {header}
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
  const enFront = card.direction === "en_he";
  const total = done + queue.length;
  const examples = (Array.isArray(v.examples) ? v.examples : []) as { en?: string; he?: string }[];

  return (
    <div className="mx-auto max-w-lg">
      {header}
      <Progress value={(done / Math.max(1, total)) * 100} className="mb-4" />
      <Card className="flex min-h-[22rem] flex-col p-5" data-testid="flashcard">
        <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>{enFront ? t("review.enHe") : t("review.heEn")}</span>
          {card.state === 0 && <Badge variant="default">{t("vocabulary.status.new")}</Badge>}
        </div>

        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          {enFront ? (
            <>
              <p className="flex items-center gap-2 font-serif text-3xl font-bold" dir="ltr" lang="en">
                {v.lemma}
                {canSpeak() && (
                  <button type="button" aria-label={t("translate.pronounce")} onClick={() => speak(v.lemma)} className="rounded-full p-1.5 text-muted-foreground hover:bg-accent"><Volume2 className="size-5" /></button>
                )}
              </p>
              {v.source_sentence && <p dir="ltr" lang="en" className="max-w-sm text-sm italic text-muted-foreground">{highlight(v.source_sentence, v.word)}</p>}
            </>
          ) : (
            <>
              <p dir="rtl" lang="he" className="text-3xl font-bold">{v.translation_he}</p>
              {v.part_of_speech && <Badge variant="secondary">{v.part_of_speech}</Badge>}
            </>
          )}

          {revealed && (
            <div className="mt-3 w-full space-y-2 border-t pt-4 animate-in fade-in-0" data-testid="flashcard-answer">
              {enFront ? (
                <p dir="rtl" lang="he" className="text-2xl font-semibold text-primary">{v.translation_he}</p>
              ) : (
                <p dir="ltr" lang="en" className="flex items-center justify-center gap-2 font-serif text-2xl font-semibold text-primary">
                  {v.lemma}
                  {canSpeak() && <button type="button" aria-label={t("translate.pronounce")} onClick={() => speak(v.lemma)} className="rounded-full p-1 text-muted-foreground hover:bg-accent"><Volume2 className="size-4" /></button>}
                </p>
              )}
              {v.ipa && <p className="font-mono text-xs text-muted-foreground" dir="ltr">/{v.ipa.replace(/^\/|\/$/g, "")}/</p>}
              {v.definition_en && <p dir="ltr" className="text-sm">{v.definition_en}</p>}
              {!enFront && v.source_sentence && <p dir="ltr" lang="en" className="text-sm italic text-muted-foreground">{highlight(v.source_sentence, v.word)}</p>}
              {examples[0]?.en && examples[0].en !== v.source_sentence && <p dir="ltr" lang="en" className="text-sm text-muted-foreground">{quoted(examples[0].en)}</p>}
              <WordFamily items={parseWordFamily(v.word_family)} compact className="pt-1 text-start" />
            </div>
          )}
        </div>

        {!revealed ? (
          <div className="mt-4 space-y-2">
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={t("review.typeAnswer")}
              dir={enFront ? "rtl" : "ltr"}
              lang={enFront ? "he" : "en"}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={t("review.typeAnswer")}
            />
            <Button size="lg" className="w-full" onClick={reveal} data-testid="show-answer">{typed.trim() ? t("review.check") : t("review.showAnswer")}</Button>
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            {check && (
              <p className={cn("text-center text-sm font-medium", check === "correct" ? "text-success" : check === "close" ? "text-warning" : "text-destructive")}>
                {check === "correct" ? t("review.correct") : check === "close" ? t("review.close") : t("review.incorrect")}
              </p>
            )}
            <p className="pt-1 text-center text-sm font-medium">{t("review.rateQuestion")}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([1, 2, 3, 4] as const).map((rating) => (
                <Button
                  key={rating}
                  variant={rating === 1 ? "destructive" : rating === 3 ? "default" : rating === 4 ? "success" : "secondary"}
                  className={cn("h-auto flex-col gap-0.5 py-2.5", suggested === rating && "ring-2 ring-foreground ring-offset-2 ring-offset-card")}
                  disabled={busy}
                  onClick={() => void rate(rating)}
                  data-testid={`rate-${rating}`}
                >
                  <span className="text-base">{t(`review.${["again", "hard", "good", "easy"][rating - 1]}`)}</span>
                  {intervals && <span className="text-xs font-normal opacity-85">{t("review.backIn", { t: intervalLabel(intervals[rating]) })}</span>}
                </Button>
              ))}
            </div>
            <p className="text-center text-xs text-muted-foreground">{t("review.rateHint")}</p>
          </div>
        )}
      </Card>
    </div>
  );
}
