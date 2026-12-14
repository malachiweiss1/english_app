"use client";

import { useQuery } from "@tanstack/react-query";
import { MapPin, RotateCcw } from "lucide-react";
import type { Recap } from "@/lib/ai/schemas";
import { apiFetch } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/misc";
import { aiErrorMessage } from "./translation-panel";

const MIN_CHARS = 200;
const storageKey = (bookId: string) => `ej:recap:${bookId}`;

/** Only the latest recap per book is kept on the device (cleared on sign-out). */
function readCached(bookId: string, key: string): Recap | null {
  try {
    const raw = localStorage.getItem(storageKey(bookId));
    const parsed = raw ? (JSON.parse(raw) as { key: string; recap: Recap }) : null;
    return parsed?.key === key ? parsed.recap : null;
  } catch {
    return null;
  }
}

class NotEnoughText extends Error {}

export function RecapDialog({
  open,
  onOpenChange,
  bookId,
  markKey,
  getPassage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookId: string;
  /** Identifies the mark the recap was made for; a new mark makes a new recap. */
  markKey: string;
  getPassage: () => Promise<{ text: string; chapterLabel?: string }>;
}) {
  const { t } = useT();
  const query = useQuery({
    queryKey: ["recap", bookId, markKey],
    enabled: open,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const cached = readCached(bookId, markKey);
      if (cached) return cached;
      const passage = await getPassage();
      if (passage.text.trim().length < MIN_CHARS) throw new NotEnoughText();
      const { recap } = await apiFetch<{ recap: Recap }>("/api/recap", { bookId, passage: passage.text, chapterLabel: passage.chapterLabel });
      try {
        localStorage.setItem(storageKey(bookId), JSON.stringify({ key: markKey, recap }));
      } catch {
        // Storage full or blocked: the recap still shows.
      }
      return recap;
    },
  });
  const r = query.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="bottom" closeLabel={t("common.close")} className="sm:max-w-xl" data-testid="recap">
        <DialogHeader><DialogTitle>{t("reader.recapTitle")}</DialogTitle></DialogHeader>
        {query.isLoading && (
          <div className="space-y-2" aria-busy="true" aria-label={t("reader.recapLoading")}>
            <p className="text-sm text-muted-foreground">{t("reader.recapLoading")}</p>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        )}
        {query.error && (
          <div role="alert" className="space-y-2 rounded-lg bg-muted p-3 text-sm">
            <p>{query.error instanceof NotEnoughText ? t("reader.recapTooShort") : aiErrorMessage(t, query.error)}</p>
            {!(query.error instanceof NotEnoughText) && (
              <Button variant="outline" size="sm" onClick={() => query.refetch()}><RotateCcw /> {t("common.retry")}</Button>
            )}
          </div>
        )}
        {r && (
          <div className="space-y-4 text-[15px] leading-relaxed">
            <p dir="rtl" lang="he" className="whitespace-pre-line">{r.summary_he}</p>
            {r.last_scene_he && (
              <div className="rounded-lg border-s-4 border-yellow-400 bg-yellow-400/10 p-3">
                <p className="mb-1 flex items-center gap-1 text-xs font-semibold"><MapPin className="size-3.5" /> {t("reader.recapStopped")}</p>
                <p dir="rtl" lang="he">{r.last_scene_he}</p>
              </div>
            )}
            {r.characters.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">{t("reader.recapCharacters")}</h3>
                <ul dir="rtl" lang="he" className="space-y-1 text-sm">
                  {r.characters.map((c) => (
                    <li key={c.name}><span dir="ltr" lang="en" className="font-semibold">{c.name}</span> — {c.who_he}</li>
                  ))}
                </ul>
              </section>
            )}
            {r.key_terms.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">{t("reader.recapTerms")}</h3>
                <ul dir="rtl" lang="he" className="flex flex-wrap gap-1.5 text-sm">
                  {r.key_terms.map((k) => (
                    <li key={k.en} className="rounded-md bg-muted px-2 py-0.5"><span dir="ltr" lang="en" className="font-medium">{k.en}</span> · {k.he}</li>
                  ))}
                </ul>
              </section>
            )}
            <p className="text-xs text-muted-foreground">{t("reader.recapNote")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
