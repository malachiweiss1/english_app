"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Check, CheckCheck, PartyPopper, RotateCcw, X } from "lucide-react";
import { buildPairs, PAIR_SOURCE_TYPES, type AttemptRow, type SentencePair } from "@/lib/practice/sentence-pairs";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { requireUserId } from "@/lib/data/hooks";
import { usePracticeFocus } from "@/lib/daily/practice-prep";
import { useT } from "@/lib/i18n/context";
import { textDir } from "@/lib/text/direction";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState, ErrorState, Progress, Skeleton } from "@/components/ui/misc";

interface QueuedPair extends SentencePair {
  correctFirst: boolean;
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function SentencePairsView() {
  const { t } = useT();
  const supabase = getSupabaseBrowserClient();

  // Pairs from exercises on the daily reading's words come first (all pairs when there are none).
  const practice = usePracticeFocus();
  const focusId = practice.focus?.id ?? null;
  const pairsQuery = useQuery({
    queryKey: ["sentence-pairs", focusId],
    enabled: !practice.isLoading,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const [attempts, dismissals] = await Promise.all([
        supabase
          .from("exercise_attempts")
          .select("id, answer, exercise_type, created_at, feedback, exercises(prompt, daily_session_id)")
          .in("exercise_type", [...PAIR_SOURCE_TYPES])
          .order("created_at", { ascending: false })
          .limit(500),
        supabase.from("sentence_pair_dismissals").select("attempt_id"),
      ]);
      if (attempts.error) throw attempts.error;
      // Without the dismissals table (database not updated yet) pairs still work; removing does not.
      const dismissed = dismissals.error ? [] : (dismissals.data ?? []).map((d) => d.attempt_id);
      const rows = (attempts.data ?? []) as unknown as (AttemptRow & { exercises?: { daily_session_id?: string | null } | null })[];
      // Only that day's exercises when practising a daily reading (no sentences from other books).
      const pairs = focusId ? buildPairs(rows.filter((r) => r.exercises?.daily_session_id === focusId), dismissed) : buildPairs(rows, dismissed);
      return {
        queue: shuffle(pairs).map((p) => ({ ...p, correctFirst: Math.random() < 0.5 })),
        dismissedCount: dismissed.length,
        canDismiss: !dismissals.error,
      };
    },
  });

  const [queue, setQueue] = useState<QueuedPair[] | null>(null);
  const [chosen, setChosen] = useState<"correct" | "wrong" | null>(null);
  const [done, setDone] = useState(0);
  const [right, setRight] = useState(0);
  const [removed, setRemoved] = useState(0);
  const [busy, setBusy] = useState(false);

  // Snapshot the shuffled session once it has loaded (render-phase update).
  if (pairsQuery.data && queue === null) setQueue(pairsQuery.data.queue);

  const pair = queue?.[0];

  function choose(which: "correct" | "wrong") {
    if (chosen) return;
    setChosen(which);
    if (which === "correct") setRight((n) => n + 1);
  }

  function next() {
    setQueue((q) => {
      if (!q) return q;
      const [current, ...rest] = q;
      // A wrong pick comes back a little later in the same session.
      if (chosen === "wrong") {
        const at = Math.min(rest.length, 3);
        return [...rest.slice(0, at), { ...current, correctFirst: !current.correctFirst }, ...rest.slice(at)];
      }
      return rest;
    });
    setChosen(null);
    setDone((n) => n + 1);
  }

  async function retire() {
    if (!pair || busy) return;
    setBusy(true);
    const { error } = await supabase.from("sentence_pair_dismissals").insert({ user_id: await requireUserId(), attempt_id: pair.id });
    setBusy(false);
    if (error && error.code !== "23505") {
      toast.error(t("pairs.removeFailed"));
      return;
    }
    toast.success(t("pairs.removed"));
    setRemoved((n) => n + 1);
    setQueue((q) => (q ? q.filter((p) => p.id !== pair.id) : q));
    setChosen(null);
    setDone((n) => n + 1);
  }

  async function restoreAll() {
    const { error } = await supabase.from("sentence_pair_dismissals").delete().eq("user_id", await requireUserId());
    if (error) return toast.error(error.message);
    toast.success(t("pairs.restored"));
    await restart();
  }

  async function restart() {
    // Wait for the fresh list; the cached one may still contain (or miss) pairs.
    const fresh = await pairsQuery.refetch();
    setQueue(fresh.data?.queue ?? []);
    setChosen(null);
    setDone(0);
    setRight(0);
    setRemoved(0);
  }

  const header = (
    <div className="mb-4 flex items-center gap-3">
      <Button asChild variant="ghost" size="icon" aria-label={t("common.back")}>
        <Link href="/practice"><ArrowLeft className="rtl:rotate-180" /></Link>
      </Button>
      <h1 className="flex-1 text-xl font-bold">{t("practice.types.choose_correct")}</h1>
      {queue && queue.length > 0 && <Badge variant="secondary">{t("review.remaining", { n: queue.length })}</Badge>}
    </div>
  );

