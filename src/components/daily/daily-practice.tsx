"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, X } from "lucide-react";
import { buildDailyQuestions, questionKey, type DailyQuestion, type DailyWord } from "@/lib/daily/practice";
import { queryKeys } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { scheduleReview, type CardRow } from "@/lib/srs/fsrs";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress, Spinner } from "@/components/ui/misc";
import { TappableEnglish, TappableHost } from "@/components/practice/tappable-english";

type QueueItem = DailyQuestion & { retry?: boolean };

/**
 * Practice of the day's words: their meanings, then each word back in its book sentence.
 * A wrong answer comes back once at the end. The first answer to each meaning also counts
 * as a flashcard review (right = Good, wrong = Again), so the words keep their schedule.
 */
export function DailyPractice({ words, seed, only, onDone }: {
  words: DailyWord[];
  seed: string;
  /** Ask only these questions (the ones missed before), to complete the quiz. */
  only?: string[];
  onDone: (result: { correct: number; total: number; missed: string[] }) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const questions = useMemo(() => {
    const all = buildDailyQuestions(words, seed);
    return only?.length ? all.filter((q) => only.includes(questionKey(q))) : all;
  }, [words, seed, only]);
  const missed = useRef(new Set<string>());
  const [queue, setQueue] = useState<QueueItem[]>(questions);
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [correct, setCorrect] = useState(0);
  const [finished, setFinished] = useState(false);
  const reviewed = useRef(new Set<string>());
  const nextRef = useRef<HTMLButtonElement>(null);
  const shownAt = useRef(0);

  const ids = useMemo(() => words.map((w) => w.vocabulary_id).filter((id): id is string => !!id), [words]);
  const cards = useQuery({
    queryKey: ["daily-cards", seed, ids.join(",")],
    enabled: ids.length > 0,
    staleTime: Infinity,
    queryFn: async () => {
      const { data } = await getSupabaseBrowserClient()
        .from("vocabulary_cards")
        .select("id, vocabulary_id, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, state, last_review")
        .in("vocabulary_id", ids)
        .eq("direction", "en_he");
      return new Map((data ?? []).map((c) => [c.vocabulary_id, c as unknown as CardRow]));
    },
  });

  const q = queue[index];
  useEffect(() => {
    shownAt.current = Date.now();
  }, [index]);

  async function review(word: DailyWord, right: boolean) {
    const card = word.vocabulary_id ? cards.data?.get(word.vocabulary_id) : undefined;
    if (!card || reviewed.current.has(card.id)) return;
    reviewed.current.add(card.id);
    const now = new Date();
    const next = scheduleReview(card, right ? 3 : 1, now);
    await getSupabaseBrowserClient().rpc("record_review", {
      p_card_id: card.id, p_rating: right ? 3 : 1, p_due: next.due.toISOString(), p_stability: next.stability,
      p_difficulty: next.difficulty, p_elapsed_days: next.elapsed_days, p_scheduled_days: next.scheduled_days,
      p_learning_steps: next.learning_steps, p_reps: next.reps, p_lapses: next.lapses, p_state: next.state,
      p_duration_ms: now.getTime() - shownAt.current,
    });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  }

  function choose(i: number) {
    if (chosen !== null || !q) return;
    setChosen(i);
    const right = i === q.correct;
    if (!q.retry && right) setCorrect((c) => c + 1);
    if (!right && !q.retry) {
      missed.current.add(questionKey(q));
      setQueue((list) => [...list, { ...q, retry: true }]);
    }
    if (q.kind === "meaning" && !q.retry) void review(q.word, right).catch(() => undefined);
    setTimeout(() => nextRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
  }

  function next() {
    if (index + 1 >= queue.length) {
      setFinished(true);
      onDone({ correct, total: questions.length, missed: [...missed.current] });
      return;
    }
    setChosen(null);
    setIndex(index + 1);
  }

  // A right answer moves on by itself after half a second; a wrong one waits for "Next".
  const nextFn = useRef(next);
  useEffect(() => {
    nextFn.current = next;
  });
  const answeredRight = chosen !== null && q !== undefined && chosen === q.correct;
  useEffect(() => {
    if (!answeredRight) return;
    const timer = window.setTimeout(() => nextFn.current(), 500);
    return () => window.clearTimeout(timer);
  }, [answeredRight, index]);

  if (!questions.length) {
    return (
      <Card className="p-5 text-center">
        <p className="mb-3">{t("daily.noPractice")}</p>
        <Button onClick={() => onDone({ correct: 0, total: 0, missed: [] })}>{t("common.continue")}</Button>
      </Card>
    );
  }
  if (!q) return null;
  if (finished) return <Card className="flex justify-center p-8" data-testid="daily-practice-saving"><Spinner /></Card>;

  const answered = chosen !== null;
  return (
    <Card className="space-y-4 p-4" data-testid="daily-practice">
      <TappableHost />
      <div className="space-y-1">
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{t(q.kind === "meaning" ? "daily.qMeaning" : "daily.qCloze")}</span>
          <span>{Math.min(index + 1, queue.length)} / {queue.length}</span>
        </div>
        <Progress value={(index / queue.length) * 100} />
      </div>

      {q.kind === "meaning" ? (
        <div dir="ltr" className="space-y-1 text-center">
          <p className="font-serif text-2xl font-bold" lang="en" data-testid="daily-question">{q.word.surface}</p>
          <p className="text-sm italic text-muted-foreground" lang="en">{q.word.sentence}</p>
        </div>
      ) : (
        <div className="space-y-1">
          <p dir="ltr" lang="en" className="font-serif text-lg leading-relaxed" data-testid="daily-question">
            <TappableEnglish text={q.before} inline /><span className="mx-0.5 inline-block min-w-16 border-b-2 border-primary text-center">{answered ? q.options[q.correct] : "\u00a0"}</span><TappableEnglish text={q.after} inline />
          </p>
          <p dir="rtl" lang="he" className="font-hebrew text-sm text-muted-foreground">{t("daily.hint")}: {q.word.translation_he}</p>
        </div>
      )}

      <div className="grid gap-2" dir={q.kind === "meaning" ? "rtl" : "ltr"}>
        {q.options.map((option, i) => {
          const state = !answered ? "idle" : i === q.correct ? "right" : i === chosen ? "wrong" : "idle";
          return (
            <button
              key={`${i}:${option}`}
              type="button"
              onClick={() => choose(i)}
              disabled={answered}
              data-testid="daily-option"
              className={cn(
                "flex min-h-12 items-center justify-between gap-2 rounded-lg border px-4 py-2 text-start transition-colors",
                q.kind === "meaning" ? "font-hebrew text-lg" : "font-serif text-lg",
                state === "idle" && !answered && "hover:bg-accent",
                state === "right" && "border-success bg-success/10 text-success",
                state === "wrong" && "border-destructive bg-destructive/10 text-destructive",
                answered && state === "idle" && "opacity-60",
              )}
            >
              <span>{option}</span>
              {state === "right" && <Check className="size-5 shrink-0" />}
              {state === "wrong" && <X className="size-5 shrink-0" />}
            </button>
          );
        })}
      </div>

      {answered && !answeredRight && (
        <Button ref={nextRef} className="w-full" size="lg" onClick={next} data-testid="daily-next">
          {index + 1 >= queue.length ? t("daily.finishPractice") : t("common.next")} <ArrowRight className="rtl:rotate-180" />
        </Button>
      )}
    </Card>
  );
}
