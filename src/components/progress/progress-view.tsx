"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Lock } from "lucide-react";
import { queryKeys, useStats, type StatsData } from "@/lib/data/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { estimatedBand } from "@/lib/gamification";
import { useT } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { AchievementIcon } from "@/components/app/achievement-icon";
import { Card } from "@/components/ui/card";
import { Badge, ErrorState, Progress, SegmentedControl, Skeleton } from "@/components/ui/misc";

type Range = "7" | "30";

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" } as const;

function ChartCard({ title, hint, children, empty }: { title: string; hint?: string; children: React.ReactNode; empty?: boolean }) {
  const { t } = useT();
  return (
    <Card className="p-4">
      <h2 className="font-semibold">{title}</h2>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-3 h-48" dir="ltr">
        {empty ? <p className="flex h-full items-center justify-center text-sm text-muted-foreground">{t("progress.noData")}</p> : children}
      </div>
    </Card>
  );
}

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: { name?: string; value?: number; color?: string }[]; label?: string; unit?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <p className="mb-1 font-medium">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2">
          {payload.length > 1 && <span className="inline-block size-2 rounded-full" style={{ background: p.color }} />}
          {payload.length > 1 && <span className="text-muted-foreground">{p.name}</span>}
          <span className="font-semibold tabular-nums">{p.value}{unit ? ` ${unit}` : ""}</span>
        </p>
      ))}
    </div>
  );
}

