"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CalendarCheck, CheckCircle2, CircleCheck, ChevronLeft, ChevronRight, PartyPopper, Plus, Sparkles, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { progressFor } from "@/lib/books/types";
import { endMark, markKey } from "@/lib/daily/chunk";
import { buildDailyQuestions, mergeQuizResult, type DailyWord } from "@/lib/daily/practice";
import { createPassage, preparePassage, startAnotherPassage, usePreparation } from "@/lib/daily/prepare";
import {
  dailyKey, dailyWordsOf, glossaryOf, phraseRanges, phrasesOf, setDailyBook, mergeDailyTranslations, nextDate, openBookForDaily, readPassage, updateDailySession,
  useDailyState, useDailyTarget, wordForm,
  type DailyPracticeResult, type DailySession, type DailyTranslation, type PassageParagraph,
} from "@/lib/daily/session";
import { queryKeys, requireUserId, useBooks, useVocabularyIndex } from "@/lib/data/hooks";
import { buildVocabularyMatcher, findExpression, markedRangeForTap, tokenInMarkedRange } from "@/lib/text/lemma";
import { prepareDailyPractice, setPracticeBook, setPracticeReading } from "@/lib/daily/practice-prep";
import { useT } from "@/lib/i18n/context";
import { getDeviceId, writeLocalPosition } from "@/lib/reader/position";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { extractSentence } from "@/lib/text/sentence";
import { countWords, tokenize } from "@/lib/text/tokenize";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { TranslationPanel, type TranslationRequest } from "@/components/reader/translation-panel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label, NativeSelect } from "@/components/ui/input";
import { PracticeStations, useReadingProgress } from "@/components/practice/practice-hub";
import { EmptyState, ErrorState, Progress, Skeleton, Spinner } from "@/components/ui/misc";
import { DailyPractice } from "./daily-practice";

const STEPS = ["reading", "practice"] as const;
/** How far the text is scrolled on before an open translation closes by itself (any real scroll; not a jitter). */
const SCROLL_CLOSES_PX = 8;

export function DailyReading() {
  const { t } = useT();
  const state = useDailyState();
  const target = useDailyTarget();
  // "Quick quiz" from the practice page opens the day's quiz at once.
  // ?quiz=<reading id>: that reading's quiz (from the Practice page); ?quiz=1: the latest one.
  const quizParam = useSearchParams().get("quiz");
  const quiz = !!quizParam;
  const quizId = quizParam && quizParam !== "1" ? quizParam : null;
  const quizById = useQuery({
    queryKey: ["daily-quiz-session", quizId],
    enabled: !!quizId,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().from("daily_sessions").select("*").eq("id", quizId!).maybeSingle();
      if (error) throw error;
      return (data as unknown as DailySession | null) ?? null;
    },
  });

  if (state.isLoading || target.isLoading || (quizId && quizById.isLoading)) return <Skeleton className="h-64" />;
  if (state.isError || !state.data) return <ErrorState message={t("common.error")} onRetry={() => state.refetch()} retryLabel={t("common.retry")} />;
  const { session, previous, today, book_id, focus } = state.data;
  const goal = target.data ?? 200;
  // The quiz of the latest passage with words (e.g. yesterday's, before today's is read).
  const quizSession = quizById.data
    ?? (quiz && !quizId && focus && (!session || session.status === "marking" || session.status === "reading") ? focus : null);
  return (
    <div className="space-y-4" data-testid="daily-reading">
      <PageHeader title={t("daily.title")} subtitle={t("daily.subtitle", { n: goal.toLocaleString() })} />
      <BookPicker bookId={book_id} />
      {quizSession
        ? <SessionView key={`quiz:${quizSession.id}`} session={quizSession} previous={null} today={today} target={goal} startQuiz />
        : session
          ? <TodaysReadings latest={session} previous={previous} today={today} target={goal} startQuiz={quiz} />
          : <StartScreen today={today} previous={previous} target={goal} bookId={book_id} />}
    </div>
  );
}

/** A reading's practice progress on its button: the percentage, or a check when it is all done. */
function ReadingPercent({ session }: { session: DailySession }) {
  const progress = useReadingProgress(session.status === "done" || session.status === "practice" ? session : null);
  if (!progress) return session.status === "done" ? <CircleCheck className="size-4" /> : null;
  return progress.percent === 100
    ? <CircleCheck className="size-4" data-testid="reading-tab-done" />
    : <span className="rounded-full bg-background/25 px-1.5 text-xs tabular-nums" data-testid="reading-tab-percent">{progress.percent}%</span>;
}

