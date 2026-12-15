"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { LogOut } from "lucide-react";
import { apiFetch, queryKeys, requireUserId, useAiStatus, useSession, useSettings, useUpdateSettings, type DailyGoal } from "@/lib/data/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { MEMORY_PREFIX } from "@/lib/reader/translation-memory";
import { PASSAGES_PREFIX } from "@/lib/reader/translated-passages";
import { useT } from "@/lib/i18n/context";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { ErrorState, Progress, SegmentedControl, Skeleton, Spinner, Switch } from "@/components/ui/misc";

const GOAL_TYPES = ["reading_words", "reading_minutes", "new_words", "reviews", "translations", "comprehension", "exercises"] as const;

function timezones(current: string): string[] {
  const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["Asia/Jerusalem", "UTC"];
  return list.includes(current) ? list : [current, ...list];
}

function Section({ title, children, hint }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </Card>
  );
}

/** A number input that commits on blur/Enter and clamps to [min, max]. */
function NumberField({ id, label, value, min, max, onCommit }: { id: string; label: string; value: number; min: number; max: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = React.useState(String(value));
  const [prevValue, setPrevValue] = React.useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setDraft(String(value));
  }
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n)) return setDraft(String(value));
    const clamped = Math.min(max, Math.max(min, n));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      />
    </div>
  );
}

