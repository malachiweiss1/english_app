"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CalendarCheck, CheckCircle2, CircleCheck, PartyPopper, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { progressFor } from "@/lib/books/types";
import { endMark, markKey } from "@/lib/daily/chunk";
import type { DailyWord } from "@/lib/daily/practice";
import { createPassage, preparePassage, usePreparation } from "@/lib/daily/prepare";
import {
  dailyKey, glossaryOf, isGlossKey, mergeDailyTranslations, nextDate, openBookForDaily, readPassage, updateDailySession,
  useDailyState, useDailyTarget, wordForm,
  type DailySession, type DailyTranslation, type PassageParagraph,
} from "@/lib/daily/session";
import { queryKeys, requireUserId, useDashboard } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { getDeviceId, writeLocalPosition } from "@/lib/reader/position";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { extractSentence } from "@/lib/text/sentence";
import { tokenize } from "@/lib/text/tokenize";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { TranslationPanel, type TranslationRequest } from "@/components/reader/translation-panel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, ErrorState, Progress, Skeleton, Spinner } from "@/components/ui/misc";
import { DailyPractice } from "./daily-practice";

const STEPS = ["reading", "practice"] as const;

export function DailyReading() {
  const { t } = useT();
  const state = useDailyState();
  const target = useDailyTarget();

  if (state.isLoading || target.isLoading) return <Skeleton className="h-64" />;
  if (state.isError || !state.data) return <ErrorState message={t("common.error")} onRetry={() => state.refetch()} retryLabel={t("common.retry")} />;
  const { session, previous, today } = state.data;
  const goal = target.data ?? 200;
  return (
    <div className="space-y-4" data-testid="daily-reading">
      <PageHeader title={t("daily.title")} subtitle={t("daily.subtitle", { n: goal.toLocaleString() })} />
      {session
        ? <SessionView key={session.id} session={session} previous={previous} today={today} target={goal} />
        : <StartScreen today={today} previous={previous} target={goal} />}
    </div>
  );
}

/** Yesterday's (or the last) passage summary: the reminder before reading on. */
function PreviousSummary({ previous }: { previous: DailySession | null }) {
  const { t } = useT();
  if (!previous?.summary_he) return null;
  return (
    <Card className="border-primary/30 bg-primary/5 p-4" data-testid="previous-summary">
      <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-primary">
        <CalendarCheck className="size-4" /> {t("daily.previousTitle")}
      </p>
      {previous.book_title && <p className="mb-1 text-xs text-muted-foreground" dir="auto">{previous.book_title}</p>}
      <p dir="rtl" lang="he" className="font-hebrew leading-relaxed">{previous.summary_he}</p>
    </Card>
  );
}

