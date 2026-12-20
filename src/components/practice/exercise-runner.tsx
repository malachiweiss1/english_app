"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, ChevronsDown, ChevronsUp, Lightbulb, RotateCcw, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { ExercisePrompt, ExerciseType } from "@/lib/ai/schemas";
import { apiFetch, queryKeys, useBooks } from "@/lib/data/hooks";
import { getReadPassage } from "@/lib/books/passage";
import { loadSessionText } from "@/lib/daily/session";
import { usePracticeFocus } from "@/lib/daily/practice-prep";
import { useT } from "@/lib/i18n/context";
import { textDir } from "@/lib/text/direction";
import { quoted } from "@/lib/text/quote";
import { compareWords } from "@/lib/text/diff";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge, EmptyState, ErrorState, Progress, Spinner } from "@/components/ui/misc";
import { aiErrorMessage } from "@/components/reader/translation-panel";
import { TappableEnglish, TappableHost } from "./tappable-english";
import { speak, canSpeak } from "@/lib/reader/speech";

interface ClientExercise {
  id: string;
  type: ExerciseType;
  difficulty: number;
  prompt: ExercisePrompt;
  source_book_id: string | null;
  reused: boolean;
}

interface Feedback {
  explanation?: string;
  explanation_he?: string;
  corrected?: string;
  alternatives?: string[];
  criteria?: Record<string, number>;
  mistakes?: { category: string; description: string; wrong: string; correct: string }[];
  strengths?: string[];
  solution?: Record<string, unknown>;
}

interface SubmitResult {
  attemptId: string;
  score: number;
  isCorrect: boolean;
  evaluatedBy: "ai" | "local";
  feedback: Feedback;
}

const NEEDS_BOOK: ExerciseType[] = ["reading_comprehension"];
const MIN_PASSAGE_CHARS = 400;

