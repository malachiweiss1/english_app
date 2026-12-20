"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Send } from "lucide-react";
import { apiFetch, queryKeys, useBooks, useSettings } from "@/lib/data/hooks";
import { dailyWordsOf } from "@/lib/daily/session";
import { usePracticeFocus } from "@/lib/daily/practice-prep";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { getReadPassage } from "@/lib/books/passage";
import { useT } from "@/lib/i18n/context";
import { textDir } from "@/lib/text/direction";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Label, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge, EmptyState, Spinner, Switch } from "@/components/ui/misc";
import { aiErrorMessage } from "@/components/reader/translation-panel";

interface Correction { original: string; corrected: string; explanation: string; category: string }
interface ChatMessage { id: string; role: "user" | "assistant"; content: string; corrections?: Correction[] }
interface ChatResponse { conversationId: string; reply: { reply: string; corrections: Correction[] } }

export function ChatView() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: settings } = useSettings();
  const { data: books } = useBooks();
  const started = (books ?? []).filter((b) => Number(b.reading_positions?.progress ?? 0) > 0);
  // The conversation brings in the words of the daily reading.
  const { focus } = usePracticeFocus();
  const focusWords = dailyWordsOf(focus).map((w) => w.lemma).slice(0, 20);
  // The conversation is about the practised book unless another is chosen.
  const [bookChoice, setBookId] = React.useState<string | null>(null);
  const bookId = bookChoice ?? (focus?.book_id && started.some((b) => b.id === focus.book_id) ? focus.book_id : "");


  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [draft, setDraft] = React.useState("");
  const [corrections, setCorrections] = React.useState<boolean | null>(null);
  const showCorrections = corrections ?? settings?.chat_corrections ?? true;
  const passageRef = React.useRef<{ bookId: string; text: string } | null>(null);
  const bottomRef = React.useRef<HTMLDivElement>(null);

  // Resume the latest conversation for the selected context.
  const latest = useQuery({
    queryKey: ["conversation", bookId || "general"],
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      let q = supabase.from("conversations").select("id").order("updated_at", { ascending: false }).limit(1);
      q = bookId ? q.eq("book_id", bookId) : q.is("book_id", null);
      const { data: conv } = await q.maybeSingle();
      if (!conv) return { id: null, messages: [] as ChatMessage[] };
      const { data: rows, error } = await supabase
        .from("conversation_messages")
        .select("id, role, content, corrections")
        .eq("conversation_id", conv.id)
        .order("created_at", { ascending: true })
        .limit(200);
      if (error) throw error;
      return {
        id: conv.id,
        messages: (rows ?? []).map((r) => ({
          id: r.id,
          role: r.role as ChatMessage["role"],
          content: r.content,
          corrections: (r.corrections as unknown as Correction[] | null) ?? undefined,
        })),
      };
    },
  });

  // Show the resumed conversation when the selected context changes (render-phase update).
  const [shownData, setShownData] = React.useState<typeof latest.data>(undefined);
  if (latest.data && latest.data !== shownData) {
    setShownData(latest.data);
    setConversationId(latest.data.id);
    setMessages(latest.data.messages);
  }

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const send = useMutation({
    mutationFn: async (text: string) => {
      let passage: string | undefined;
      if (bookId) {
        if (passageRef.current?.bookId !== bookId) {
          const p = await getReadPassage(bookId, 3000).catch(() => null);
          passageRef.current = { bookId, text: p?.text ?? "" };
        }
        passage = passageRef.current.text || undefined;
      }
      return apiFetch<ChatResponse>("/api/chat", {
        conversationId: conversationId ?? undefined,
        bookId: bookId || null,
        message: text,
        corrections: showCorrections,
        passage,
        words: focusWords.length ? focusWords : undefined,
      });
    },
    onMutate: (text) => {
      setMessages((m) => [...m, { id: `local-${Date.now()}`, role: "user", content: text }]);
      setDraft("");
    },
    onSuccess: (res) => {
      setConversationId(res.conversationId);
      setMessages((m) => {
        const copy = [...m];
        const last = copy[copy.length - 1];
        if (last?.role === "user") copy[copy.length - 1] = { ...last, corrections: res.reply.corrections };
        return [...copy, { id: `reply-${Date.now()}`, role: "assistant", content: res.reply.reply }];
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.aiStatus });
    },
    onError: (_e, text) => {
      // Put the message back so nothing is lost.
      setMessages((m) => m.slice(0, -1));
      setDraft(text);
    },
  });

  const submit = () => {
    const text = draft.trim();
    if (text && !send.isPending) send.mutate(text);
  };

  const newConversation = () => {
    setConversationId(null);
    setMessages([]);
    send.reset();
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-9rem)] max-w-2xl flex-col md:h-[calc(100dvh-4rem)]">
      <PageHeader
        title={t("chat.title")}
        back={
          <Button asChild variant="ghost" size="icon-sm" aria-label={t("common.back")}>
            <Link href="/practice"><ArrowLeft className="rtl:rotate-180" /></Link>
          </Button>
        }
        actions={<Button variant="outline" size="sm" onClick={newConversation}><Plus /> {t("chat.newConversation")}</Button>}
      />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 space-y-1">
          <Label htmlFor="chat-book">{t("practice.chooseBook")}</Label>
          <NativeSelect id="chat-book" value={bookId} onChange={(e) => setBookId(e.target.value)}>
            <option value="">{t("chat.general")}</option>
            {started.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
          </NativeSelect>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <Switch checked={showCorrections} onCheckedChange={setCorrections} aria-label={t("chat.corrections")} />
          {t("chat.corrections")}
        </label>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto rounded-xl border bg-card/50 p-3" aria-live="polite" data-testid="chat-log">
        {latest.isLoading && <div className="flex justify-center p-6"><Spinner /></div>}
        {!latest.isLoading && messages.length === 0 && <EmptyState title={t("chat.start")} className="border-0" />}
        {messages.map((m) => (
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
        {send.isPending && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="size-4" /> …</div>}
        <div ref={bottomRef} />
      </div>

      {send.isError && <p className="mt-2 text-sm text-destructive" role="alert">{aiErrorMessage(t, send.error)}</p>}

      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); submit(); }}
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
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          }}
        />
        <Button type="submit" size="icon" disabled={!draft.trim() || send.isPending} aria-label={t("chat.send")}>
          <Send className="rtl:-scale-x-100" />
        </Button>
      </form>
    </div>
  );
}
