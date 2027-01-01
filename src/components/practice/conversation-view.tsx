"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CircleCheck, Copy, Download, Keyboard, Mic, MicOff, PhoneOff, Send } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/data/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { useT } from "@/lib/i18n/context";
import { textDir } from "@/lib/text/direction";
import { cn } from "@/lib/utils";
import { LIVE_SCENARIOS, type LiveScenario } from "@/lib/live/scenarios";
import { buildClaudeExport, computeConversationStats, type ConversationSessionRecord } from "@/lib/live/history";
import { LiveConversation, LiveError, type LiveTokenInfo } from "@/lib/live/client";
import { isNearBottom } from "@/lib/live/scroll";
import type { TranscriptTurn } from "@/lib/live/transcript";
import type { ConversationSummary } from "@/lib/ai/schemas";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Badge, EmptyState, Spinner } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { aiErrorMessage } from "@/components/reader/translation-panel";

/** Sessions are designed for ~10 minutes (the free-tier Live cap is ~15). */
const TARGET_SECONDS = 600;

type Phase = "setup" | "connecting" | "live" | "typed" | "ending" | "summary" | "error";

interface EndResponse {
  summary: ConversationSummary | null;
  saved: boolean;
}

interface TypedMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  corrections?: { original: string; corrected: string; explanation: string; category: string }[];
}

const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Keeps a log container pinned to its bottom as content arrives — but only
 * while the user is already at/near the bottom. Scrolling is done on the
 * container itself (never scrollIntoView), so the page and the controls
 * around the log never move, and re-renders that don't change `dep`
 * (e.g. the session clock) can't shift the scroll position.
 */
