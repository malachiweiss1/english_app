"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookOpenCheck, Brush, CheckCheck, CircleCheck, Languages, Layers, ListChecks, MessagesSquare, PencilLine, SpellCheck2, TextCursorInput } from "lucide-react";
import { dailyWordsOf, useDailyState, type DailySession } from "@/lib/daily/session";
import { useDashboard, useStats } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { PageHeader } from "@/components/app/nav";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/misc";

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
  const words = dailyWordsOf(focus);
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
              <li key={w.key}><Badge variant="secondary" lang="en">{w.lemma}</Badge></li>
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
                : <Link href="/daily?quiz=1" className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring" data-testid="station-quiz">{body}</Link>;
            })()}
          </li>
        )}
        {PRACTICE_ITEMS.map(({ key, href, icon: Icon, color }) => {
          const acc = accuracy?.get(key);
          const done = progress.data?.[key] ?? 0;
          return (
            <li key={key}>
              <Link href={href} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring" data-testid={`station-${key}`}>
                <Card className={cardClass}>
                  <span className={`flex size-12 shrink-0 items-center justify-center rounded-xl ${color}`}><Icon className="size-6" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{t(`practice.types.${key}`)}</p>
                    <p className="text-sm text-muted-foreground">{t(`practice.descriptions.${key}`)}</p>
                  </div>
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
  const { t } = useT();
  const { data: stats } = useStats(30);
  const daily = useDailyState();
  const accuracy = new Map(stats?.accuracy_by_type.map((a) => [a.type, a]) ?? []);
  return (
    <div>
      <PageHeader title={t("practice.title")} subtitle={t("practice.subtitle")} />
      <PracticeStations focus={daily.data?.focus ?? null} accuracy={accuracy} />
    </div>
  );
}
