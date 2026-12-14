"use client";

import Link from "next/link";
import { BookOpenCheck, Brush, CheckCheck, Languages, Layers, MessagesSquare, PencilLine, SpellCheck2, TextCursorInput } from "lucide-react";
import { useDashboard, useStats } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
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

export function PracticeHub() {
  const { t } = useT();
  const { data: stats } = useStats(30);
  const { data: dash } = useDashboard();
  const accuracy = new Map(stats?.accuracy_by_type.map((a) => [a.type, a]) ?? []);
  const due = (dash?.due_reviews ?? 0) + (dash?.new_cards_available ?? 0);

  return (
    <div>
      <PageHeader title={t("practice.title")} subtitle={t("practice.subtitle")} />
      <ul className="grid gap-3 sm:grid-cols-2">
        {PRACTICE_ITEMS.map(({ key, href, icon: Icon, color }) => {
          const acc = accuracy.get(key);
          return (
            <li key={key}>
              <Link href={href} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
                <Card className="flex items-center gap-4 p-4 transition-colors hover:bg-accent/40">
                  <span className={`flex size-12 shrink-0 items-center justify-center rounded-xl ${color}`}><Icon className="size-6" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{t(`practice.types.${key}`)}</p>
                    <p className="text-sm text-muted-foreground">{t(`practice.descriptions.${key}`)}</p>
                  </div>
                  {acc && <Badge variant="secondary">{Math.round(acc.avg_score)}%</Badge>}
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
