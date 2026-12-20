"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookOpenCheck, Brush, CheckCheck, CircleCheck, Languages, Layers, ListChecks, MessagesSquare, PencilLine, SpellCheck2, TextCursorInput } from "lucide-react";
import { useEffect, useState } from "react";
import { dailyWordsOf, type DailySession } from "@/lib/daily/session";
import { prepareDailyPractice, setPracticeBook, useExercisePrep, usePracticeFocus } from "@/lib/daily/practice-prep";
import { useDashboard, useStats } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { PageHeader } from "@/components/app/nav";
import { Card } from "@/components/ui/card";
import { Label, NativeSelect } from "@/components/ui/input";
import { Badge, Skeleton, Spinner } from "@/components/ui/misc";

export const PRACTICE_ITEMS = [
  { key: "translation", href: "/practice/translation", icon: Languages, color: "text-chart-1 bg-chart-1/12" },
  { key: "fill_blank", href: "/practice/fill_blank", icon: TextCursorInput, color: "text-chart-2 bg-chart-2/12" },
  { key: "grammar_correction", href: "/practice/grammar_correction", icon: SpellCheck2, color: "text-chart-4 bg-chart-4/12" },
  { key: "sentence_construction", href: "/practice/sentence_construction", icon: Brush, color: "text-chart-3 bg-chart-3/15" },
  { key: "reading_comprehension", href: "/practice/reading_comprehension", icon: BookOpenCheck, color: "text-chart-5 bg-chart-5/12" },
  { key: "free_writing", href: "/practice/free_writing", icon: PencilLine, color: "text-chart-1 bg-chart-1/12" },
  { key: "choose_correct", href: "/practice/choose", icon: CheckCheck, color: "text-chart-4 bg-chart-4/12" },
  { key: "chat", href: "/practice/chat", icon: MessagesSquare, color: "text-chart-2 bg-chart-2/12" },
  { key: "flashcards", href: "/vocabulary/review", icon: Layers, color: "text-chart-3 bg-chart-3/15" },
] as const;

/** Answered exercises per type, among those made for one day's words. */
function useFocusProgress(focusId: string | undefined) {
  return useQuery({
    queryKey: ["focus-progress", focusId],
    enabled: !!focusId,
    queryFn: async () => {
      const { data } = await getSupabaseBrowserClient()
        .from("exercises").select("type, exercise_attempts(id)").eq("daily_session_id", focusId!);
      const counts: Record<string, number> = {};
      for (const row of data ?? []) counts[row.type] = (counts[row.type] ?? 0) + (row.exercise_attempts?.length ?? 0);
      return counts;
    },
  });
}

/**
 * Every practice station. When the daily reading has words, all of them are about those words
 * (the day's quick quiz first), with how many exercises were done in each.
 */