  if (pairsQuery.error) return <div>{header}<ErrorState message={t("common.error")} onRetry={() => pairsQuery.refetch()} retryLabel={t("common.retry")} /></div>;
  if (!pairsQuery.data || queue === null) return <div>{header}<Skeleton className="h-72" /></div>;

  const dismissedTotal = pairsQuery.data.dismissedCount + removed;
  const restoreLink = dismissedTotal > 0 && pairsQuery.data.canDismiss && (
    <p className="mt-6 text-center text-xs text-muted-foreground">
      {t("pairs.removedCount", { n: dismissedTotal })} ·{" "}
      <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => void restoreAll()} data-testid="restore-pairs">{t("pairs.restore")}</button>
    </p>
  );

  if (!pair) {
    return (
      <div className="mx-auto max-w-lg">
        {header}
        {done > 0 ? (
          <EmptyState
            icon={<PartyPopper className="text-xp" />}
            title={t("pairs.done")}
            description={t("pairs.doneHint", { right, n: done - removed })}
            action={<Button onClick={() => void restart()}><RotateCcw /> {t("pairs.again")}</Button>}
          />
        ) : (
          <EmptyState
            icon={<CheckCheck />}
            title={t("pairs.empty")}
            description={t("pairs.emptyHint")}
            action={<Button asChild><Link href="/practice/translation">{t("practice.types.translation")}</Link></Button>}
          />
        )}
        {restoreLink}
      </div>
    );
  }

  const options = pair.correctFirst
    ? [{ kind: "correct" as const, text: pair.correct }, { kind: "wrong" as const, text: pair.wrong }]
    : [{ kind: "wrong" as const, text: pair.wrong }, { kind: "correct" as const, text: pair.correct }];
  const total = done + queue.length;

  return (
    <div className="mx-auto max-w-lg">
      {header}
      <Progress value={(done / Math.max(1, total)) * 100} className="mb-4" />
      <Card className="p-5" data-testid="sentence-pair">
        <p className="text-center text-sm font-medium">{t("pairs.question")}</p>
        {pair.hebrew && (
          <p dir="rtl" lang="he" className="mt-2 text-center text-base text-muted-foreground" data-testid="pair-hebrew">{pair.hebrew}</p>
        )}
        <div className="mt-4 grid gap-2">
          {options.map((o) => {
            const state = !chosen ? "idle" : o.kind === "correct" ? "right" : chosen === "wrong" ? "wrong" : "dim";
            return (
              <button
                key={o.kind}
                type="button"
                disabled={!!chosen}
                onClick={() => choose(o.kind)}
                dir="ltr"
                lang="en"
                data-testid="pair-option"
                data-correct={o.kind === "correct" ? "true" : undefined}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl border-2 px-4 py-3 text-start text-base leading-snug transition-colors",
                  state === "idle" && "border-border bg-card hover:border-primary hover:bg-accent",
                  state === "right" && "border-success bg-success/10",
                  state === "wrong" && "border-destructive bg-destructive/10",
                  state === "dim" && "border-border opacity-50",
                )}
              >
                <span className="flex-1">{o.text}</span>
                {state === "right" && <Check className="mt-0.5 size-5 shrink-0 text-success" />}
                {state === "wrong" && <X className="mt-0.5 size-5 shrink-0 text-destructive" />}
              </button>
            );
          })}
        </div>

        {chosen && (
          <div className="mt-4 space-y-3 animate-in fade-in-0" data-testid="pair-lesson">
            <p className={cn("text-center text-sm font-semibold", chosen === "correct" ? "text-success" : "text-destructive")}>
              {chosen === "correct" ? t("review.correct") : t("pairs.wrongPick")}
            </p>
            {pair.mistakes.length > 0 && (
              <ul className="space-y-2 rounded-lg bg-muted/60 p-3 text-sm">
                {pair.mistakes.map((m, i) => (
                  <li key={i}>
                    <p dir="ltr" className="flex flex-wrap items-baseline gap-x-2">
                      {m.wrong && <span className="text-destructive line-through">{m.wrong}</span>}
                      {m.wrong && m.correct && <span aria-hidden>→</span>}
                      {m.correct && <span className="font-semibold text-success">{m.correct}</span>}
                    </p>
                    {m.description && <p dir={textDir(m.description)} className="mt-0.5 text-muted-foreground">{m.description}</p>}
                  </li>
                ))}
              </ul>
            )}
            {pair.explanation && <p dir={textDir(pair.explanation)} className="text-sm text-muted-foreground">{pair.explanation}</p>}
            <div className="grid grid-cols-2 gap-2">
              {pairsQuery.data.canDismiss ? (
                <Button variant="outline" onClick={() => void retire()} disabled={busy} data-testid="remove-pair">
                  <CheckCheck /> {t("pairs.gotIt")}
                </Button>
              ) : <span />}
              <Button onClick={next} data-testid="next-pair" autoFocus>{t("common.continue")}</Button>
            </div>
            {pairsQuery.data.canDismiss && <p className="text-center text-xs text-muted-foreground">{t("pairs.gotItHint")}</p>}
          </div>
        )}
      </Card>
      {restoreLink}
    </div>
  );
}