/** Shown only when no passage was made automatically (e.g. no book yet, or the book is finished). */
function StartScreen({ today, previous, target }: { today: string; previous: DailySession | null; target: number }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const dashboard = useDashboard();
  const book = dashboard.data?.current_book;
  const [busy, setBusy] = useState(false);

  async function start() {
    if (!book) return;
    setBusy(true);
    try {
      const created = await createPassage({ bookId: book.id, date: today, start: "position", target });
      if (!created) {
        // Either the book is finished, or the passage was just made elsewhere.
        const { data } = await getSupabaseBrowserClient().from("daily_sessions").select("id").eq("session_date", today).maybeSingle();
        if (!data) toast.info(t("daily.bookFinished"));
      }
      await queryClient.invalidateQueries({ queryKey: dailyKey });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PreviousSummary previous={previous} />
      {dashboard.isLoading ? (
        <Skeleton className="h-40" />
      ) : !book ? (
        <EmptyState
          icon={<BookOpen />}
          title={t("daily.noBook")}
          description={t("daily.noBookHint")}
          action={<Button asChild><Link href="/library">{t("daily.toLibrary")}</Link></Button>}
        />
      ) : (
        <Card className="space-y-3 p-5">
          <p className="text-sm text-muted-foreground">{t("daily.todayFrom")}</p>
          <p className="text-lg font-semibold" dir="auto">{book.title}</p>
          <ol className="space-y-1.5 text-sm">
            <li>1. {t("daily.how1")}</li>
            <li>2. {t("daily.how2")}</li>
            <li>3. {t("daily.how3")}</li>
          </ol>
          <Button size="lg" className="w-full" onClick={start} disabled={busy} data-testid="daily-start">
            {busy ? <Spinner /> : <Sparkles />} {t("daily.start", { n: target.toLocaleString() })}
          </Button>
        </Card>
      )}
    </>
  );
}

/** The passage's paragraphs, the book mark at its end, and the book's current progress. */
function usePassage(session: DailySession) {
  return useQuery({
    queryKey: ["daily-passage", session.id],
    staleTime: Infinity,
    queryFn: async () => {
      if (!session.book_id) throw new Error("book");
      const opened = await openBookForDaily(session.book_id);
      try {
        const { paragraphs, blocksBySection } = await readPassage(opened.doc, session.start_loc, session.end_loc);
        const mark = endMark(session.end_loc, blocksBySection[session.end_loc.section] ?? []);
        const progress = progressFor(opened.doc.weights, mark.section, mark.offset);
        return { paragraphs, mark, progress, previousProgress: opened.position?.progress ?? 0 };
      } finally {
        opened.doc.destroy();
      }
    },
  });
}

/** Tomorrow's passage, once made (it is prepared in the background). */
function useUpcoming(today: string) {
  return useQuery({
    queryKey: ["daily-upcoming", today],
    queryFn: async () => {
      const { data } = await getSupabaseBrowserClient()
        .from("daily_sessions").select("*").gt("session_date", today).order("session_date").limit(1).maybeSingle();
      return (data as unknown as DailySession | null) ?? null;
    },
  });
}

function SessionView({ session, previous, today, target }: { session: DailySession; previous: DailySession | null; today: string; target: number }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const passage = usePassage(session);
  const prep = usePreparation(session.id);
  const upcoming = useUpcoming(today);
  const upcomingPrep = usePreparation(upcoming.data?.id);
  const [translations, setTranslations] = useState<Record<string, DailyTranslation>>(session.translations ?? {});
  const [request, setRequest] = useState<(TranslationRequest & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [practising, setPractising] = useState(false);
  const status = session.status;
  const preparing = status === "marking";

  // Still being prepared (e.g. the app was closed meanwhile): continue here. Safe to call twice.
  useEffect(() => {
    if (preparing) void preparePassage(session).catch(() => undefined);
  }, [preparing, session]);

  /** Every word's prepared meaning: stored ones, plus those arriving right now. */
  const glossary = useMemo(() => ({ ...glossaryOf(translations), ...prep?.glossary }), [translations, prep?.glossary]);

  function onTap(event: React.MouseEvent) {
    const span = (event.target as HTMLElement).closest<HTMLElement>(".w");
    if (!span || !passage.data) return;
    const p = passage.data.paragraphs[Number(span.dataset.p)];
    const start = Number(span.dataset.s);
    const end = Number(span.dataset.e);
    if (!p) return;
    const text = p.content.text;
    const ctx = extractSentence(text, start, end);
    setRequest({
      key: markKey({ section: p.section, block: p.block, start }),
      surface: text.slice(start, end),
      sentence: ctx.sentence,
      before: ctx.before,
      chapterLabel: p.chapter,
      location: { section: p.section, block: p.block, offset: start },
    });
  }

  /**
   * "Finished reading": the book's mark moves to the end of the passage, the words count for
   * today, and tomorrow's passage is made and prepared in the background (while practising).
   */
  async function finishReading() {
    if (!passage.data || !session.book_id) return;
    setBusy(true);
    try {
      const { mark, progress, previousProgress } = passage.data;
      // Never move the book's mark backwards (e.g. after reading on in the book).
      if (progress >= previousProgress) {
        const updatedAt = new Date().toISOString();
        writeLocalPosition(session.book_id, { location: mark, progress, mode: "text", updatedAt });
        const userId = await requireUserId();
        await getSupabaseBrowserClient().from("reading_positions").upsert({
          book_id: session.book_id, user_id: userId, location: mark as never, progress: Number(progress.toFixed(5)),
          mode: "text", device_id: getDeviceId(), updated_at: updatedAt,
        });
        await getSupabaseBrowserClient().rpc("record_words_read", { p_book_id: session.book_id, p_words: session.word_count });
      }
      const hasWords = Object.keys(translations).some((k) => !isGlossKey(k));
      await updateDailySession(session.id, { status: hasWords ? "practice" : "done" });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: queryKeys.book(session.book_id) });

      // Tomorrow's passage starts with the next paragraph.
      const bookId = session.book_id;
      const tomorrow = nextDate(today);
      void createPassage({ bookId, date: tomorrow, start: { section: session.end_loc.section, block: session.end_loc.block + 1 }, target })
        .then(async (next) => {
          await queryClient.invalidateQueries({ queryKey: ["daily-upcoming", today] });
          if (next) await preparePassage(next);
          await queryClient.invalidateQueries({ queryKey: ["daily-upcoming", today] });
        })
        .catch(() => undefined);

      await queryClient.invalidateQueries({ queryKey: dailyKey });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function finishPractice(result: { correct: number; total: number }) {
    if (status === "done") {
      setPractising(false);
      return;
    }
    await updateDailySession(session.id, { status: "done", practice: result }).catch(() => undefined);
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    await queryClient.invalidateQueries({ queryKey: dailyKey });
    setPractising(false);
  }

  /** Today's words: the ones tapped while reading (saved to the vocabulary). */
  const words: DailyWord[] = useMemo(
    () => Object.entries(translations)
      .filter(([key, r]) => !isGlossKey(key) && r.surface && r.sentence)
      .map(([key, r]) => ({ key, surface: r.surface!, sentence: r.sentence!, lemma: r.lemma, translation_he: r.translation_he, vocabulary_id: r.vocabulary_id })),
    [translations],
  );

  const tomorrowStatus = upcoming.data
    ? upcoming.data.status !== "marking" || upcomingPrep?.ready
      ? <p className="flex items-center gap-1.5 text-sm text-success" data-testid="tomorrow-ready"><CircleCheck className="size-4" /> {t("daily.tomorrowReady")}</p>
      : <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="tomorrow-preparing"><Spinner className="size-4" /> {t("daily.tomorrowPreparing", { done: upcomingPrep?.done ?? 0, total: upcomingPrep?.total || "…" })}</p>
    : null;

  if (passage.isLoading) return <Skeleton className="h-96" />;
  if (passage.isError || !passage.data) return <ErrorState message={t("daily.loadError")} onRetry={() => passage.refetch()} retryLabel={t("common.retry")} />;

  if (practising || status === "practice") {
    return (
      <>
        <Steps status="practice" />
        <DailyPractice words={words} seed={session.id} onDone={finishPractice} />
        {status === "practice" && (
          <Button variant="link" className="w-full text-muted-foreground" onClick={() => finishPractice({ correct: 0, total: 0 })} data-testid="skip-practice">
            {t("daily.skipPractice")}
          </Button>
        )}
        {tomorrowStatus}
      </>
    );
  }

  if (status === "done") {
    return (
      <>
        <Card className="space-y-2 p-5 text-center" data-testid="daily-done">
          <PartyPopper className="mx-auto size-10 text-primary" />
          <p className="text-lg font-semibold">{t("daily.doneTitle")}</p>
          <p className="text-sm text-muted-foreground">
            {t("daily.doneStats", { words: session.word_count.toLocaleString(), n: words.length })}
            {session.practice?.total ? ` · ${t("daily.practiceScore", { correct: session.practice.correct, total: session.practice.total })}` : ""}
          </p>
          <div className="flex justify-center">{tomorrowStatus}</div>
        </Card>
        {session.summary_he && (
          <Card className="p-4" data-testid="today-summary">
            <p className="mb-1 text-sm font-semibold">{t("daily.summaryTitle")}</p>
            <p dir="rtl" lang="he" className="font-hebrew leading-relaxed">{session.summary_he}</p>
            <p className="mt-2 text-xs text-muted-foreground">{t("daily.summaryTomorrow")}</p>
          </Card>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {words.length > 0 && <Button variant="outline" onClick={() => setPractising(true)}>{t("daily.practiceAgain")}</Button>}
          {session.book_id && <Button asChild><Link href={`/read/${session.book_id}`}><BookOpen /> {t("daily.readMore")}</Link></Button>}
        </div>
      </>
    );
  }

  const ready = !preparing || prep?.ready;
  return (
    <>
      <Steps status="reading" />
      <PreviousSummary previous={previous} />
      {ready ? (
        <Card className="bg-muted/50 p-3 text-sm" data-testid="daily-ready">{t("daily.readHint")}</Card>
      ) : (
        <Card className="space-y-2 bg-accent/50 p-3 text-sm" data-testid="daily-preparing">
          <p className="flex items-center gap-2">
            {prep?.running !== false && <Spinner className="size-4" />}
            {prep?.error
              ? t(["quota_exceeded", "daily_limit"].includes(prep.error) ? "daily.prepQuota" : "daily.prepStopped")
              : t("daily.preparing", { done: prep?.done ?? 0, total: prep?.total || "…" })}
          </p>
          {prep?.total ? <Progress value={(prep.done / prep.total) * 100} /> : null}
        </Card>
      )}

      <div className="reader-surface rounded-xl border px-4 py-5">
        <div className="reader-text font-serif text-[1.15rem] leading-[1.75]" onClick={onTap} data-testid="daily-text" lang="en">
          {passage.data.paragraphs.map((p, i) => (
            <DailyParagraph
              key={`${p.section}:${p.block}`}
              index={i}
              paragraph={p}
              classFor={(start) => {
                const key = markKey({ section: p.section, block: p.block, start });
                return cn(translations[key] && "saved", request?.key === key && "active");
              }}
            />
          ))}
        </div>
      </div>

      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
        <Button className="w-full" size="lg" onClick={finishReading} disabled={busy} data-testid="daily-finish-reading">
          {busy ? <Spinner /> : <CheckCircle2 />} {t("daily.finishedReading")}
        </Button>
      </div>

      {request && (
        <TranslationPanel
          request={request}
          bookId={session.book_id ?? undefined}
          // A word tapped before keeps its saved meaning; any other word has its prepared one.
          preset={translations[request.key] ?? glossary[wordForm(request.surface)]}
          savedVocabularyId={translations[request.key]?.vocabulary_id}
          onSaved={(vocabularyId, result) => {
            // Words looked up while reading become today's words (and its practice).
            if (translations[request.key]) return;
            const entry = { ...result, vocabulary_id: vocabularyId, surface: request.surface, sentence: request.sentence };
            setTranslations((all) => ({ ...all, [request.key]: entry }));
            void mergeDailyTranslations(session.id, { [request.key]: entry }).catch(() => undefined);
          }}
          onClose={() => setRequest(null)}
        />
      )}
    </>
  );
}

function Steps({ status }: { status: "reading" | "practice" }) {
  const { t } = useT();
  const current = STEPS.indexOf(status);
  return (
    <ol className="flex gap-2 text-xs" data-testid="daily-steps">
      {STEPS.map((s, i) => (
        <li
          key={s}
          aria-current={i === current ? "step" : undefined}
          className={cn("flex-1 rounded-full border px-2 py-1 text-center", i === current ? "border-primary bg-primary text-primary-foreground" : i < current ? "border-primary/40 text-primary" : "text-muted-foreground")}
        >
          {i + 1}. {t(`daily.step.${s}`)}
        </li>
      ))}
    </ol>
  );
}

/** One paragraph with every word tappable (offsets in data attributes, like the reader). */
function DailyParagraph({ paragraph, index, classFor }: { paragraph: PassageParagraph; index: number; classFor: (start: number) => string | undefined }) {
  const tokens = useMemo(() => tokenize(paragraph.content.text), [paragraph.content.text]);
  const children = tokens.map((token) =>
    token.kind !== "word" ? token.text : (
      <span key={token.start} className={cn("w", classFor(token.start))} data-p={index} data-s={token.start} data-e={token.end}>
        {token.text}
      </span>
    ),
  );
  if (paragraph.content.type === "h") return <h2 dir="auto">{children}</h2>;
  if (paragraph.content.type === "quote") return <blockquote dir="auto">{children}</blockquote>;
  return <p dir="auto">{children}</p>;
}