export function PracticeStations({ focus, onQuiz, accuracy }: {
  focus: DailySession | null;
  /** Starts the day's quiz in place (on the daily page); elsewhere it links there. */
  onQuiz?: () => void;
  accuracy?: Map<string, { avg_score: number }>;
}) {
  const { t } = useT();
  const { data: dash } = useDashboard();
  const progress = useFocusProgress(focus?.id);
  const prep = useExercisePrep(focus?.id);
  const words = dailyWordsOf(focus);
  // Tapped word chips show their meaning.
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setOpen((all) => {
    const next = new Set(all);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  // Opening a station practises this reading's book.
  const choose = () => focus?.book_id && setPracticeBook(focus.book_id);
  const due = (dash?.due_reviews ?? 0) + (dash?.new_cards_available ?? 0);
  const cardClass = "flex items-center gap-4 p-4 transition-colors hover:bg-accent/40";

  return (
    <div className="space-y-3" data-testid="practice-stations">
      {focus && words.length > 0 && (
        <Card className="space-y-2 border-primary/30 bg-primary/5 p-4" data-testid="practice-focus">
          <p className="font-semibold" dir="auto">{t("practice.focusTitle", { book: focus.book_title ?? "" })}</p>
          <p className="text-sm text-muted-foreground">{t("practice.focusHint")}</p>
          <ul className="flex flex-wrap gap-1.5" dir="ltr">
            {words.map((w) => (
              <li key={w.key}>
                <button
                  type="button"
                  onClick={() => toggle(w.key)}
                  aria-expanded={open.has(w.key)}
                  className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-0.5 text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="focus-word"
                >
                  <span lang="en">{w.lemma}</span>
                  {open.has(w.key) && <span dir="rtl" lang="he" className="font-hebrew text-xs text-primary" data-testid="focus-word-meaning">{w.translation_he}</span>}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {focus && words.length > 0 && (
          <li>
            {(() => {
              const body = (
                <Card className={cardClass}>
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"><ListChecks className="size-6" /></span>
                  <div className="min-w-0 flex-1 text-start">
                    <p className="font-semibold">{t("daily.quiz")}</p>
                    <p className="text-sm text-muted-foreground">{t("daily.quizDesc")}</p>
                  </div>
                  {focus.practice?.total ? <Badge variant="secondary"><CircleCheck className="size-3.5" /> {focus.practice.correct}/{focus.practice.total}</Badge> : null}
                </Card>
              );
              return onQuiz
                ? <button type="button" className="block w-full rounded-xl focus-visible:ring-2 focus-visible:ring-ring" onClick={onQuiz} data-testid="station-quiz">{body}</button>
                : <Link href="/daily?quiz=1" onClick={choose} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring" data-testid="station-quiz">{body}</Link>;
            })()}
          </li>
        )}
        {PRACTICE_ITEMS.map(({ key, href, icon: Icon, color }) => {
          const acc = accuracy?.get(key);
          const done = progress.data?.[key] ?? 0;
          const making = prep?.[key as keyof typeof prep] === "making" || prep?.[key as keyof typeof prep] === "waiting";
          return (
            <li key={key}>
              <Link href={href} onClick={choose} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring" data-testid={`station-${key}`}>
                <Card className={cardClass}>
                  <span className={`flex size-12 shrink-0 items-center justify-center rounded-xl ${color}`}><Icon className="size-6" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{t(`practice.types.${key}`)}</p>
                    <p className="text-sm text-muted-foreground">{t(`practice.descriptions.${key}`)}</p>
                  </div>
                  {making && <Spinner className="size-4 text-muted-foreground" aria-label={t("practice.preparingStation")} />}
                  {done > 0 && <Badge variant="secondary"><CircleCheck className="size-3.5" /> {t("practice.focusDone", { n: done })}</Badge>}
                  {done === 0 && acc && <Badge variant="secondary">{Math.round(acc.avg_score)}%</Badge>}
                  {key === "flashcards" && due > 0 && <Badge>{due}</Badge>}
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function PracticeHub() {
  const { t, locale } = useT();
  const { data: stats } = useStats(30);
  const { bookId, books, focus, isLoading } = usePracticeFocus();
  const accuracy = new Map(stats?.accuracy_by_type.map((a) => [a.type, a]) ?? []);

  // Exercises not made yet (e.g. a reading finished before this update): made now, in the background.
  useEffect(() => {
    if (focus) void prepareDailyPractice(focus);
  }, [focus]);

  return (
    <div className="space-y-4">
      <PageHeader title={t("practice.title")} subtitle={t("practice.subtitle")} />
      {isLoading ? (
        <Skeleton className="h-24" />
      ) : books.length > 0 && bookId ? (
        <div className="space-y-1">
          <Label htmlFor="practice-book">{t("practice.chooseBook")}</Label>
          <NativeSelect id="practice-book" value={bookId} onChange={(e) => setPracticeBook(e.target.value)} data-testid="practice-book">
            {books.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
          </NativeSelect>
          {focus && <p className="text-xs text-muted-foreground">{t("practice.lastDay", { date: new Date(`${focus.session_date}T12:00:00`).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB") })}</p>}
        </div>
      ) : null}
      <PracticeStations focus={focus} accuracy={accuracy} />
    </div>
  );
}
