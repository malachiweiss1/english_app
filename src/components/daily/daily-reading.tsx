"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CalendarCheck, CheckCircle2, Languages, PartyPopper, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { TranslationResult } from "@/lib/ai/schemas";
import { progressFor, type Block } from "@/lib/books/types";
import { buildChunk, endMark, markKey, startParagraph, type ParagraphRef } from "@/lib/daily/chunk";
import type { DailyWord } from "@/lib/daily/practice";
import {
  dailyKey, openBookForDaily, updateDailySession, useDailyState, useDailyTarget,
  type DailyMark, type DailySession, type DailyTranslation,
} from "@/lib/daily/session";
import { apiFetch, ApiError, queryKeys, requireUserId, useDashboard } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { getDeviceId, writeLocalPosition } from "@/lib/reader/position";
import { rememberTranslation } from "@/lib/reader/translation-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { extractSentence } from "@/lib/text/sentence";
import { tokenize } from "@/lib/text/tokenize";
import { saveWord } from "@/lib/vocabulary/save";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { aiErrorMessage, TranslationPanel, type TranslationRequest } from "@/components/reader/translation-panel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton, Spinner } from "@/components/ui/misc";
import { DailyPractice } from "./daily-practice";

interface Paragraph extends ParagraphRef {
  content: Block;
  chapter?: string;
}

const STEPS = ["marking", "reading", "practice"] as const;

