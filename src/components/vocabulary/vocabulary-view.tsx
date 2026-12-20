"use client";

import { useDeferredValue, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Languages, Layers, Search, Trash2, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { queryKeys, useDashboard } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { canSpeak, speak } from "@/lib/reader/speech";
import { parseWordFamily } from "@/lib/ai/schemas";
import { quoted } from "@/lib/text/quote";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge, EmptyState, ErrorState, Progress, Skeleton } from "@/components/ui/misc";
import { WordFamily } from "./word-family";

const STATUSES = ["all", "new", "learning", "reviewing", "mastered"] as const;
type StatusFilter = (typeof STATUSES)[number];

const STATUS_VARIANT = { new: "secondary", learning: "warning", reviewing: "default", mastered: "success" } as const;

function useVocabularyList(search: string, status: StatusFilter) {
  return useQuery({
    queryKey: [...queryKeys.vocabulary, search, status],
    queryFn: async () => {
      let q = getSupabaseBrowserClient()
        .from("vocabulary")
        .select("id, word, lemma, translation_he, part_of_speech, status, mastery_level, created_at, is_phrase")
        .order("created_at", { ascending: false })
        .limit(500);
      if (status !== "all") q = q.eq("status", status);
      const s = search.trim().replace(/[%_,()"\\]/g, "");
      if (s) q = q.or(`word.ilike.%${s}%,lemma.ilike.%${s}%,translation_he.ilike.%${s}%`);
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
    placeholderData: (prev) => prev,
  });
}

export function VocabularyView() {
  const { t } = useT();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const deferredSearch = useDeferredValue(search);
  const { data, isLoading, error, refetch } = useVocabularyList(deferredSearch, status);
  const { data: dash } = useDashboard();
  const [openId, setOpenId] = useState<string | null>(null);
  const reviewable = (dash?.due_reviews ?? 0) + (dash?.new_cards_available ?? 0);

  return (
    <div>
      <PageHeader
        title={t("vocabulary.title")}
        subtitle={dash ? t("vocabulary.count", { n: dash.total_words }) : undefined}
        actions={
          <Button asChild disabled={!reviewable}>
            <Link href="/vocabulary/review" data-testid="start-review">
              <Layers /> {t("vocabulary.startReview")}
              {reviewable > 0 && <Badge className="bg-primary-foreground/20 text-primary-foreground">{reviewable}</Badge>}
            </Link>
          </Button>
        }
      />

      <div className="mb-3 space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("vocabulary.search")} className="ps-9" aria-label={t("vocabulary.search")} />
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist">
          {STATUSES.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={status === s}
              onClick={() => setStatus(s)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                status === s ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {s === "all" ? t("common.all") : t(`vocabulary.status.${s}`)}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : error ? (
        <ErrorState message={t("common.error")} onRetry={() => refetch()} retryLabel={t("common.retry")} />
      ) : !data?.length ? (
        <EmptyState icon={<Languages />} title={t("vocabulary.empty")} description={t("vocabulary.emptyHint")} />
      ) : (
        <ul className="divide-y rounded-xl border bg-card" data-testid="vocabulary-list">
          {data.map((v) => (
            <li key={v.id}>
              <button type="button" onClick={() => setOpenId(v.id)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-accent/50">
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-2" dir="ltr">
                    <span className="truncate font-semibold" lang="en">{v.lemma}</span>
                    {v.part_of_speech && <span className="shrink-0 text-xs text-muted-foreground">{v.part_of_speech}</span>}
                  </p>
                  <p dir="rtl" lang="he" className="truncate text-start text-sm text-muted-foreground">{v.translation_he}</p>
                </div>
                <div className="flex w-20 shrink-0 flex-col items-end gap-1">
                  <Badge variant={STATUS_VARIANT[v.status as keyof typeof STATUS_VARIANT]}>{t(`vocabulary.status.${v.status}`)}</Badge>
                  <Progress value={v.mastery_level} className="h-1" />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {openId && <VocabularyDetail id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function VocabularyDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const supabase = getSupabaseBrowserClient();
  const { data, isLoading } = useQuery({
    queryKey: ["vocabulary-detail", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vocabulary")
        .select("*, vocabulary_cards(direction, due, state, reps, lapses, stability), vocabulary_occurrences(id, sentence, chapter_label, created_at, books(title))")
        .eq("id", id)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const [draft, setDraft] = useState<null | { word: string; lemma: string; translation_he: string; definition_en: string; part_of_speech: string; notes: string }>(null);
  const form = draft ?? (data ? {
    word: data.word, lemma: data.lemma, translation_he: data.translation_he, definition_en: data.definition_en ?? "",
    part_of_speech: data.part_of_speech ?? "", notes: data.notes ?? "",
  } : null);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary });
    queryClient.invalidateQueries({ queryKey: queryKeys.vocabularyIndex });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!form) return;
      const { error } = await supabase.from("vocabulary").update({
        word: form.word.trim(), lemma: form.lemma.trim(), translation_he: form.translation_he.trim(),
        definition_en: form.definition_en.trim() || null, part_of_speech: form.part_of_speech.trim() || null, notes: form.notes.trim() || null,
      }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("common.saved"));
      invalidate();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("vocabulary").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePractice = useMutation({
    mutationFn: async (skip: boolean) => {
      const { error } = await supabase.from("vocabulary").update({ skip_practice: skip }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vocabulary-detail", id] });
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cards = data?.vocabulary_cards ?? [];
  const nextDue = cards.filter((c) => c.state !== 0).map((c) => new Date(c.due).getTime()).sort((a, b) => a - b)[0];
  // Book sentences are listed under "Source"; older entries also stored them as examples.
  const sources = new Set((data?.vocabulary_occurrences ?? []).map((o) => o.sentence.trim()));
  const examples = ((Array.isArray(data?.examples) ? data.examples : []) as { en?: string; he?: string; source?: string }[])
    .filter((ex) => ex.en && ex.source !== "book" && !sources.has(ex.en.trim()));
  const family = parseWordFamily(data?.word_family);
  const dateFmt = new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-GB", { dateStyle: "medium" });
  const set = (k: keyof NonNullable<typeof form>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft({ ...form!, [k]: e.target.value });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="bottom" closeLabel={t("common.close")} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" dir="ltr">
            {data?.lemma ?? "…"}
            {data && canSpeak() && (
              <Button variant="ghost" size="icon-sm" aria-label={t("translate.pronounce")} onClick={() => speak(data.lemma)}><Volume2 /></Button>
            )}
          </DialogTitle>
        </DialogHeader>
        {isLoading || !form || !data ? (
          <Skeleton className="h-40" />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-lg bg-muted p-2"><p className="text-muted-foreground">{t("vocabulary.mastery")}</p><p className="text-base font-semibold">{data.mastery_level}%</p></div>
              <div className="rounded-lg bg-muted p-2"><p className="text-muted-foreground">{t("vocabulary.reviews")}</p><p className="text-base font-semibold">{cards.reduce((n, c) => n + c.reps, 0)}</p></div>
              <div className="rounded-lg bg-muted p-2"><p className="text-muted-foreground">{t("vocabulary.nextReview")}</p><p className="text-sm font-semibold">{nextDue ? dateFmt.format(nextDue) : t("vocabulary.never")}</p></div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm" data-testid="practice-toggle">
              <span className={data.skip_practice ? "text-muted-foreground" : ""}>{t(data.skip_practice ? "vocabulary.skipped" : "vocabulary.inPractice")}</span>
              <Button size="sm" variant="outline" disabled={togglePractice.isPending} onClick={() => togglePractice.mutate(!data.skip_practice)}>
                {data.skip_practice ? <Eye /> : <EyeOff />} {t(data.skip_practice ? "vocabulary.practiseAgain" : "vocabulary.skipPractice")}
              </Button>
            </div>

            <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <div className="space-y-1"><Label htmlFor="v-word">{t("vocabulary.word")}</Label><Input id="v-word" dir="ltr" value={form.word} onChange={set("word")} required /></div>
              <div className="space-y-1"><Label htmlFor="v-lemma">{t("vocabulary.lemma")}</Label><Input id="v-lemma" dir="ltr" value={form.lemma} onChange={set("lemma")} required /></div>
              <div className="col-span-2 space-y-1"><Label htmlFor="v-he">{t("vocabulary.translation")}</Label><Input id="v-he" dir="rtl" lang="he" value={form.translation_he} onChange={set("translation_he")} required /></div>
              <div className="space-y-1"><Label htmlFor="v-pos">{t("vocabulary.pos")}</Label><Input id="v-pos" dir="ltr" value={form.part_of_speech} onChange={set("part_of_speech")} /></div>
              <div className="col-span-2 space-y-1"><Label htmlFor="v-def">{t("vocabulary.definition")}</Label><Textarea id="v-def" dir="ltr" className="min-h-16" value={form.definition_en} onChange={set("definition_en")} /></div>
              <div className="col-span-2 space-y-1"><Label htmlFor="v-notes">{t("vocabulary.notes")}</Label><Textarea id="v-notes" dir="auto" className="min-h-16" value={form.notes} onChange={set("notes")} /></div>
              <DialogFooter className="col-span-2">
                <Button type="button" variant="ghost" className="text-destructive sm:me-auto" onClick={() => window.confirm(t("vocabulary.deleteConfirm", { word: data.lemma })) && remove.mutate()}>
                  <Trash2 /> {t("common.delete")}
                </Button>
                <Button type="submit" disabled={save.isPending || !draft}>{save.isPending ? t("common.saving") : t("common.save")}</Button>
              </DialogFooter>
            </form>

            {family.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">{t("translate.wordFamily")}</h3>
                <WordFamily items={family} />
              </section>
            )}
            {examples.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">{t("vocabulary.examples")}</h3>
                <ul className="space-y-1.5 text-sm" dir="ltr">
                  {examples.slice(0, 4).map((ex, i) => (
                    <li key={i} className="rounded-md bg-muted/60 p-2"><p lang="en">{ex.en}</p>{ex.he && <p dir="rtl" lang="he" className="text-muted-foreground">{ex.he}</p>}</li>
                  ))}
                </ul>
              </section>
            )}
            {data.vocabulary_occurrences.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">{t("vocabulary.source")}</h3>
                <ul className="space-y-1.5 text-sm">
                  {data.vocabulary_occurrences.map((o) => (
                    <li key={o.id} className="rounded-md border p-2">
                      <p dir="ltr" lang="en" className="italic">{quoted(o.sentence)}</p>
                      <p className="mt-1 text-xs text-muted-foreground" dir="auto">
                        {[o.books?.title, o.chapter_label, dateFmt.format(new Date(o.created_at))].filter(Boolean).join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <p className="text-xs text-muted-foreground">{t("vocabulary.addedOn")}: {dateFmt.format(new Date(data.created_at))}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