export function SettingsView() {
  const { t, locale, setLocale } = useT();
  const { setTheme } = useTheme();
  const { data: session } = useSession();
  const { data: settings, isLoading, isError, refetch } = useSettings();
  const update = useUpdateSettings();
  const ai = useAiStatus();
  const goals = useGoals();
  const queryClient = useQueryClient();

  const save = (patch: Parameters<typeof update.mutate>[0]) =>
    update.mutate(patch, {
      onSuccess: () => toast.success(t("settings.saved")),
      onError: (e) => toast.error(e.message),
    });

  const saveGoal = useMutation({
    mutationFn: async (goal: { goal_type: string; target: number; xp_reward: number; is_active: boolean; sort_order: number }) => {
      const userId = await requireUserId();
      const { error } = await getSupabaseBrowserClient()
        .from("daily_goals")
        .upsert({ user_id: userId, ...goal }, { onConflict: "user_id,goal_type" });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("settings.saved"));
      queryClient.invalidateQueries({ queryKey: queryKeys.goals });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
    onError: (e) => toast.error(e.message),
  });

  const tzList = React.useMemo(() => timezones(settings?.timezone ?? "Asia/Jerusalem"), [settings?.timezone]);

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-40" /><Skeleton className="h-48" /><Skeleton className="h-64" /></div>;
  if (isError || !settings) return <ErrorState message={t("common.error")} onRetry={() => refetch()} retryLabel={t("common.retry")} />;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title={t("settings.title")} />

      <Section title={t("settings.language")}>
        <SegmentedControl
          value={locale}
          onChange={(v) => { setLocale(v); save({ ui_language: v }); }}
          options={[{ value: "en", label: "English" }, { value: "he", label: "עברית" }]}
        />
        <div className="space-y-2">
          <Label>{t("settings.theme")}</Label>
          <SegmentedControl
            value={settings.theme as "system" | "light" | "dark"}
            onChange={(v) => { setTheme(v); save({ theme: v }); }}
            options={(["system", "light", "dark"] as const).map((v) => ({ value: v, label: t(`settings.themes.${v}`) }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tz">{t("settings.timezone")}</Label>
          <NativeSelect id="tz" value={settings.timezone} onChange={(e) => save({ timezone: e.target.value })}>
            {tzList.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
          </NativeSelect>
          <p className="text-xs text-muted-foreground">{t("settings.timezoneHint")}</p>
        </div>
      </Section>

      <Section title={t("settings.dailyGoals")}>
        {goals.isLoading && <Skeleton className="h-40" />}
        {goals.data && (
          <ul className="space-y-3">
            {GOAL_TYPES.map((type, index) => {
              const g = goals.data.find((x) => x.goal_type === type);
              const current = { goal_type: type, target: g?.target ?? 1, xp_reward: g?.xp_reward ?? 10, is_active: g?.is_active ?? false, sort_order: g?.sort_order ?? index + 1 };
              return (
                <li key={type} className="grid grid-cols-[auto_1fr] items-end gap-x-3 gap-y-2 border-b pb-3 last:border-0 sm:grid-cols-[auto_1fr_6rem_6rem]">
                  <Switch
                    className="mb-2"
                    checked={current.is_active}
                    onCheckedChange={(v) => saveGoal.mutate({ ...current, is_active: v })}
                    aria-label={`${t("settings.active")}: ${t(`goals.${type}`, { n: current.target })}`}
                  />
                  <p className="mb-2 text-sm">{t(`goals.${type}`, { n: current.target })}</p>
                  <div className="col-span-2 grid grid-cols-2 gap-3 sm:col-span-2">
                    <NumberField id={`goal-${type}-target`} label={t("settings.target")} value={current.target} min={1} max={type === "reading_words" ? 100000 : type === "reading_minutes" ? 240 : 200} onCommit={(v) => saveGoal.mutate({ ...current, target: v })} />
                    <NumberField id={`goal-${type}-xp`} label={t("settings.xpReward")} value={current.xp_reward} min={0} max={100} onCommit={(v) => saveGoal.mutate({ ...current, xp_reward: v })} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title={t("settings.weeklyGoals")}>
        <div className="grid grid-cols-3 gap-3">
          <NumberField id="w-xp" label={t("weekly.xp")} value={settings.weekly_xp_goal} min={0} max={100000} onCommit={(v) => save({ weekly_xp_goal: v })} />
          <NumberField id="w-min" label={t("weekly.reading_minutes")} value={settings.weekly_reading_minutes_goal} min={0} max={10000} onCommit={(v) => save({ weekly_reading_minutes_goal: v })} />
          <NumberField id="w-words" label={t("weekly.new_words")} value={settings.weekly_new_words_goal} min={0} max={10000} onCommit={(v) => save({ weekly_new_words_goal: v })} />
        </div>
      </Section>

      <Section title={t("settings.learning")}>
        <NumberField id="new-cards" label={t("settings.newCardsPerDay")} value={settings.new_cards_per_day} min={0} max={200} onCommit={(v) => save({ new_cards_per_day: v })} />
        <label className="flex items-center justify-between gap-3 text-sm">
          {t("settings.chatCorrections")}
          <Switch checked={settings.chat_corrections} onCheckedChange={(v) => save({ chat_corrections: v })} />
        </label>
      </Section>

      <Section title={t("settings.ai")} hint={t("settings.aiHint")}>
        {ai.data && (
          <div className="space-y-3 text-sm">
            {!ai.data.configured && <p className="rounded-lg bg-warning/15 p-3">{t("settings.notConfigured")}</p>}
            {ai.data.quotaExhausted && <p className="rounded-lg bg-warning/15 p-3">{t("settings.quotaExhausted")}</p>}
            <p><span className="text-muted-foreground">{t("settings.model")}: </span><code>{ai.data.model}</code></p>
            <div>
              <div className="mb-1 flex justify-between">
                <span>{t("settings.usedToday")}</span>
                <span className="tabular-nums" data-testid="ai-usage">{ai.data.usedToday}/{ai.data.limit}</span>
              </div>
              <Progress value={(ai.data.usedToday / Math.max(1, ai.data.limit)) * 100} />
            </div>
          </div>
        )}
        <ModelList />
        <NumberField id="ai-limit" label={t("settings.limit")} value={settings.ai_daily_limit} min={0} max={10000} onCommit={(v) => save({ ai_daily_limit: v })} />
      </Section>

      <Section title={t("settings.account")}>
        <p className="text-sm text-muted-foreground">{session?.email}</p>
        <form action="/auth/signout" method="post" onSubmit={clearPrivateCaches}>
          <Button type="submit" variant="outline"><LogOut /> {t("common.signOut")}</Button>
        </form>
      </Section>
    </div>
  );
}

interface ModelsResponse { current: string; currentAvailable: boolean; models: { name: string; displayName: string }[] }

/** Lists the models the server's Gemini key can use (helps choose GEMINI_MODEL). */
function ModelList() {
  const { t } = useT();
  const models = useMutation({ mutationFn: () => apiFetch<ModelsResponse>("/api/ai/models") });
  return (
    <div className="space-y-2 text-sm">
      <Button variant="outline" size="sm" onClick={() => models.mutate()} disabled={models.isPending}>
        {models.isPending ? <Spinner className="size-4" /> : null} {t("settings.checkModels")}
      </Button>
      {models.isError && <p className="text-destructive">{(models.error as Error).message}</p>}
      {models.data && (
        <div className="space-y-2 rounded-lg bg-muted/50 p-3">
          {!models.data.currentAvailable && <p className="font-medium text-destructive">{t("settings.modelMissing")} ({models.data.current})</p>}
          <p className="font-medium">{t("settings.availableModels")}</p>
          <ul className="space-y-1" dir="ltr" data-testid="model-list">
            {models.data.models.map((m) => (
              <li key={m.name} className="select-all">
                <code className={m.name === models.data.current ? "font-bold text-success" : undefined}>{m.name}</code>
                {m.displayName && <span className="text-muted-foreground"> — {m.displayName}</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t("settings.modelHint")}</p>
        </div>
      )}
    </div>
  );
}

/** Removes downloaded books and cached pages from this device on sign-out (privacy). */
function clearPrivateCaches() {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "clear-user-caches" });
    void caches?.delete("ej-books-v1");
    for (const key of Object.keys(localStorage)) if (key.startsWith("ej:recap:") || key.startsWith(MEMORY_PREFIX) || key.startsWith(PASSAGES_PREFIX)) localStorage.removeItem(key);
  } catch {
    // Best effort: signing out must never be blocked.
  }
}

function useGoals() {
  return useQuery({
    queryKey: queryKeys.goals,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient().from("daily_goals").select("*").order("sort_order");
      if (error) throw error;
      return data as DailyGoal[];
    },
  });
}