export function DailyReading() {
  const { t } = useT();
  const state = useDailyState();
  const target = useDailyTarget();

  if (state.isLoading || target.isLoading) return <Skeleton className="h-64" />;
  if (state.isError || !state.data) return <ErrorState message={t("common.error")} onRetry={() => state.refetch()} retryLabel={t("common.retry")} />;
  const { session, previous, today } = state.data;
  return (
    <div className="space-y-4" data-testid="daily-reading">
      <PageHeader title={t("daily.title")} subtitle={t("daily.subtitle", { n: (target.data ?? 200).toLocaleString() })} />
      {session ? <SessionView key={session.id} session={session} previous={previous} /> : <StartScreen today={today} previous={previous} target={target.data ?? 200} />}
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
      const opened = await openBookForDaily(book.id);
      try {
        const location = opened.position?.location ?? null;
        const blocks = location ? (await opened.doc.getSection(location.section)).blocks : undefined;
        const chunk = await buildChunk((i) => opened.doc.getSection(i), opened.doc.sectionCount, startParagraph(location, blocks), target);
        if (!chunk) {
          toast.info(t("daily.bookFinished"));
          return;
        }
        const { error } = await getSupabaseBrowserClient().from("daily_sessions").insert({
          session_date: today,
          book_id: opened.id,
          book_title: opened.title,
          start_loc: chunk.start as never,
          end_loc: chunk.end as never,
          word_count: chunk.words,
        });
        // Another device started today's session first: use that one.
        if (error && error.code !== "23505") throw error;
      } finally {
        opened.doc.destroy();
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

/** The passage's paragraphs, from the first to the last paragraph of the session. */
function usePassage(session: DailySession) {
  return useQuery({
    queryKey: ["daily-passage", session.id],
    staleTime: Infinity,
    queryFn: async () => {
      if (!session.book_id) throw new Error("book");
      const opened = await openBookForDaily(session.book_id);
      try {
        const { start_loc: start, end_loc: end } = session;
        const paragraphs: Paragraph[] = [];
        const lastBlocks: Record<number, Block[]> = {};
        for (let s = start.section; s <= end.section && s < opened.doc.sectionCount; s++) {
          const section = await opened.doc.getSection(s);
          lastBlocks[s] = section.blocks;
          const chapter = [...opened.doc.toc].reverse().find((e) => e.section <= s)?.title ?? section.title;
          section.blocks.forEach((content, block) => {
            if (s === start.section && block < start.block) return;
            if (s === end.section && block > end.block) return;
            if (content.text.trim()) paragraphs.push({ section: s, block, content, chapter });
          });
        }
        const mark = endMark(end, lastBlocks[end.section] ?? []);
        const progress = progressFor(opened.doc.weights, mark.section, mark.offset);
        return { paragraphs, mark, progress, previousProgress: opened.position?.progress ?? 0 };
      } finally {
        opened.doc.destroy();
      }
    },
  });
}

function SessionView({ session, previous }: { session: DailySession; previous: DailySession | null }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const passage = usePassage(session);
  const [marks, setMarks] = useState<DailyMark[]>(session.marks ?? []);
  const [translations, setTranslations] = useState<Record<string, DailyTranslation>>(session.translations ?? {});
  const [request, setRequest] = useState<(TranslationRequest & { key: string }) | null>(null);
  const [busy, setBusy] = useState<null | "translating" | "saving" | "finishing">(null);
  const [practising, setPractising] = useState(false);
  const status = session.status;

  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: dailyKey }), [queryClient]);

  // Marks are saved as they change (a little later), so another device or a reload keeps them.
  const marksRef = useRef(marks);
  const dirty = useRef(false);
  useEffect(() => {
    marksRef.current = marks;
    if (!dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      void updateDailySession(session.id, { marks: marksRef.current }).catch(() => undefined);
    }, 700);
    return () => clearTimeout(timer);
  }, [marks, session.id]);

  const markedKeys = useMemo(() => new Set(marks.map(markKey)), [marks]);

  function wordAt(p: Paragraph, start: number, end: number) {
    const text = p.content.text;
    const ctx = extractSentence(text, start, end);
    return { surface: text.slice(start, end), sentence: ctx.sentence, before: ctx.before };
  }

  function onTap(event: React.MouseEvent) {
    const span = (event.target as HTMLElement).closest<HTMLElement>(".w");
    if (!span || !passage.data) return;
    const p = passage.data.paragraphs[Number(span.dataset.p)];
    const start = Number(span.dataset.s);
    const end = Number(span.dataset.e);
    if (!p) return;
    const key = markKey({ section: p.section, block: p.block, start });
    if (status === "marking") {
      dirty.current = true;
      setMarks((list) =>
        list.some((m) => markKey(m) === key)
          ? list.filter((m) => markKey(m) !== key)
          : [...list, { section: p.section, block: p.block, start, end, ...wordAt(p, start, end) }],
      );
      return;
    }
    const w = wordAt(p, start, end);
    setRequest({
      key,
      surface: w.surface,
      sentence: w.sentence,
      before: w.before,
      chapterLabel: p.chapter,
      location: { section: p.section, block: p.block, offset: start },
    });
  }

  /** "Done choosing": every marked word translated in one go, saved, and the passage summarised. */
  async function prepare() {
    if (!passage.data) return;
    setBusy("translating");
    try {
      const list = marks;
      const text = passage.data.paragraphs.map((p) => p.content.text).join("\n\n");
      const body = {
        words: list.map((m) => ({ surface: m.surface, sentence: m.sentence })),
        passage: session.summary_he ? undefined : text,
        bookTitle: session.book_title ?? undefined,
      };
      type Prepared = { translations: (TranslationResult | null)[]; summary_he: string | null };
      // A dropped connection (common on phones during a longer wait) is tried once more:
      // words already translated come back from the cache, so only the rest asks the AI.
      const call = () => apiFetch<Prepared>("/api/daily/prepare", body);
      const res: Prepared = list.length || !session.summary_he
        ? await call().catch((e) => (e instanceof ApiError && e.code === "network" ? call() : Promise.reject(e)))
        : { translations: [], summary_he: null };
      const missed = list.filter((_, i) => !res.translations[i]).length;
      if (missed) toast.warning(t("daily.someMissed", { n: missed }));

      setBusy("saving");
      const next: Record<string, DailyTranslation> = { ...translations };
      const pending = list.map((m, i) => ({ m, r: res.translations[i] })).filter((x): x is { m: DailyMark; r: TranslationResult } => !!x.r);
      // A few at a time: quick, without flooding the connection.
      for (let i = 0; i < pending.length; i += 4) {
        await Promise.all(pending.slice(i, i + 4).map(async ({ m, r }) => {
          rememberTranslation(m.surface, m.sentence, { result: r, source: "cache" });
          const saved = await saveWord({
            surface: m.surface, translation: r, sentence: m.sentence, bookId: session.book_id,
            chapterLabel: passage.data?.paragraphs.find((p) => p.section === m.section)?.chapter,
            location: { section: m.section, block: m.block, offset: m.start },
          }).catch(() => null);
          next[markKey(m)] = { ...r, vocabulary_id: saved?.vocabularyId, surface: m.surface, sentence: m.sentence };
        }));
      }
      setTranslations(next);
      await updateDailySession(session.id, {
        marks: list,
        translations: next,
        status: "reading",
        ...(res.summary_he ? { summary_he: res.summary_he } : {}),
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.vocabularyIndex });
      queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      await refresh();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      toast.error(aiErrorMessage(t, e));
    } finally {
      setBusy(null);
    }
  }

  /** "Finished reading": the book's mark moves to the end of the passage and the words count for today. */
  async function finishReading() {
    if (!passage.data || !session.book_id) return;
    setBusy("finishing");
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
      await updateDailySession(session.id, { status: Object.keys(translations).length ? "practice" : "done" });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: queryKeys.book(session.book_id) });
      await refresh();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  }

  async function finishPractice(result: { correct: number; total: number }) {
    if (status === "done") {
      setPractising(false);
      return;
    }
    await updateDailySession(session.id, { status: "done", practice: result }).catch(() => undefined);
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    await refresh();
    setPractising(false);
  }

  const words: DailyWord[] = useMemo(
    () => Object.entries(translations)
      .filter(([, r]) => r.surface && r.sentence)
      .map(([key, r]) => ({ key, surface: r.surface!, sentence: r.sentence!, lemma: r.lemma, translation_he: r.translation_he, vocabulary_id: r.vocabulary_id })),
    [translations],
  );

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

  const marking = status === "marking";
  return (
    <>
      <Steps status={status} />
      {marking && <PreviousSummary previous={previous} />}
      <Card className={cn("p-3 text-sm", marking ? "bg-accent/50" : "bg-muted/50")}>
        {marking ? t("daily.markHint") : t("daily.readHint")}
      </Card>

      <div className="reader-surface rounded-xl border px-4 py-5">
        <div className="reader-text font-serif text-[1.15rem] leading-[1.75]" onClick={onTap} data-testid="daily-text" lang="en">
          {passage.data.paragraphs.map((p, i) => (
            <DailyParagraph
              key={`${p.section}:${p.block}`}
              index={i}
              paragraph={p}
              classFor={(start) => {
                const key = markKey({ section: p.section, block: p.block, start });
                if (marking) return markedKeys.has(key) ? "picked" : undefined;
                return cn(translations[key] && "saved", request?.key === key && "active");
              }}
            />
          ))}
        </div>
      </div>

      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
        {marking ? (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-sm" data-testid="marked-count">{t("daily.marked", { n: marks.length })}</p>
            <Button onClick={prepare} disabled={!!busy} data-testid="daily-translate">
              {busy ? <Spinner /> : <Languages />}
              {busy === "translating" ? t("daily.translating", { n: marks.length }) : busy === "saving" ? t("daily.saving") : marks.length ? t("daily.translateNow") : t("daily.noWords")}
            </Button>
          </div>
        ) : (
          <Button className="w-full" size="lg" onClick={finishReading} disabled={!!busy} data-testid="daily-finish-reading">
            {busy ? <Spinner /> : <CheckCircle2 />} {t("daily.finishedReading")}
          </Button>
        )}
      </div>

      {request && (
        <TranslationPanel
          request={request}
          bookId={session.book_id ?? undefined}
          preset={translations[request.key]}
          savedVocabularyId={translations[request.key]?.vocabulary_id}
          onSaved={(vocabularyId, result) => {
            // Words looked up while reading join today's words (and its practice).
            if (translations[request.key]) return;
            const next = { ...translations, [request.key]: { ...result, vocabulary_id: vocabularyId, surface: request.surface, sentence: request.sentence } };
            setTranslations(next);
            void updateDailySession(session.id, { translations: next }).catch(() => undefined);
          }}
          onClose={() => setRequest(null)}
        />
      )}
    </>
  );
}

function Steps({ status }: { status: DailySession["status"] }) {
  const { t } = useT();
  const current = STEPS.indexOf(status as (typeof STEPS)[number]);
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
function DailyParagraph({ paragraph, index, classFor }: { paragraph: Paragraph; index: number; classFor: (start: number) => string | undefined }) {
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