/** Today's readings of the book (more than one after "another daily reading"): each can be opened. */
function TodaysReadings({ latest, previous, today, target, startQuiz }: {
  latest: DailySession; previous: DailySession | null; today: string; target: number; startQuiz: boolean;
}) {
  const { t, locale } = useT();
  // Every reading of this book so far (up to today's latest), oldest first: for the arrows.
  const list = useQuery({
    queryKey: ["daily-today", latest.book_id, latest.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from("daily_sessions").select("id, session_date, seq, status")
        .eq("book_id", latest.book_id!).lte("session_date", today)
        .order("session_date").order("seq");
      if (error) throw error;
      return (data ?? []) as { id: string; session_date: string; seq: number; status: string }[];
    },
  });
  const all = list.data ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const shownId = picked && all.some((r) => r.id === picked) ? picked : latest.id;
  const index = all.findIndex((r) => r.id === shownId);
  const prevId = index > 0 ? all[index - 1].id : null;
  const nextId = index >= 0 && index < all.length - 1 ? all[index + 1].id : null;
  // A reading other than the latest (and the one before it, its reminder) is read in full.
  const other = useQuery({
    queryKey: ["daily-session", shownId],
    enabled: shownId !== latest.id,
    queryFn: () => fetchSession(shownId),
  });
  const before = useQuery({
    queryKey: ["daily-session", prevId],
    enabled: shownId !== latest.id && !!prevId,
    queryFn: () => fetchSession(prevId!),
  });
  const todays = all.filter((r) => r.session_date === today);
  const shown = shownId === latest.id ? latest : other.data;
  const meta = all[index];
  const label = meta
    ? `${new Date(`${meta.session_date}T12:00:00`).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", { weekday: "short", day: "numeric", month: "numeric" })}${meta.seq > 1 || todays.length > 1 && meta.session_date === today ? ` · ${t("daily.readingN", { n: meta.seq })}` : ""}`
    : "";
  return (
    <>
      {all.length > 1 && (
        // Left: the reading before; right: the next one (as asked, whatever the text direction).
        <div className="flex items-center gap-2" dir="ltr" data-testid="reading-nav">
          <Button size="icon" variant="outline" disabled={!prevId} onClick={() => setPicked(prevId)} aria-label={t("daily.prevReading")} data-testid="reading-prev">
            <ChevronLeft />
          </Button>
          <p className="flex-1 text-center text-sm font-medium" dir="auto" data-testid="reading-label">
            {label}
            {shownId !== latest.id && <span className="block text-xs font-normal text-muted-foreground">{t("daily.olderReading")}</span>}
          </p>
          <Button size="icon" variant="outline" disabled={!nextId} onClick={() => setPicked(nextId)} aria-label={t("daily.nextReading")} data-testid="reading-next">
            <ChevronRight />
          </Button>
        </div>
      )}
      {todays.length > 1 && (
        <div className="flex gap-2 overflow-x-auto" role="group" data-testid="today-readings">
          {todays.map((r) => (
            <Button key={r.id} size="sm" variant={r.id === shownId ? "default" : "outline"} aria-pressed={r.id === shownId} onClick={() => setPicked(r.id)}>
              {t("daily.readingN", { n: r.seq ?? 1 })}
              <TodayReadingPercent id={r.id} latest={latest} />
            </Button>
          ))}
        </div>
      )}
      {!shown ? (
        other.isError ? <ErrorState message={t("common.error")} onRetry={() => other.refetch()} retryLabel={t("common.retry")} /> : <Skeleton className="h-96" />
      ) : (
        <SessionView
          key={shown.id}
          session={shown}
          previous={shown.id === latest.id ? previous : before.data ?? null}
          today={today}
          target={target}
          startQuiz={startQuiz && shown.id === latest.id}
          isLatest={shown.id === latest.id}
        />
      )}
    </>
  );
}

async function fetchSession(id: string): Promise<DailySession> {
  const { data, error } = await getSupabaseBrowserClient().from("daily_sessions").select("*").eq("id", id).single();
  if (error) throw error;
  return data as unknown as DailySession;
}

/** A reading of today on its tab: the latest from the daily state, the others read by id. */
function TodayReadingPercent({ id, latest }: { id: string; latest: DailySession }) {
  const other = useQuery({ queryKey: ["daily-session", id], enabled: id !== latest.id, queryFn: () => fetchSession(id) });
  const session = id === latest.id ? latest : other.data;
  return session ? <ReadingPercent session={session} /> : null;
}

