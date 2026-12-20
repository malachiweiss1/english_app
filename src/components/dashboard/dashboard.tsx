"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CalendarCheck, CheckCircle2, ChevronRight, Circle, Flame, Layers, Settings, Sparkles, Trophy } from "lucide-react";
import { useDashboard, useSignedUrl } from "@/lib/data/hooks";
import { useDailyState, useDailyTarget } from "@/lib/daily/session";
import { missingDatabaseUpdates } from "@/lib/data/db-status";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { summarizeGoals, type GoalType } from "@/lib/gamification";
import { useT } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { AchievementIcon } from "@/components/app/achievement-icon";
import { PRACTICE_ITEMS } from "@/components/practice/practice-hub";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState, ErrorState, Progress, Skeleton } from "@/components/ui/misc";

function greetingKey(hour: number) {
  if (hour < 12) return "home.morning";
  if (hour < 18) return "home.afternoon";
  return "home.evening";
}

export function Dashboard() {
  const { t, locale } = useT();
  const { data, isLoading, isError, refetch } = useDashboard();

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-36" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div>
        <Skeleton className="h-56" />
      </div>
    );
  }
  if (isError || !data) return <ErrorState message={t("common.error")} onRetry={() => refetch()} retryLabel={t("common.retry")} />;

  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: data.timezone }).format(new Date()));
  const goals = summarizeGoals(data.goals);
  const levelRatio = (data.total_xp - data.level_floor_xp) / Math.max(1, data.next_level_xp - data.level_floor_xp);
  const reviewCount = data.due_reviews + data.new_cards_available;
  const weekMax = Math.max(1, ...data.week.map((d) => d.xp));
  const dayFmt = new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-US", { weekday: "narrow", timeZone: "UTC" });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t(greetingKey(hour))}
        subtitle={t("appName")}
        actions={
          <Button asChild variant="ghost" size="icon" className="md:hidden" aria-label={t("common.settings")}>
            <Link href="/settings"><Settings /></Link>
          </Button>
        }
      />

      <DatabaseUpdateNotice />
      <DailyCard />

      {/* Continue reading */}
      {data.current_book ? (
        <ContinueReading book={data.current_book} />
      ) : (
        <EmptyState
          icon={<BookOpen />}
          title={t("home.noBook")}
          description={t("home.uploadFirst")}
          action={<Button asChild><Link href="/library">{t("home.addBook")}</Link></Button>}
        />
      )}

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("home.todayXp")}</p>
          <p className="text-2xl font-bold tabular-nums" data-testid="today-xp">{data.today_xp} <span className="text-sm font-medium text-muted-foreground">XP</span></p>
          <p className="text-xs text-muted-foreground">{t("home.totalXp")}: <span className="tabular-nums">{data.total_xp}</span></p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("home.level")}</p>
          <p className="text-2xl font-bold tabular-nums">{data.level}</p>
          <Progress value={levelRatio * 100} className="mt-1 h-1.5" indicatorClassName="bg-xp" aria-label={t("home.level")} />
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">{data.total_xp - data.level_floor_xp} / {data.next_level_xp - data.level_floor_xp}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("home.streak")}</p>
          <p className="flex items-center gap-1 text-2xl font-bold tabular-nums">
            <Flame className={cn("size-6", data.current_streak > 0 ? "text-streak" : "text-muted-foreground")} aria-hidden="true" />
            <span data-testid="streak">{data.current_streak}</span>
          </p>
          <p className="text-xs text-muted-foreground">{t("home.longest", { n: data.longest_streak })}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("home.mastered")}</p>
          <p className="text-2xl font-bold tabular-nums">{data.mastered_words}</p>
          <p className="text-xs text-muted-foreground">{t("home.ofTotal", { n: data.total_words })}</p>
        </Card>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Daily challenge */}
        <Card className="p-5" data-testid="daily-challenge">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">{t("home.dailyChallenge")}</h2>
            <Badge variant={goals.allDone ? "success" : "xp"} className="tabular-nums">{goals.earnedXp}/{goals.totalXp} XP</Badge>
          </div>
          <Progress value={goals.ratio * 100} className="mb-3" indicatorClassName={goals.allDone ? "bg-success" : "bg-xp"} />
          {goals.allDone && <p className="mb-2 text-sm font-medium text-success">{t("home.allDone")}</p>}
          <ul className="space-y-2.5">
            {data.goals.map((g) => {
              const done = g.value >= g.target;
              return (
                <li key={g.goal_type}>
                  <Link
                    href={goalHref(g.goal_type, data.current_book?.id)}
                    className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    data-testid={`goal-${g.goal_type}`}
                  >
                    {done ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden="true" /> : <Circle className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
                    <span className={cn("flex-1", done && "text-muted-foreground line-through")}>{t(`goals.${g.goal_type}`, { n: g.target.toLocaleString(locale) })}</span>
                    <span className="tabular-nums text-muted-foreground">{Math.min(g.value, g.target).toLocaleString(locale)}/{g.target.toLocaleString(locale)}</span>
                    <span className="w-10 text-end text-xs font-medium tabular-nums">+{g.xp_reward}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>

        {/* Reviews */}
        <Card className="flex flex-col p-5">
          <h2 className="mb-1 font-semibold">{t("home.dueReviews")}</h2>
          <div className="flex flex-1 items-center gap-4">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-chart-3/15 text-chart-3"><Layers className="size-7" /></span>
            <div className="flex-1">
              {reviewCount > 0 ? (
                <>
                  <p className="text-3xl font-bold tabular-nums" data-testid="due-reviews">{data.due_reviews}</p>
                  {data.new_cards_available > 0 && <p className="text-sm text-muted-foreground">{t("home.newCards", { n: data.new_cards_available })}</p>}
                </>
              ) : (
                <p className="text-muted-foreground">{t("home.nothingDue")}</p>
              )}
            </div>
            {reviewCount > 0 && (
              <Button asChild>
                <Link href="/vocabulary/review">{t("home.reviewNow")}</Link>
              </Button>
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Weekly activity: one series (XP per day) — no legend, value in tooltip and table semantics. */}
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">{t("home.weeklyActivity")}</h2>
          <div className="flex h-32 items-end gap-2" role="list" aria-label={t("home.weeklyActivity")}>
            {data.week.map((d) => {
              const pct = (d.xp / weekMax) * 100;
              const isToday = d.date === data.date;
              return (
                <div key={d.date} role="listitem" className="group flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${d.date}: ${d.xp} XP · ${Math.round(d.reading_seconds / 60)} ${t("common.minutes")}`}>
                  <span className="text-[10px] tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">{d.xp}</span>
                  <div
                    className={cn("w-full max-w-7 rounded-t-[4px]", isToday ? "bg-primary" : "bg-primary/45")}
                    style={{ height: `${Math.max(d.xp > 0 ? 4 : 2, pct)}%` }}
                    aria-label={`${d.date}: ${d.xp} XP`}
                  />
                  <span className={cn("text-xs", isToday ? "font-semibold" : "text-muted-foreground")}>{dayFmt.format(new Date(`${d.date}T12:00:00Z`))}</span>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Weekly goals */}
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">{t("home.weeklyGoals")}</h2>
          <ul className="space-y-3">
            {(["xp", "reading_minutes", "new_words"] as const).map((k) => {
              const value = data.week_totals[k];
              const target = data.weekly_goals[k];
              return (
                <li key={k}>
                  <div className="mb-1 flex justify-between text-sm">
                    <span>{t(`weekly.${k}`)}</span>
                    <span className="tabular-nums text-muted-foreground">{value}/{target}</span>
                  </div>
                  <Progress value={(value / Math.max(1, target)) * 100} indicatorClassName={value >= target ? "bg-success" : undefined} />
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      {/* Quick practice */}
      <section>
        <h2 className="mb-3 font-semibold">{t("home.quickPractice")}</h2>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {PRACTICE_ITEMS.map(({ key, href, icon: Icon, color }) => (
            <Link key={key} href={href} className="flex flex-col items-center gap-1.5 rounded-xl p-2 text-center text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              <span className={`flex size-11 items-center justify-center rounded-xl ${color}`}><Icon className="size-5" /></span>
              <span className="leading-tight">{t(`practice.types.${key}`)}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* Recent achievements */}
      {data.recent_achievements.length > 0 && (
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">{t("home.recentAchievements")}</h2>
            <Button asChild variant="link" size="sm"><Link href="/progress#achievements"><Trophy /> {t("progress.achievements")}</Link></Button>
          </div>
          <ul className="flex flex-wrap gap-2">
            {data.recent_achievements.map((a) => (
              <li key={a.code}>
                <Badge variant="xp" className="px-3 py-1 text-sm">
                  <AchievementIcon name={a.icon} className="size-4" /> {locale === "he" ? a.title_he : a.title}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="flex items-center justify-center gap-1 pb-2 text-xs text-muted-foreground">
        <Sparkles className="size-3" aria-hidden="true" /> {t("progress.estimatedLevel")}: {data.estimated_level}/6
      </p>
    </div>
  );
}

function ContinueReading({ book }: { book: NonNullable<ReturnType<typeof useDashboard>["data"]>["current_book"] & object }) {
  const { t } = useT();
  const cover = useSignedUrl(book.cover_path);
  const pct = Math.round(book.progress * 100);
  const pageInfo = book.page_count ? Math.max(1, Math.round(book.progress * book.page_count)) : null;
  return (
    <Link href={`/read/${book.id}`} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring" data-testid="continue-reading">
      <Card className="flex gap-4 p-4 transition-colors hover:bg-accent/40">
        <div className="h-28 w-20 shrink-0 overflow-hidden rounded-md bg-muted shadow-sm">
          {cover.data ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage
            <img src={cover.data} alt="" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center text-muted-foreground"><BookOpen /></div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="text-xs font-medium uppercase tracking-wide text-primary">{t("home.continueReading")}</p>
          <p className="truncate text-lg font-semibold">{book.title}</p>
          {book.author && <p className="truncate text-sm text-muted-foreground">{book.author}</p>}
          <div className="mt-auto">
            <div className="mb-1 flex justify-between text-xs text-muted-foreground">
              <span>{pageInfo && book.page_count ? t("reader.page", { n: pageInfo, total: book.page_count }) : ""}</span>
              <span className="tabular-nums">{pct}% {t("home.complete")}</span>
            </div>
            <Progress value={pct} />
          </div>
        </div>
      </Card>
    </Link>
  );
}

/** Where each daily-challenge goal is completed. Reading and new words happen in the current book. */
function goalHref(type: GoalType, bookId?: string): string {
  switch (type) {
    case "reading_words":
    case "reading_minutes":
    case "new_words":
      return bookId ? `/read/${bookId}` : "/library";
    case "reviews":
      return "/vocabulary/review";
    case "translations":
      return "/practice/translation";
    case "comprehension":
      return "/practice/reading_comprehension";
    case "exercises":
      return "/practice";
  }
}

const UPDATES_URL = "https://github.com/malachiweiss1/english_app/blob/claude/sharp-hawking-mj833f/supabase/updates.sql";

/** Shown when the database is missing updates that new features need (supabase/updates.sql not run). */
function DatabaseUpdateNotice() {
  const { t } = useT();
  const { data: missing } = useQuery({
    queryKey: ["db-status"],
    queryFn: () => missingDatabaseUpdates(getSupabaseBrowserClient()),
    staleTime: 10 * 60_000,
  });
  if (!missing?.length) return null;
  return (
    <div role="alert" className="rounded-xl border border-warning/50 bg-warning/10 p-4 text-sm" data-testid="db-update-notice">
      <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4 text-warning" /> {t("dbUpdate.title")}</p>
      <p className="mt-1">{t("dbUpdate.body")}</p>
      <ul className="mt-1 list-disc ps-5 text-muted-foreground">
        {missing.map((m) => <li key={m}>{t(`dbUpdate.items.${m}`)}</li>)}
      </ul>
      <ol className="mt-2 list-decimal ps-5">
        <li>{t("dbUpdate.step1")} <a href={UPDATES_URL} target="_blank" rel="noreferrer" className="font-medium text-primary underline">supabase/updates.sql</a></li>
        <li>{t("dbUpdate.step2")}</li>
        <li>{t("dbUpdate.step3")}</li>
      </ol>
    </div>
  );
}

/** Today's reading: start it, continue it, or see that it is done — with the last summary. */
function DailyCard() {
  const { t } = useT();
  const state = useDailyState();
  const target = useDailyTarget();
  // Before the database update the card stays hidden (the update notice explains).
  if (!state.data) return null;
  const { session, previous } = state.data;
  const done = session?.status === "done";
  // The last summary is the reminder until today's reading is done.
  const reminder = !session || session.status === "marking" || session.status === "reading" ? previous?.summary_he : null;
  return (
    <Link href="/daily" className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring" data-testid="daily-card">
      <Card className={cn("p-4 transition-colors hover:bg-accent/40", done ? "border-success/40" : "border-primary/40 bg-primary/5")}>
        <div className="flex items-center gap-3">
          {done ? <CheckCircle2 className="size-8 shrink-0 text-success" /> : <CalendarCheck className="size-8 shrink-0 text-primary" />}
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t(done ? "daily.card.done" : session ? "daily.card.continue" : "daily.card.start")}</p>
            <p className="text-sm text-muted-foreground">
              {session ? t(`daily.step.${session.status === "done" ? "practice" : session.status}`) : t("daily.card.words", { n: (target.data ?? 200).toLocaleString() })}
              {session?.book_title && <span dir="auto"> · {session.book_title}</span>}
            </p>
          </div>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" />
        </div>
        {done && <p className="mt-2 text-sm font-medium text-primary" data-testid="daily-card-another">+ {t("daily.another")}</p>}
        {reminder && (
          <div className="mt-3 border-t pt-3">
            <p className="mb-1 text-xs font-medium text-primary">{t("daily.previousTitle")}</p>
            <p dir="rtl" lang="he" className="line-clamp-3 font-hebrew text-sm">{reminder}</p>
          </div>
        )}
      </Card>
    </Link>
  );
}