export function ExerciseRunner({ type }: { type: ExerciseType }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: books } = useBooks();
  const startedBooks = React.useMemo(
    () => (books ?? []).filter((b) => Number(b.reading_positions?.progress ?? 0) > 0 && b.text_status !== "scanned"),
    [books],
  );
  // Practice follows the daily reading: its words, and its book by default.
  // Practice is about the chosen book's last daily reading: its words, and its passage.
  const practice = usePracticeFocus();
  const focus = practice.focus;
  const dailyBook = startedBooks.find((b) => b.id === practice.bookId);
  const sessionText = React.useRef<{ id: string; text: string } | null>(null);
  const [bookId, setBookId] = React.useState<string>("");
  const effectiveBookId = bookId || dailyBook?.id || startedBooks[0]?.id || "";
  const needsBook = NEEDS_BOOK.includes(type);

  const [exercise, setExercise] = React.useState<ClientExercise | null>(null);
  const [answer, setAnswer] = React.useState("");
  const [result, setResult] = React.useState<SubmitResult | null>(null);
  const [showHint, setShowHint] = React.useState(false);
  const [noPassage, setNoPassage] = React.useState(false);
  const served = React.useRef<string[]>([]);
  const solvedHere = React.useRef(new Set<string>());

  // A daily reading's station: its progress to 100%, and whether it is complete.
  const [station, setStation] = React.useState<{ solved: number; total: number } | null>(null);
  const [complete, setComplete] = React.useState(false);

  const next = useMutation({
    mutationFn: async (more?: boolean) => {
      setNoPassage(false);
      let extra: Record<string, unknown> = {};
      if (focus) {
        // The day's passage: for its comprehension questions and writing tasks (read on this device).
        if (type === "reading_comprehension" || type === "free_writing") {
          if (sessionText.current?.id !== focus.id) sessionText.current = { id: focus.id, text: await loadSessionText(focus).catch(() => "") };
          if (sessionText.current.text) extra = { passage: sessionText.current.text.slice(0, 12000) };
        }
        // Only the exercise just shown is skipped: one answered wrong comes back after the others.
        const res = await apiFetch<{ exercise: ClientExercise | null; progress: { solved: number; total: number } }>("/api/exercises/next", {
          type, bookId: focus.book_id, excludeIds: served.current.slice(-1), dailySessionId: focus.id, more: more === true, ...extra,
        });
        setStation(res.progress);
        setComplete(!res.exercise);
        return res.exercise;
      }
      const useBookId = needsBook || type === "translation" || type === "free_writing" ? effectiveBookId || null : null;
      if (needsBook) {
        if (!useBookId) return null;
        const passage = await getReadPassage(useBookId);
        if (!passage || passage.text.length < MIN_PASSAGE_CHARS) {
          setNoPassage(true);
          return null;
        }
        extra = { passage: passage.text, passageProgress: passage.progress, chapterLabel: passage.chapterLabel };
      }
      const { exercise } = await apiFetch<{ exercise: ClientExercise }>("/api/exercises/next", {
        type,
        bookId: useBookId,
        excludeIds: served.current.slice(-50),
        ...extra,
      });
      return exercise;
    },
    onSuccess: (ex) => {
      setExercise(ex);
      setAnswer("");
      setResult(null);
      setShowHint(false);
      if (ex) served.current.push(ex.id);
    },
  });

  const submit = useMutation({
    mutationFn: (value: string) => apiFetch<SubmitResult>("/api/exercises/submit", { exerciseId: exercise!.id, answer: value }),
    onSuccess: (res) => {
      setResult(res);
      if (focus && res.isCorrect && exercise && !solvedHere.current.has(exercise.id)) {
        solvedHere.current.add(exercise.id);
        setStation((p) => (p ? { ...p, solved: Math.min(p.total, p.solved + 1) } : p));
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });

  // "Too easy" / "Too hard": move the level for this exercise type and go straight to a new exercise.
  const rate = useMutation({
    mutationFn: (rating: "easy" | "hard") =>
      apiFetch<{ level: number }>("/api/exercises/difficulty", { exerciseId: exercise!.id, rating }),
    onSuccess: ({ level }, rating) => {
      const before = exercise?.difficulty ?? level;
      if (rating === "easy") toast.success(level > before ? t("practice.levelUp", { n: level }) : t("practice.levelMax"));
      else toast.success(level < before ? t("practice.levelDown", { n: level }) : t("practice.levelMin"));
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      next.mutate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Load the first exercise once the book list is known (comprehension needs a book).
  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current || books === undefined || practice.isLoading) return;
    started.current = true;
    next.mutate();
  }, [books, practice.isLoading, next]);

  const header = (
    <PageHeader
      title={t(`practice.types.${type}`)}
      subtitle={focus ? t("practice.focusTitle", { book: focus.book_title ?? "" }) : t(`practice.descriptions.${type}`)}
      back={
        <Button asChild variant="ghost" size="icon-sm" aria-label={t("common.back")}>
          <Link href="/practice"><ArrowLeft className="rtl:rotate-180" /></Link>
        </Button>
      }
    />
  );

  const bookPicker = !focus && (needsBook || type === "translation" || type === "free_writing") && startedBooks.length > 0 && (
    <div className="mb-4 flex items-end gap-2">
      <div className="flex-1 space-y-1">
        <Label htmlFor="ex-book">{t("practice.chooseBook")}</Label>
        <NativeSelect id="ex-book" value={effectiveBookId} onChange={(e) => setBookId(e.target.value)}>
          {startedBooks.map((b) => (
            <option key={b.id} value={b.id}>{b.title}</option>
          ))}
        </NativeSelect>
      </div>
      <Button variant="outline" onClick={() => next.mutate()} disabled={next.isPending}>
        <RotateCcw /> {t("practice.nextExercise")}
      </Button>
    </div>
  );

  if (needsBook && books && startedBooks.length === 0) {
    return (
      <div>
        {header}
        <EmptyState title={t("practice.noBook")} action={<Button asChild><Link href="/library">{t("nav.library")}</Link></Button>} />
      </div>
    );
  }

  const submitting = submit.isPending;
  const prompt = exercise?.prompt;

  return (
    <div className="mx-auto max-w-2xl">
      {header}
      {bookPicker}
      {focus && station && station.total > 0 && (
        <div className="mb-4 space-y-1" data-testid="station-progress">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{t("practice.stationProgress", { solved: station.solved, total: station.total })}</span>
            <span>{Math.round((station.solved / station.total) * 100)}%</span>
          </div>
          <Progress value={(station.solved / station.total) * 100} />
        </div>
      )}
      {!next.isPending && complete && (
        <Card className="space-y-3 p-6 text-center" data-testid="station-complete">
          <CheckCircle2 className="mx-auto size-10 text-success" />
          <p className="text-lg font-semibold">{t("practice.stationComplete")}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline"><Link href="/practice">{t("practice.backToStations")}</Link></Button>
            <Button onClick={() => next.mutate(true)} data-testid="station-more">{t("practice.moreExercises")}</Button>
          </div>
        </Card>
      )}

      {next.isPending && (
        <Card className="flex items-center justify-center gap-3 p-10 text-muted-foreground" aria-live="polite">
          <Spinner /> {t("practice.generating")}
        </Card>
      )}

      {!next.isPending && next.isError && (
        <ErrorState message={aiErrorMessage(t, next.error)} onRetry={() => next.mutate()} retryLabel={t("common.retry")} />
      )}

      {!next.isPending && noPassage && <EmptyState title={t("practice.needsReading")} action={<Button asChild><Link href={`/read/${effectiveBookId}`}>{t("library.read")}</Link></Button>} />}

      {!next.isPending && !next.isError && exercise && prompt && (
        <Card className="space-y-5 p-5" data-testid="exercise">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary">{t("practice.level", { n: exercise.difficulty })}</Badge>
            {exercise.reused && <Badge variant="outline">{t("practice.retry")}</Badge>}
            <div className="ms-auto flex gap-1">
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => rate.mutate("hard")} disabled={rate.isPending} data-testid="too-hard">
                <ChevronsDown /> {t("practice.tooHard")}
              </Button>
              <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => rate.mutate("easy")} disabled={rate.isPending} data-testid="too-easy">
                <ChevronsUp /> {t("practice.tooEasy")}
              </Button>
            </div>
          </div>

          <PromptView prompt={prompt} showHint={showHint} />
          <TappableHost />

          {!result && (
            <AnswerInput
              prompt={prompt}
              answer={answer}
              setAnswer={setAnswer}
              disabled={submitting}
              onSubmit={(value) => submit.mutate(value)}
            />
          )}

          {submit.isError && <p className="text-sm text-destructive" role="alert">{aiErrorMessage(t, submit.error)}</p>}

          {!result && (
            <div className="flex flex-wrap gap-2">
              {"hint" in prompt || "hint_he" in prompt || prompt.type === "free_writing" ? (
                <Button variant="ghost" onClick={() => setShowHint((v) => !v)}><Lightbulb /> {t("practice.hint")}</Button>
              ) : null}
              <div className="flex-1" />
              <Button variant="ghost" onClick={() => next.mutate()} disabled={submitting}>{t("common.skip")}</Button>
              {prompt.type !== "fill_blank" && prompt.type !== "reading_comprehension" && (
                <Button onClick={() => submit.mutate(answer)} disabled={submitting || !answer.trim()}>
                  {submitting ? <><Spinner className="size-4" /> {t("practice.evaluating")}</> : t("common.submit")}
                </Button>
              )}
            </div>
          )}

          {result && <FeedbackView prompt={prompt} result={result} answer={answer} awardsXp={!exercise.reused} />}

          {result && (
            <div className="flex justify-end">
              <Button onClick={() => next.mutate()} autoFocus>{t("practice.nextExercise")}</Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function PromptView({ prompt, showHint }: { prompt: ExercisePrompt; showHint: boolean }) {
  const { t } = useT();
  switch (prompt.type) {
    case "translation":
      return (
        <div className="space-y-2">
          <p dir="rtl" lang="he" className="font-hebrew text-xl leading-relaxed">{prompt.hebrew}</p>
          {prompt.target_words.length > 0 && (
            <p className="text-sm text-muted-foreground">{t("practice.target")}: {prompt.target_words.join(", ")}</p>
          )}
        </div>
      );
    case "fill_blank":
      return (
        <div className="space-y-2">
          <TappableEnglish text={prompt.sentence} className="font-serif text-xl leading-relaxed" />
          {showHint && <p dir="rtl" lang="he" className="text-sm text-muted-foreground">{prompt.hint_he}</p>}
        </div>
      );
    case "grammar_correction":
      return (
        <div className="space-y-2">
          <TappableEnglish text={prompt.incorrect} className="font-serif text-xl leading-relaxed" />
          {showHint && <p className="text-sm text-muted-foreground">{prompt.hint}</p>}
        </div>
      );
    case "sentence_construction":
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <p className="text-2xl font-semibold">{prompt.target_word}</p>
            {canSpeak() && (
              <Button variant="ghost" size="icon-sm" onClick={() => speak(prompt.target_word)} aria-label={t("translate.pronounce")}>🔊</Button>
            )}
            <Badge variant="outline">{prompt.part_of_speech}</Badge>
          </div>
          <p dir="rtl" lang="he" className="text-muted-foreground">{prompt.translation_he}</p>
          <TappableEnglish text={prompt.definition_en} className="text-sm text-muted-foreground" />
          <TappableEnglish text={prompt.instruction} className="font-medium" />
        </div>
      );
    case "reading_comprehension":
      return (
        <div className="space-y-1">
          {prompt.book_title && <p className="text-xs text-muted-foreground">{prompt.book_title}</p>}
          <TappableEnglish text={prompt.question} className="text-lg font-medium leading-relaxed" />
        </div>
      );
    case "free_writing":
      return (
        <div className="space-y-2">
          <TappableEnglish text={prompt.task} className="text-lg font-medium leading-relaxed" />
          <p className="text-sm text-muted-foreground">{t("practice.wordRange", { min: prompt.min_words, max: prompt.max_words })}</p>
          {showHint && prompt.tips.length > 0 && (
            <ul className="list-inside list-disc text-sm text-muted-foreground">{prompt.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>
          )}
        </div>
      );
  }
}

function AnswerInput({ prompt, answer, setAnswer, disabled, onSubmit }: {
  prompt: ExercisePrompt; answer: string; setAnswer: (v: string) => void; disabled: boolean; onSubmit: (v: string) => void;
}) {
  const { t } = useT();
  if (prompt.type === "fill_blank" || prompt.type === "reading_comprehension") {
    return (
      <div className="grid gap-2" role="group" aria-label={t("practice.yourAnswer")}>
        {prompt.options.map((opt, i) => {
          const value = prompt.type === "fill_blank" ? opt : String(i);
          return (
            <Button
              key={`${i}-${opt}`}
              variant="outline"
              className="h-auto min-h-11 justify-start whitespace-normal py-2 text-start"
              disabled={disabled}
              onClick={() => { setAnswer(value); onSubmit(value); }}
            >
              <span className="me-2 font-mono text-muted-foreground">{String.fromCharCode(65 + i)}</span> {opt}
            </Button>
          );
        })}
      </div>
    );
  }
  const words = (answer.trim().match(/\S+/g) ?? []).length;
  return (
    <div className="space-y-1">
      <Label htmlFor="answer">{t("practice.yourAnswer")}</Label>
      <Textarea
        id="answer"
        dir="ltr"
        lang="en"
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder={t("practice.writeHere")}
        rows={prompt.type === "free_writing" ? 10 : 3}
        disabled={disabled}
        autoCapitalize="sentences"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && answer.trim()) onSubmit(answer);
        }}
      />
      {prompt.type === "free_writing" && <p className="text-end text-xs text-muted-foreground">{t("practice.words", { n: words })}</p>}
    </div>
  );
}

/** Exercises answered by writing: the learner's text is compared with the correct one. */
const WRITTEN = new Set<ExercisePrompt["type"]>(["translation", "grammar_correction", "sentence_construction", "free_writing"]);

/** The learner's sentence above the correct sentence, with the words that differ marked in each. */
function AnswerComparison({ prompt, answer, corrected, reference, good }: {
  prompt: ExercisePrompt; answer: string; corrected?: string; reference?: string; good: boolean;
}) {
  const { t } = useT();
  const fixed = corrected?.trim() ? corrected.trim() : !good && prompt.type === "translation" ? reference?.trim() : undefined;
  const diff = fixed ? compareWords(answer, fixed) : null;
  const differs = !!diff && (diff.mine.some((w) => w.changed) || diff.right.some((w) => w.changed));
  // A correct translation: another good way to say it, from the exercise.
  const other = prompt.type === "translation" && !differs && reference && compareWords(answer, reference).right.some((w) => w.changed) ? reference : undefined;
  return (
    <div className="space-y-2" data-testid="answer-comparison">
      <div className="rounded-lg border p-3">
        <p className="mb-1 text-xs text-muted-foreground">{t("practice.yourSentence")}</p>
        <p dir="ltr" lang="en" className="whitespace-pre-wrap font-serif text-lg leading-relaxed" data-testid="your-sentence">
          {differs
            ? diff!.mine.map((w, i) => <React.Fragment key={i}>{i > 0 && " "}{w.changed ? <span className="rounded bg-destructive/12 px-0.5 text-destructive line-through decoration-2">{w.text}</span> : w.text}</React.Fragment>)
            : answer.trim()}
        </p>
      </div>
      {differs && (
        <div className="rounded-lg border border-success/40 bg-success/5 p-3">
          <p className="mb-1 text-xs text-muted-foreground">{t("practice.rightSentence")}</p>
          <p dir="ltr" lang="en" className="whitespace-pre-wrap font-serif text-lg leading-relaxed" data-testid="right-sentence">
            {diff!.right.map((w, i) => <React.Fragment key={i}>{i > 0 && " "}{w.changed ? <strong className="rounded bg-success/15 px-0.5 text-success">{w.text}</strong> : w.text}</React.Fragment>)}
          </p>
        </div>
      )}
      {other && (
        <p className="text-sm"><span className="text-muted-foreground">{t("practice.alsoCorrect")}: </span><span dir="ltr" lang="en" className="font-serif">{other}</span></p>
      )}
    </div>
  );
}

function FeedbackView({ prompt, result, answer, awardsXp }: { prompt: ExercisePrompt; result: SubmitResult; answer: string; awardsXp: boolean }) {
  const { t } = useT();
  const fb = result.feedback;
  const sol = fb.solution ?? {};
  const good = result.isCorrect;

  let correctAnswer: string | null = null;
  if (prompt.type === "fill_blank") correctAnswer = String(sol.answer ?? "");
  if (prompt.type === "reading_comprehension") correctAnswer = prompt.options[Number(sol.correct_index)] ?? null;

  return (
    <div className="space-y-4" aria-live="polite" data-testid="feedback">
      <div className={cn("flex items-center gap-3 rounded-xl p-3", good ? "bg-success/12" : "bg-destructive/10")}>
        {good ? <CheckCircle2 className="size-7 text-success" /> : <XCircle className="size-7 text-destructive" />}
        <div className="flex-1">
          <p className="font-semibold">{good ? t("review.correct") : t("review.incorrect")}</p>
          <p className="text-sm text-muted-foreground">{t("practice.score")}: {result.score}/100</p>
        </div>
        {awardsXp && <Badge variant="xp">+{Math.max(1, Math.round(result.score / 10))} XP</Badge>}
      </div>

      {correctAnswer && !good && (
        <p><span className="text-sm text-muted-foreground">{t("practice.correctAnswer")}: </span><strong>{correctAnswer}</strong></p>
      )}
      {prompt.type === "reading_comprehension" && typeof sol.quote === "string" && sol.quote && (
        <blockquote className="border-s-4 ps-3 font-serif italic text-muted-foreground">{quoted(sol.quote)}</blockquote>
      )}

      {WRITTEN.has(prompt.type) && <AnswerComparison prompt={prompt} answer={answer} corrected={fb.corrected} reference={typeof sol.reference_en === "string" ? sol.reference_en : undefined} good={good} />}

      {fb.criteria && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          {Object.entries(fb.criteria).map(([k, v]) => (
            <div key={k}>
              <div className="flex justify-between text-xs"><span>{t(`practice.criteria.${k}`)}</span><span>{v}</span></div>
              <Progress value={v} className="h-1.5" indicatorClassName={v >= 80 ? "bg-success" : v >= 60 ? "bg-warning" : "bg-destructive"} />
            </div>
          ))}
        </div>
      )}

      {fb.mistakes && fb.mistakes.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">{t("practice.mistakes")}</p>
          <ul className="space-y-2">
            {fb.mistakes.map((m, i) => (
              <li key={i} className="rounded-lg bg-muted/60 p-2 text-sm">
                <Badge variant="outline" className="mb-1">{t(`mistakes.${m.category}`)}</Badge>
                {m.wrong && <p><s className="text-destructive">{m.wrong}</s> → <strong className="text-success">{m.correct}</strong></p>}
                <p dir={textDir(m.description)} className="text-muted-foreground">{m.description}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {fb.strengths && fb.strengths.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">{t("practice.strengths")}</p>
          <ul className="list-inside list-disc text-sm">{fb.strengths.map((s) => <li key={s} dir={textDir(s)}>{s}</li>)}</ul>
        </div>
      )}

      {fb.explanation && (
        <div>
          <p className="mb-1 text-sm font-semibold">{t("practice.explanation")}</p>
          <p dir={textDir(fb.explanation)} className="text-sm">{fb.explanation}</p>
          {fb.explanation_he && <p dir="rtl" lang="he" className="mt-1 text-sm text-muted-foreground">{fb.explanation_he}</p>}
        </div>
      )}

      {fb.alternatives && fb.alternatives.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">{t("practice.alternatives")}</p>
          <ul className="space-y-1 text-sm">{fb.alternatives.map((a) => <li key={a} dir={textDir(a)}>• {a}</li>)}</ul>
        </div>
      )}

      {prompt.type === "translation" && typeof sol.reference_en === "string" && (
        <p className="text-sm"><span className="text-muted-foreground">{t("practice.reference")}: </span>{sol.reference_en}</p>
      )}
      <p className="text-xs text-muted-foreground">{t("practice.xpOnce")}</p>
    </div>
  );
}