function useStickToBottom(dep: unknown) {
  const ref = React.useRef<HTMLDivElement>(null);
  const pinnedRef = React.useRef(true);
  React.useEffect(() => {
    const el = ref.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  const onScroll = React.useCallback(() => {
    const el = ref.current;
    if (el) pinnedRef.current = isNearBottom(el);
  }, []);
  return { ref, onScroll };
}

export function ConversationView() {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const [phase, setPhase] = React.useState<Phase>("setup");
  const [scenario, setScenario] = React.useState<LiveScenario>("free");
  const [turns, setTurns] = React.useState<TranscriptTurn[]>([]);
  const [elapsed, setElapsed] = React.useState(0);
  const [muted, setMuted] = React.useState(false);
  const [errorText, setErrorText] = React.useState("");
  const [result, setResult] = React.useState<EndResponse | null>(null);

  const liveRef = React.useRef<LiveConversation | null>(null);
  const startedAtRef = React.useRef<number>(0);
  const endingRef = React.useRef(false);

  // Typed fallback state.
  const [typedMessages, setTypedMessages] = React.useState<TypedMessage[]>([]);
  const [typedConversationId, setTypedConversationId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const { ref: typedLogRef, onScroll: typedLogOnScroll } = useStickToBottom(typedMessages);

  const recent = useQuery({
    queryKey: ["conversation-sessions"],
    queryFn: async (): Promise<ConversationSessionRecord[]> => {
      // The table exists only after its migration is applied; until then this just
      // shows nothing instead of failing the page. Full rows (transcript +
      // corrections) so the monitoring stats and the Claude export below can be
      // built entirely client-side, under the owner's own session.
      try {
        const supabase = getSupabaseBrowserClient();
        const { data, error } = await supabase
          .from("conversation_sessions")
          .select("id, session_date, scenario, mode, duration_seconds, transcript, corrections, created_at")
          .order("created_at", { ascending: false })
          .limit(100);
        if (error) return [];
        return (data ?? []) as unknown as ConversationSessionRecord[];
      } catch {
        return [];
      }
    },
  });

  const monitorStats = React.useMemo(
    () => (recent.data && recent.data.length > 0 ? computeConversationStats(recent.data, new Date()) : null),
    [recent.data],
  );

  const exportForClaude = React.useCallback(() => {
    if (!recent.data || recent.data.length === 0) return;
    const markdown = buildClaudeExport(recent.data, new Date());
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `english-conversations-for-claude-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }, [recent.data]);

  const copyForClaude = React.useCallback(async () => {
    if (!recent.data || recent.data.length === 0) return;
    try {
      await navigator.clipboard.writeText(buildClaudeExport(recent.data, new Date()));
      toast.success(t("voice.copiedForClaude"));
    } catch {
      // Clipboard unavailable (permissions/insecure context): fall back to the file.
      exportForClaude();
    }
  }, [exportForClaude, recent.data, t]);

  React.useEffect(() => () => {
    liveRef.current?.stop();
  }, []);

  const finish = React.useCallback(
    async (mode: "voice" | "typed", transcript: TranscriptTurn[], durationSeconds: number) => {
      setPhase("ending");
      try {
        const res = await apiFetch<EndResponse>("/api/conversation/end", {
          scenario,
          mode,
          durationSeconds,
          transcript,
        });
        setResult(res);
        setPhase("summary");
        void queryClient.invalidateQueries({ queryKey: ["conversation-sessions"] });
      } catch (error) {
        toast.error(aiErrorMessage(t, error));
        setPhase("setup");
      }
    },
    [queryClient, scenario, t],
  );

  const endVoice = React.useCallback(() => {
    if (endingRef.current) return;
    endingRef.current = true;
    const transcript = liveRef.current?.stop() ?? turns;
    liveRef.current = null;
    const duration = startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : elapsed;
    void finish("voice", transcript, duration);
  }, [elapsed, finish, turns]);

  // Session clock: wrap-up hint in the last minute, graceful end at the target.
  React.useEffect(() => {
    if (phase !== "live") return;
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsed(seconds);
      if (seconds >= TARGET_SECONDS) endVoice();
    }, 500);
    return () => clearInterval(timer);
  }, [phase, endVoice]);

  const startVoice = async () => {
    endingRef.current = false;
    setTurns([]);
    setElapsed(0);
    setMuted(false);
    setResult(null);
    // Create the AudioContext inside the tap: iOS only unlocks audio for contexts
    // created/resumed during a user gesture.
    let audioContext: AudioContext | undefined;
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) audioContext = new Ctor();
    } catch {
      audioContext = undefined;
    }
    setPhase("connecting");
    try {
      const token = await apiFetch<LiveTokenInfo>("/api/live/token", { scenario });
      const live = new LiveConversation({
        onStatus: (status) => {
          if (status === "closed") endVoice();
        },
        onTranscript: (next) => setTurns(next),
        onGoAway: () => endVoice(),
        onError: () => endVoice(),
      });
      liveRef.current = live;
      await live.start(token, audioContext);
      startedAtRef.current = Date.now();
      setPhase("live");
    } catch (error) {
      liveRef.current = null;
      void audioContext?.close().catch(() => undefined);
      setErrorText(
        error instanceof LiveError
          ? error.code === "mic"
            ? t("voice.micDenied")
            : t("voice.connectFailed")
          : aiErrorMessage(t, error),
      );
      setPhase("error");
    }
  };

  const startTyped = () => {
    endingRef.current = false;
    setTypedMessages([]);
    setTypedConversationId(null);
    setDraft("");
    setResult(null);
    startedAtRef.current = Date.now();
    setPhase("typed");
  };

  const sendTyped = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    setTypedMessages((m) => [...m, { id: `u-${Date.now()}`, role: "user", content: text }]);
    try {
      const res = await apiFetch<{ conversationId: string; reply: { reply: string; corrections: NonNullable<TypedMessage["corrections"]> } }>("/api/chat", {
        conversationId: typedConversationId ?? undefined,
        bookId: null,
        message: text,
        corrections: true,
      });
      setTypedConversationId(res.conversationId);
      setTypedMessages((m) => {
        const copy = [...m];
        const last = copy[copy.length - 1];
        if (last?.role === "user") copy[copy.length - 1] = { ...last, corrections: res.reply.corrections };
        return [...copy, { id: `a-${Date.now()}`, role: "assistant", content: res.reply.reply }];
      });
    } catch (error) {
      toast.error(aiErrorMessage(t, error));
      setTypedMessages((m) => m.slice(0, -1));
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const endTyped = () => {
    if (endingRef.current) return;
    endingRef.current = true;
    const transcript: TranscriptTurn[] = typedMessages.map((m) => ({
      role: m.role === "user" ? "user" : "model",
      text: m.content,
    }));
    const duration = Math.round((Date.now() - startedAtRef.current) / 1000);
    void finish("typed", transcript, duration);
  };

  const reset = () => {
    setPhase("setup");
    setTurns([]);
    setTypedMessages([]);
    setResult(null);
    endingRef.current = false;
  };

  const dateOf = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "numeric" });

  // While a conversation is running the screen gets a fixed height (like the
  // text chat) so the transcript scrolls inside its own box and the header
  // and mute/end controls stay put; setup/summary keep natural page flow.
  const fixedHeight = phase === "connecting" || phase === "live" || phase === "ending" || phase === "typed";
  return (
    <div
      className={cn(
        "mx-auto flex max-w-2xl flex-col",
        fixedHeight
          ? "h-[calc(100dvh-9rem)] md:h-[calc(100dvh-4rem)]"
          : "min-h-[calc(100dvh-9rem)] md:min-h-[calc(100dvh-4rem)]",
      )}
    >
      <PageHeader
        title={t("voice.title")}
        subtitle={t("voice.subtitle")}
        back={
          <Button asChild variant="ghost" size="icon-sm" aria-label={t("common.back")}>
            <Link href="/practice"><ArrowLeft className="rtl:rotate-180" /></Link>
          </Button>
        }
      />

      {phase === "setup" && (
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="font-semibold">{t("voice.chooseTopic")}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {LIVE_SCENARIOS.map((key) => (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => setScenario(key)}
                    aria-pressed={scenario === key}
                    className={cn(
                      "w-full rounded-xl border bg-card p-3.5 text-start transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring",
                      scenario === key && "border-primary ring-2 ring-primary/40",
                    )}
                    data-testid={`scenario-${key}`}
                  >
                    <span className="font-semibold">{t(`voice.scenarios.${key}`)}</span>
                    <span className="block text-sm text-muted-foreground">{t(`voice.hints.${key}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <Button size="lg" className="w-full" onClick={() => void startVoice()} data-testid="voice-start">
            <Mic /> {t("voice.start")} · {t("voice.targetNote")}
          </Button>
          {recent.data && recent.data.length > 0 && (
            <div className="space-y-2">
              <p className="font-semibold">{t("voice.recentTitle")}</p>
              <ul className="space-y-1.5">
                {recent.data.slice(0, 10).map((s) => (
                  <li key={s.id} className="flex items-center gap-2 rounded-lg border bg-card/50 px-3 py-2 text-sm">
                    <span className="text-muted-foreground tabular-nums">{dateOf(s.session_date)}</span>
                    <span className="flex-1 font-medium">{t(`voice.scenarios.${s.scenario}`)}</span>
                    {s.mode === "typed" && <Badge variant="outline">{t("voice.modeTyped")}</Badge>}
                    <span className="tabular-nums text-muted-foreground">{Math.max(1, Math.round(s.duration_seconds / 60))} {t("common.minutes")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {monitorStats && (
            <Card className="space-y-3 p-4" data-testid="voice-monitor">
              <p className="font-semibold">{t("voice.monitorTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("voice.monitorHint")}</p>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { label: t("voice.statSessions"), value: String(monitorStats.totalSessions) },
                  { label: t("voice.statMinutes"), value: String(Math.round(monitorStats.totalSeconds / 60)) },
                  { label: t("voice.statLast7"), value: String(monitorStats.sessionsLast7Days) },
                  { label: t("voice.statStreak"), value: String(monitorStats.currentStreakDays) },
                  { label: t("voice.statAvgMistakes"), value: String(monitorStats.avgMistakesPerSession) },
                  { label: t("voice.statVocabulary"), value: String(monitorStats.totalVocabulary) },
                ].map((stat) => (
                  <div key={stat.label} className="rounded-lg border bg-card/50 px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{stat.value}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button onClick={exportForClaude} data-testid="voice-export-Muse">
                  <Download /> {t("voice.exportForClaude")}
                </Button>
                <Button variant="outline" onClick={() => void copyForClaude()} data-testid="voice-copy-Muse">
                  <Copy /> {t("voice.copyForClaude")}
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {phase === "connecting" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-muted-foreground">
          <Spinner className="size-8" />
          <p>{t("voice.connecting")}</p>
        </div>
      )}

      {(phase === "live" || phase === "ending") && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="mb-3 flex items-center gap-3">
            <span className={cn("relative flex size-3", muted && "opacity-40")}>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-60" />
              <span className="relative inline-flex size-3 rounded-full bg-destructive" />
            </span>
            <span className="font-semibold tabular-nums" data-testid="voice-elapsed">{mmss(elapsed)}</span>
            <span className="text-sm text-muted-foreground">/ {mmss(TARGET_SECONDS)}</span>
            <span className="flex-1" />
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                liveRef.current?.setMuted(next);
              }}
              aria-pressed={muted}
            >
              {muted ? <MicOff /> : <Mic />} {t(muted ? "voice.unmute" : "voice.mute")}
            </Button>
            <Button variant="destructive" size="sm" onClick={endVoice} disabled={phase === "ending"}>
              <PhoneOff /> {t("voice.end")}
            </Button>
          </div>
          {elapsed >= TARGET_SECONDS - 60 && phase === "live" && (
            <p className="mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm" role="status">{t("voice.wrapUp")}</p>
          )}
          <p className="mb-3 text-sm text-muted-foreground">{t("voice.liveHint")}</p>
          <TranscriptLog turns={turns} empty={t("voice.liveHint")} />
          {phase === "ending" && (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="size-4" /> {t("voice.preparingSummary")}</p>
          )}
        </div>
      )}

      {phase === "error" && (
        <Card className="space-y-3 p-4" data-testid="voice-error">
          <p className="font-semibold">{t("voice.startFailed")}</p>
          <p className="text-sm text-muted-foreground" role="alert">{errorText}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void startVoice()}>{t("common.retry")}</Button>
            <Button variant="outline" onClick={startTyped}><Keyboard /> {t("voice.useTyped")}</Button>
            <Button variant="ghost" onClick={reset}>{t("common.back")}</Button>
          </div>
        </Card>
      )}

      {phase === "typed" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <p className="mb-3 rounded-lg border bg-card/50 px-3 py-2 text-sm text-muted-foreground">{t("voice.typedNote")}</p>
          <div ref={typedLogRef} onScroll={typedLogOnScroll} className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-xl border bg-card/50 p-3" aria-live="polite">
            {typedMessages.length === 0 && <EmptyState title={t("chat.start")} className="border-0" />}
            {typedMessages.map((m) => (
              <div key={m.id} className={cn("flex flex-col", m.role === "user" ? "items-end" : "items-start")}>
                <div
                  dir="auto"
                  className={cn(
                    "max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-[15px] leading-relaxed",
                    m.role === "user" ? "rounded-ee-sm bg-primary text-primary-foreground" : "rounded-es-sm bg-muted",
                  )}
                >
                  {m.content}
                </div>
                {m.corrections && m.corrections.length > 0 && (
                  <div className="mt-1 max-w-[85%] space-y-1 rounded-xl border border-warning/40 bg-warning/10 p-2 text-sm">
                    <p className="text-xs font-semibold">{t("chat.correctionsTitle")}</p>
                    {m.corrections.map((c, i) => (
                      <div key={i}>
                        <p><s className="text-destructive">{c.original}</s> → <strong>{c.corrected}</strong> <Badge variant="outline">{t(`mistakes.${c.category}`)}</Badge></p>
                        <p dir={textDir(c.explanation)} className="text-muted-foreground">{c.explanation}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {sending && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="size-4" /> …</div>}
          </div>
          <form
            className="mt-3 flex items-end gap-2"
            onSubmit={(e) => { e.preventDefault(); void sendTyped(); }}
          >
            <Textarea
              dir="ltr"
              lang="en"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t("chat.placeholder")}
              maxLength={2000}
              aria-label={t("chat.placeholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void sendTyped(); }
              }}
            />
            <Button type="submit" size="icon" disabled={!draft.trim() || sending} aria-label={t("chat.send")}>
              <Send className="rtl:-scale-x-100" />
            </Button>
          </form>
          <Button variant="destructive" className="mt-3" onClick={endTyped}>
            <PhoneOff /> {t("voice.end")}
          </Button>
        </div>
      )}

      {phase === "summary" && result && (
        <div className="space-y-4" data-testid="voice-summary">
          <h2 className="text-lg font-bold">{t("voice.summaryTitle")}</h2>
          {result.summary ? (
            <>
              {result.summary.summary_he && (
                <p dir="rtl" lang="he" className="font-hebrew leading-relaxed">{result.summary.summary_he}</p>
              )}
              {result.summary.mistakes.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-warning/40 bg-warning/10 p-3">
                  <p className="text-sm font-semibold">{t("chat.correctionsTitle")}</p>
                  {result.summary.mistakes.map((c, i) => (
                    <div key={i} className="text-[15px]">
                      <p><s className="text-destructive">{c.original}</s> → <strong>{c.corrected}</strong> <Badge variant="outline">{t(`mistakes.${c.category}`)}</Badge></p>
                      <p dir={textDir(c.explanation)} className="text-sm text-muted-foreground">{c.explanation}</p>
                    </div>
                  ))}
                </div>
              )}
              {result.summary.vocabulary.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-sm font-semibold">{t("voice.vocabularyTitle")}</p>
                  <ul className="space-y-1.5">
                    {result.summary.vocabulary.map((v, i) => (
                      <li key={i} className="rounded-lg border bg-card/50 px-3 py-2 text-sm">
                        <span lang="en" className="font-semibold">{v.word}</span>
                        <span dir="rtl" lang="he" className="font-hebrew text-muted-foreground"> · {v.meaning_he}</span>
                        <span lang="en" className="block text-muted-foreground">{v.example}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">{t("voice.tooShort")}</p>
          )}
          <p className={cn("flex items-center gap-1.5 text-sm", result.saved ? "text-success" : "text-muted-foreground")}>
            {result.saved && <CircleCheck className="size-4" />}
            {result.saved ? t("voice.savedNote") : t("voice.notSavedNote")}
          </p>
          <Button className="w-full" onClick={reset}>{t("chat.newConversation")}</Button>
        </div>
      )}
    </div>
  );
}

function TranscriptLog({ turns, empty }: { turns: TranscriptTurn[]; empty: string }) {
  const { ref, onScroll } = useStickToBottom(turns);
  return (
    <div ref={ref} onScroll={onScroll} className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-xl border bg-card/50 p-3" aria-live="polite" data-testid="voice-transcript">
      {turns.length === 0 && <EmptyState title={empty} className="border-0" />}
      {turns.map((turn, i) => (
        <div key={i} className={cn("flex", turn.role === "user" ? "justify-end" : "justify-start")}>
          <div
            dir="auto"
            className={cn(
              "max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-[15px] leading-relaxed",
              turn.role === "user" ? "rounded-ee-sm bg-primary text-primary-foreground" : "rounded-es-sm bg-muted",
            )}
          >
            {turn.text}
          </div>
        </div>
      ))}
    </div>
  );
}