/** The daily book: each book has its own daily passages and practice. */
function BookPicker({ bookId }: { bookId: string | null }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: books } = useBooks();
  const [busy, setBusy] = useState(false);
  const readable = (books ?? []).filter((b) => b.text_status !== "scanned");
  if (readable.length < 2 || !bookId) return null;

  async function choose(id: string) {
    setBusy(true);
    try {
      await setDailyBook(id);
      await queryClient.invalidateQueries({ queryKey: dailyKey });
      queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <Label htmlFor="daily-book">{t("daily.chooseBook")}</Label>
      <NativeSelect id="daily-book" value={bookId} disabled={busy} onChange={(e) => void choose(e.target.value)} data-testid="daily-book">
        {readable.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
      </NativeSelect>
      <p className="text-xs text-muted-foreground">{t("daily.bookHint")}</p>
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
function StartScreen({ today, previous, target, bookId }: { today: string; previous: DailySession | null; target: number; bookId: string | null }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const books = useBooks();
  const book = books.data?.find((b) => b.id === bookId);
  const [busy, setBusy] = useState(false);

  async function start() {
    if (!book) return;
    setBusy(true);
    try {
      const created = await createPassage({ bookId: book.id, date: today, start: "position", target });
      if (!created) {
        // Either the book is finished, or the passage was just made elsewhere.
        const { data } = await getSupabaseBrowserClient().from("daily_sessions").select("id").eq("session_date", today).eq("book_id", book.id).limit(1).maybeSingle();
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
      {books.isLoading ? (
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
function useUpcoming(today: string, bookId: string | null) {
  return useQuery({
    queryKey: ["daily-upcoming", today, bookId],
    enabled: !!bookId,
    queryFn: async () => {
      const { data } = await getSupabaseBrowserClient()
        .from("daily_sessions").select("*").gt("session_date", today).eq("book_id", bookId!).order("session_date").limit(1).maybeSingle();
      return (data as unknown as DailySession | null) ?? null;
    },
  });
}

function SessionView({ session, previous, today, target, startQuiz = false, isLatest = true }: {
  session: DailySession; previous: DailySession | null; today: string; target: number; startQuiz?: boolean;
  /** An earlier reading (from the arrows): no "another reading", no tomorrow's status. */
  isLatest?: boolean;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const passage = usePassage(session);
  const prep = usePreparation(session.id);
  const upcoming = useUpcoming(today, session.book_id);
  const upcomingPrep = usePreparation(upcoming.data?.id);
  const [translations, setTranslations] = useState<Record<string, DailyTranslation>>(session.translations ?? {});
  /**
   * para/start: where the tap is (to widen it to an expression). preset: a meaning already known
   * for exactly this text; noGloss: the word's prepared meaning belongs to an expression that is not here.
   */
  const [request, setRequest] = useState<(TranslationRequest & { key: string; para: number; start: number; end: number; preset?: DailyTranslation; noGloss?: boolean }) | null>(null);
  // Reading on (scrolling the text) closes the translation; a tap on the word opens it again.
  const requestOpen = !!request;
  useEffect(() => {
    if (!requestOpen) return;
    const startY = window.scrollY;
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > SCROLL_CLOSES_PX) setRequest(null);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [requestOpen, request?.key]);
  const [busy, setBusy] = useState(false);
  const [practising, setPractising] = useState(startQuiz);
  const status = session.status;
  const preparing = status === "marking";

  // Still being prepared (e.g. the app was closed meanwhile): continue here. Safe to call twice.
  useEffect(() => {
    if (preparing) void preparePassage(session).catch(() => undefined);
  }, [preparing, session]);

  /** Every word's prepared meaning: stored ones, plus those arriving right now. */
  const glossary = useMemo(() => ({ ...glossaryOf(translations), ...prep?.glossary }), [translations, prep?.glossary]);
  /** Multi-word expressions ("lay down"): a tap on any of their words shows the whole expression. */
  const phrases = useMemo(() => phrasesOf(prep?.phrases ?? session.phrases), [prep?.phrases, session.phrases]);
  const phraseList = useMemo(() => Object.keys(phrases), [phrases]);
  const { data: vocabIndex } = useVocabularyIndex();
  const matcher = useMemo(() => (vocabIndex ? buildVocabularyMatcher(vocabIndex) : null), [vocabIndex]);
  /** Today's words: the ones tapped while reading (saved to the vocabulary). */
  const words: DailyWord[] = useMemo(() => dailyWordsOf({ translations }), [translations]);
  const fullQuiz = useMemo(() => buildDailyQuestions(words, session.id).length, [words, session.id]);
  // The questions still to get right (none: the whole quiz). Fixed when a round starts.
  // The quiz result is kept here too, so the screen shows the new score at once.
  const [practice, setPractice] = useState<DailyPracticeResult | null>(session.practice);
  const pendingMissed = practice?.missed?.length && practice.total === fullQuiz ? practice.missed : undefined;
  const [quizOnly, setQuizOnly] = useState<string[] | undefined>(startQuiz ? pendingMissed : undefined);
  const startQuizRound = () => {
    setQuizOnly(pendingMissed);
    setPractising(true);
  };

  function onTap(event: React.MouseEvent) {
    const span = (event.target as HTMLElement).closest<HTMLElement>(".w");
    if (!span || !passage.data) return;
    const p = passage.data.paragraphs[Number(span.dataset.p)];
    const inPhrase = span.dataset.ps !== undefined;
    const start = Number(inPhrase ? span.dataset.ps : span.dataset.s);
    const end = Number(inPhrase ? span.dataset.pe : span.dataset.e);
    if (!p) return;
    // A tap on a word of an expression already translated today ("hang" of "hang out")
    // reopens — and marks — the whole expression, not only the tapped word.
    if (!inPhrase) {
      const tappedStart = Number(span.dataset.s);
      const tappedEnd = Number(span.dataset.e);
      for (const [savedKey, entry] of Object.entries(translations)) {
        if (!entry.surface || countWords(entry.surface) <= 1 || countWords(entry.lemma) <= 1) continue;
        const [sec, blk, from] = savedKey.split(":").map(Number);
        if (sec !== p.section || blk !== p.block) continue;
        const to = from + entry.surface.length;
        if (tappedStart >= from && tappedEnd <= to && p.content.text.slice(from, to) === entry.surface) {
          openAt(Number(span.dataset.p), from, to);
          return;
        }
      }
    }
    const key = markKey({ section: p.section, block: p.block, start });
    // "dry" whose prepared meaning is "dry goods": the whole expression when it is here,
    // otherwise the word is translated afresh (that meaning is not this word's).
    const gloss = !inPhrase && !translations[key] ? glossary[wordForm(p.content.text.slice(start, end))] : undefined;
    if (gloss && countWords(gloss.lemma) > 1) {
      const found = findExpression(p.content.text, start, gloss.lemma);
      if (found) openAt(Number(span.dataset.p), found.start, found.end, gloss);
      else openAt(Number(span.dataset.p), start, end, undefined, true);
      return;
    }
    openAt(Number(span.dataset.p), start, end);
  }

  function openAt(para: number, start: number, end: number, preset?: DailyTranslation, noGloss?: boolean) {
    const p = passage.data?.paragraphs[para];
    if (!p) return;
    const text = p.content.text;
    const ctx = extractSentence(text, start, end);
    setRequest({
      key: markKey({ section: p.section, block: p.block, start }),
      para,
      start,
      end,
      preset,
      noGloss,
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
      await updateDailySession(session.id, { status: "done" });
      queryClient.invalidateQueries({ queryKey: ["daily-today"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: queryKeys.book(session.book_id) });

      // In the background: first every exercise of today's words (so the stations open at
      // once), then tomorrow's passage, starting with the next paragraph.
      setPracticeBook(session.book_id);
      setPracticeReading(session.id);
      queryClient.invalidateQueries({ queryKey: ["practice-sessions"] });
      const bookId = session.book_id;
      const tomorrow = nextDate(today);
      void (words.length ? prepareDailyPractice(session) : Promise.resolve())
        .then(() => queryClient.invalidateQueries({ queryKey: ["focus-progress"] }))
        .then(() => createPassage({ bookId, date: tomorrow, start: { section: session.end_loc.section, block: session.end_loc.block + 1 }, target }))
        .then(async (next) => {
          await queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
          if (next) await preparePassage(next);
          await queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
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

  /**
   * Another daily reading today: the book's next passage (tomorrow's, usually already prepared)
   * becomes today's next reading, and a new passage for tomorrow is made after it.
   */
  async function startAnother() {
    // Not practised yet: make sure it is on purpose (the practice stays available anyway).
    const practised = !!practice?.total && !practice.missed?.length;
    if (words.length > 0 && !practised && !window.confirm(t("daily.anotherConfirm"))) return;
    setBusy(true);
    try {
      const next = await startAnotherPassage(session, today, target);
      if (!next) {
        toast.info(t("daily.bookFinished"));
        return;
      }
      const bookId = next.book_id!;
      await queryClient.invalidateQueries({ queryKey: dailyKey });
      queryClient.invalidateQueries({ queryKey: ["daily-today"] });
      queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
      window.scrollTo({ top: 0, behavior: "smooth" });
      void createPassage({ bookId, date: nextDate(today), start: { section: next.end_loc.section, block: next.end_loc.block + 1 }, target })
        .then(async (made) => {
          await queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
          if (made) await preparePassage(made);
          await queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
        })
        .catch(() => undefined);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  /** Started another reading by mistake (nothing tapped yet): it goes back to being tomorrow's. */
  async function undoAnother() {
    if (!session.book_id) return;
    setBusy(true);
    try {
      const db = getSupabaseBrowserClient();
      // The passage made for tomorrow after this one is dropped; this one is tomorrow's again.
      const removed = await db.from("daily_sessions").delete().gt("session_date", today).eq("book_id", session.book_id);
      if (removed.error) throw removed.error;
      const moved = await db.from("daily_sessions").update({ session_date: nextDate(today), seq: 1 }).eq("id", session.id);
      if (moved.error) throw moved.error;
      await queryClient.invalidateQueries({ queryKey: dailyKey });
      queryClient.invalidateQueries({ queryKey: ["daily-today"] });
      queryClient.invalidateQueries({ queryKey: ["daily-upcoming"] });
      queryClient.invalidateQueries({ queryKey: ["practice-sessions"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  /**
   * The quiz continues where it was left: after a round with mistakes, the next round asks only
   * the questions missed, until every question was answered right (100%).
   */
  async function finishPractice(result: { correct: number; total: number; missed: string[] }) {
    if (result.total) {
      const next = mergeQuizResult(practice, result, fullQuiz, !!quizOnly);
      setPractice(next);
      try {
        await updateDailySession(session.id, { practice: next });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t("common.error"));
      }
      queryClient.invalidateQueries({ queryKey: ["practice-sessions"] });
      queryClient.invalidateQueries({ queryKey: ["daily-today"] });
      queryClient.invalidateQueries({ queryKey: ["daily-quiz-session", session.id] });
      queryClient.invalidateQueries({ queryKey: ["daily-session", session.id] });
    }
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    await queryClient.invalidateQueries({ queryKey: dailyKey });
    setPractising(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }


  const tomorrowStatus = upcoming.data
    ? upcoming.data.status !== "marking" || upcomingPrep?.ready
      ? <p className="flex items-center gap-1.5 text-sm text-success" data-testid="tomorrow-ready"><CircleCheck className="size-4" /> {t("daily.tomorrowReady")}</p>
      : <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="tomorrow-preparing"><Spinner className="size-4" /> {t("daily.tomorrowPreparing", { done: upcomingPrep?.done ?? 0, total: upcomingPrep?.total || "…" })}</p>
    : null;

  if (passage.isLoading) return <Skeleton className="h-96" />;
  if (passage.isError || !passage.data) return <ErrorState message={t("daily.loadError")} onRetry={() => passage.refetch()} retryLabel={t("common.retry")} />;

  if (practising) {
    return (
      <>
        <Steps status="practice" />
        <DailyPractice words={words} seed={session.id} only={quizOnly} onDone={finishPractice} />
        <Button variant="link" className="w-full text-muted-foreground" onClick={() => setPractising(false)} data-testid="skip-practice">
          {t("common.back")}
        </Button>
      </>
    );
  }

  // After reading: every practice station at once, about the words tapped today (also later, from Practice).
  if (status === "practice" || status === "done") {
    return (
      <>
        <Card className="space-y-2 p-5 text-center" data-testid="daily-done">
          <PartyPopper className="mx-auto size-10 text-primary" />
          <p className="text-lg font-semibold">{t("daily.doneTitle")}</p>
          <p className="text-sm text-muted-foreground">
            {t("daily.doneStats", { words: session.word_count.toLocaleString(), n: words.length })}
            {practice?.total ? ` · ${t("daily.practiceScore", { correct: practice.correct, total: practice.total })}` : ""}
          </p>
          {isLatest && (
            <>
              <div className="flex justify-center">{tomorrowStatus}</div>
              <Button className="mt-2 w-full" size="lg" onClick={startAnother} disabled={busy} data-testid="daily-another">
                {busy ? <Spinner /> : <Plus />} {t("daily.another")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("daily.anotherHint")}</p>
            </>
          )}
        </Card>
        {words.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-semibold">{t("daily.stationsTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("daily.stationsHint")}</p>
            <PracticeStations focus={{ ...session, translations, practice }} onQuiz={startQuizRound} />
          </section>
        )}
        {session.summary_he && (
          <Card className="p-4" data-testid="today-summary">
            <p className="mb-1 text-sm font-semibold">{t("daily.summaryTitle")}</p>
            <p dir="rtl" lang="he" className="font-hebrew leading-relaxed">{session.summary_he}</p>
            <p className="mt-2 text-xs text-muted-foreground">{t("daily.summaryTomorrow")}</p>
          </Card>
        )}
        {session.book_id && <Button asChild variant="outline" className="w-full"><Link href={`/read/${session.book_id}`}><BookOpen /> {t("daily.readMore")}</Link></Button>}
      </>
    );
  }

  const ready = !preparing || prep?.ready;
  return (
    <>
      <Steps status="reading" />
      {(session.seq ?? 1) > 1 && session.session_date === today && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-primary" data-testid="daily-seq">{t("daily.anotherTitle", { n: session.seq! })}</p>
          {words.length === 0 && (
            <Button size="sm" variant="ghost" onClick={undoAnother} disabled={busy} data-testid="daily-undo-another">
              <Undo2 /> {t("daily.undoAnother")}
            </Button>
          )}
        </div>
      )}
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
              phrases={phraseList}
              matcher={matcher}
              classFor={(start, tokenStart, tokenEnd) => {
                const key = markKey({ section: p.section, block: p.block, start });
                // The whole selection is marked as pressed: every word of an expression
                // the tap resolved to, not only the word (or start) that was tapped.
                const active = request?.para === i && tokenInMarkedRange(tokenStart, tokenEnd, request);
                return cn(translations[key] && "saved", active && "active");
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
          preset={translations[request.key] ?? request.preset ?? phrases[request.surface.replace(/\s+/g, " ").toLowerCase()] ?? (request.noGloss ? undefined : glossary[wordForm(request.surface)])}
          autoSave
          savedVocabularyId={translations[request.key]?.vocabulary_id}
          onExpression={(result) => {
            // A word the AI found to be part of an expression: the whole expression is taken.
            const p = passage.data?.paragraphs[request.para];
            const found = p ? markedRangeForTap(p.content.text, { start: request.start, end: request.end }, result.lemma) : null;
            if (!found || (found.start === request.start && found.end === request.end) || translations[markKey({ section: p!.section, block: p!.block, start: found.start })]) return false;
            openAt(request.para, found.start, found.end, result);
            return true;
          }}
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
function DailyParagraph({ paragraph, index, phrases, classFor, matcher }: {
  paragraph: PassageParagraph;
  index: number;
  phrases: string[];
  /** Saved vocabulary: every occurrence of a saved word is coloured, not only the one tapped. */
  matcher: ReturnType<typeof buildVocabularyMatcher> | null;
  /** Classes for a word: its key starts at the first offset; the token's own offsets are the rest. */
  classFor: (start: number, tokenStart: number, tokenEnd: number) => string | undefined;
}) {
  const text = paragraph.content.text;
  const tokens = useMemo(() => tokenize(text), [text]);
  const ranges = useMemo(() => phraseRanges(text, phrases), [text, phrases]);
  const saved = useMemo(() => (matcher ? matcher.matchTokens(tokens) : new Map<number, string>()), [matcher, tokens]);
  const children = tokens.map((token) => {
    if (token.kind !== "word") return token.text;
    // A word of an expression stands for the whole expression (its key is where it starts).
    const range = ranges.find((r) => token.start >= r.start && token.end <= r.end);
    return (
      <span
        key={token.start}
        className={cn("w", range && "ph", saved.has(token.index) && "saved", classFor(range ? range.start : token.start, token.start, token.end))}
        data-p={index}
        data-s={token.start}
        data-e={token.end}
        data-ps={range?.start}
        data-pe={range?.end}
      >
        {token.text}
      </span>
    );
  });
  if (paragraph.content.type === "h") return <h2 dir="auto">{children}</h2>;
  if (paragraph.content.type === "quote") return <blockquote dir="auto">{children}</blockquote>;
  return <p dir="auto">{children}</p>;
}