export function ProgressView() {
  const { t, locale } = useT();
  const [range, setRange] = React.useState<Range>("7");
  const { data, isLoading, isError, refetch } = useStats(Number(range));
  const achievements = useAchievements();

  const dateFmt = React.useMemo(
    () => new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-US", range === "7" ? { weekday: "short", timeZone: "UTC" } : { day: "numeric", month: "numeric", timeZone: "UTC" }),
    [locale, range],
  );
  const daily = React.useMemo(
    () => (data?.daily ?? []).map((d) => ({
      ...d,
      label: dateFmt.format(new Date(`${d.date}T12:00:00Z`)),
      accuracy: d.exercises ? Math.round((d.exercises_correct / d.exercises) * 100) : null,
    })),
    [data, dateFmt],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("progress.title")}
        actions={
          <SegmentedControl<Range>
            value={range}
            onChange={setRange}
            options={[{ value: "7", label: t("progress.week") }, { value: "30", label: t("progress.month") }]}
          />
        }
      />

      {isLoading && <div className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-60" />)}</div>}
      {isError && <ErrorState message={t("common.error")} onRetry={() => refetch()} retryLabel={t("common.retry")} />}

      {data && (
        <>
          <Totals data={data} />

          <div className="grid gap-4 md:grid-cols-2">
            <ChartCard title={t("progress.readingTime")} empty={!daily.some((d) => d.reading_minutes > 0)}>
              <ResponsiveContainer>
                <BarChart data={daily} margin={{ top: 4, right: 4, left: -20, bottom: 0 }} barCategoryGap={range === "7" ? "30%" : "15%"}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                  <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={<ChartTooltip unit={t("common.minutes")} />} />
                  <Bar dataKey="reading_minutes" name={t("progress.readingTime")} fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title={t("progress.xpHistory")} empty={!daily.some((d) => d.xp > 0)}>
              <ResponsiveContainer>
                <BarChart data={daily} margin={{ top: 4, right: 4, left: -20, bottom: 0 }} barCategoryGap={range === "7" ? "30%" : "15%"}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                  <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={<ChartTooltip unit="XP" />} />
                  <Bar dataKey="xp" name="XP" fill="var(--chart-3)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <Card className="p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold">{t("progress.vocabGrowth")}</h2>
                {/* Legend: two series, identity never by colour alone. */}
                <div className="flex gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-3 rounded bg-chart-1" />{t("progress.totalWords")}</span>
                  <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-3 rounded bg-chart-2" />{t("progress.masteredWords")}</span>
                </div>
              </div>
              <div className="mt-3 h-48" dir="ltr">
                <ResponsiveContainer>
                  <AreaChart data={daily} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip content={<ChartTooltip />} />
                    <Area type="monotone" dataKey="total_words" name={t("progress.totalWords")} stroke="var(--chart-1)" strokeWidth={2} fill="var(--chart-1)" fillOpacity={0.12} />
                    <Area type="monotone" dataKey="mastered_words" name={t("progress.masteredWords")} stroke="var(--chart-2)" strokeWidth={2} fill="var(--chart-2)" fillOpacity={0.15} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4">
              <h2 className="font-semibold">{t("progress.accuracy")}</h2>
              {data.accuracy_by_type.length === 0 ? (
                <p className="py-16 text-center text-sm text-muted-foreground">{t("progress.noData")}</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {data.accuracy_by_type.map((a) => (
                    <li key={a.type}>
                      <div className="mb-1 flex justify-between text-sm">
                        <span>{t(`practice.types.${a.type}`)}</span>
                        <span className="tabular-nums text-muted-foreground">{Math.round(a.avg_score)}% · {t("progress.attempts", { n: a.attempts })}</span>
                      </div>
                      <Progress value={a.avg_score} />
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 border-t pt-3">
                <p className="text-sm font-medium">{t("progress.retention")}</p>
                <p className="text-xs text-muted-foreground">{t("progress.retentionHint")}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {data.retention.rate === null ? "—" : `${Math.round(data.retention.rate * 100)}%`}
                  <span className="ms-2 text-xs font-normal text-muted-foreground">{data.retention.recalled}/{data.retention.reviews}</span>
                </p>
              </div>
            </Card>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Card className="p-4">
              <h2 className="mb-3 font-semibold">{t("progress.mistakes")}</h2>
              {data.mistakes_by_category.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("progress.noData")}</p>
              ) : (
                <ul className="space-y-2">
                  {(() => {
                    const max = Math.max(...data.mistakes_by_category.map((m) => m.count));
                    return data.mistakes_by_category.map((m) => (
                      <li key={m.category} className="flex items-center gap-3 text-sm">
                        <span className="w-32 shrink-0 truncate">{t(`mistakes.${m.category}`)}</span>
                        <div className="h-2 flex-1 rounded-full bg-muted"><div className="h-full rounded-full bg-chart-4" style={{ width: `${(m.count / max) * 100}%` }} /></div>
                        <span className="w-8 text-end tabular-nums text-muted-foreground">{m.count}</span>
                      </li>
                    ));
                  })()}
                </ul>
              )}
              {data.recent_mistakes.length > 0 && (
                <>
                  <h3 className="mb-2 mt-4 text-sm font-semibold">{t("progress.recentMistakes")}</h3>
                  <ul className="space-y-2 text-sm">
                    {data.recent_mistakes.slice(0, 6).map((m, i) => (
                      <li key={i} className="rounded-lg bg-muted/50 p-2">
                        {m.wrong_text && <p><s className="text-destructive">{m.wrong_text}</s> → <strong>{m.correct_text}</strong></p>}
                        <p className="text-muted-foreground">{m.description}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>

            <Card className="p-4">
              <h2 className="font-semibold">{t("progress.estimatedLevel")}</h2>
              <p className="mt-1 text-3xl font-bold">{data.totals.estimated_level.toFixed(1)} <span className="text-base font-medium text-muted-foreground">/ 6 · ~{estimatedBand(data.totals.estimated_level)}</span></p>
              <p className="text-xs text-muted-foreground">{t("progress.levelDisclaimer")}</p>
              {data.skills.length > 0 && (
                <ul className="mt-4 space-y-2">
                  {data.skills.map((s) => (
                    <li key={s.skill} className="flex items-center gap-3 text-sm">
                      <span className="w-32 shrink-0 truncate">{t(`mistakes.${s.skill}`)}</span>
                      <Progress value={(s.level / 6) * 100} className="flex-1" />
                      <span className="w-10 text-end tabular-nums text-muted-foreground">{s.level.toFixed(1)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mb-2 mt-5 text-sm font-semibold">{t("progress.records")}</h3>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <Record label={t("progress.bestDayXp")} value={`${data.records.best_day_xp} XP`} />
                <Record label={t("progress.bestDayReading")} value={fmtMinutes(data.records.best_day_reading_minutes)} />
                <Record label={t("progress.mostWords")} value={String(data.records.most_words_in_day)} />
                <Record label={t("progress.longestSession")} value={fmtMinutes(data.records.longest_session_minutes)} />
              </dl>
            </Card>
          </div>
        </>
      )}

      <section id="achievements" className="scroll-mt-20">
        <h2 className="mb-3 text-lg font-semibold">{t("progress.achievements")}</h2>
        {achievements.isLoading && <Skeleton className="h-40" />}
        {achievements.data && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {achievements.data.map((a) => (
              <li key={a.code}>
                <Card className={cn("flex h-full flex-col items-center gap-1 p-3 text-center", !a.unlocked_at && "opacity-55")}>
                  <span className={cn("flex size-11 items-center justify-center rounded-full", a.unlocked_at ? "bg-xp/20 text-foreground" : "bg-muted text-muted-foreground")}>
                    {a.unlocked_at ? <AchievementIcon name={a.icon} className="size-5" /> : <Lock className="size-4" aria-label={t("progress.locked")} />}
                  </span>
                  <p className="text-sm font-semibold">{locale === "he" ? a.title_he : a.title}</p>
                  <p className="text-xs text-muted-foreground">{locale === "he" ? a.description_he : a.description}</p>
                  {a.xp_reward > 0 && <Badge variant="outline" className="mt-auto">+{a.xp_reward} XP</Badge>}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function fmtMinutes(minutes: number): string {
  const m = Math.round(minutes);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

function Record({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 p-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Totals({ data }: { data: StatsData }) {
  const { t } = useT();
  const items = [
    { label: t("progress.totalReading"), value: fmtMinutes(data.totals.reading_minutes) },
    { label: t("progress.pagesRead"), value: String(data.totals.pages_read) },
    { label: t("progress.booksCompleted"), value: `${data.totals.books_completed}/${data.totals.books_total}` },
    { label: t("progress.totalWords"), value: `${data.totals.words_total} · ${data.totals.words_mastered} ✓` },
    { label: t("progress.streak"), value: String(data.totals.current_streak) },
    { label: t("progress.longestStreak"), value: String(data.totals.longest_streak) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((i) => (
        <Card key={i.label} className="p-3">
          <p className="text-xs text-muted-foreground">{i.label}</p>
          <p className="text-lg font-bold tabular-nums">{i.value}</p>
        </Card>
      ))}
    </div>
  );
}

function useAchievements() {
  return useQuery({
    queryKey: queryKeys.achievements,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [{ data: all, error }, { data: mine }] = await Promise.all([
        supabase.from("achievements").select("*").order("sort_order"),
        supabase.from("user_achievements").select("achievement_code, unlocked_at"),
      ]);
      if (error) throw error;
      const unlocked = new Map((mine ?? []).map((u) => [u.achievement_code, u.unlocked_at]));
      return (all ?? []).map((a) => ({ ...a, unlocked_at: unlocked.get(a.code) ?? null }));
    },
  });
}
