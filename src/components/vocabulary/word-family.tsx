"use client";

import type { WordFamilyItem } from "@/lib/ai/schemas";
import { useT } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";

/** Inflections and related words of a lemma: "ran · עבר · רץ", each with its own example sentence. */
export function WordFamily({ items, className, compact = false }: { items: WordFamilyItem[]; className?: string; compact?: boolean }) {
  const { t } = useT();
  if (!items.length) return null;
  const groups = [
    { key: "inflection", title: t("translate.inflections"), items: items.filter((i) => i.kind === "inflection") },
    { key: "related", title: t("translate.related"), items: items.filter((i) => i.kind === "related") },
  ].filter((g) => g.items.length);
  const withExamples = !compact && items.some((i) => i.example_en);
  return (
    <div className={cn("space-y-2", className)} data-testid="word-family">
      {groups.map((g) => (
        <section key={g.key}>
          <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{g.title}</h4>
          <ul className={cn("grid gap-1", compact ? "grid-cols-2" : withExamples ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
            {g.items.map((f) => (
              <li key={`${f.kind}-${f.form}`} className="rounded-md bg-muted/60 px-2 py-1 text-sm" data-testid="word-form">
                <div dir="ltr" className="flex items-baseline gap-2">
                  <span lang="en" dir="ltr" className="font-semibold">{f.form}</span>
                  {f.label_he && <span dir="rtl" lang="he" className="text-[11px] text-muted-foreground">{f.label_he}</span>}
                  {!compact && f.translation_he && <span dir="rtl" lang="he" className="ml-auto truncate">{f.translation_he}</span>}
                </div>
                {withExamples && f.example_en && (
                  <div className="mt-0.5 space-y-0.5 border-t border-border/60 pt-1 text-xs" data-testid="word-form-example">
                    <p dir="ltr" lang="en" className="italic">{f.example_en}</p>
                    {f.example_he && <p dir="rtl" lang="he" className="text-muted-foreground">{f.example_he}</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
