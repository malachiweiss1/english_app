/**
 * Conversation-history monitoring: pure stats + a Markdown export for Muse.
 *
 * Sessions live in the `conversation_sessions` table and are only readable
 * under the owner's own authenticated session (RLS, publishable key). There
 * is deliberately no server endpoint here: the owner reviews these numbers in
 * the app and can export/copy this Markdown to hand to Muse for monitoring
 * of practice volume (הספק) and performance (ביצועים).
 *
 * Both exported functions are pure and take the current time as a parameter
 * so they are deterministic and unit-testable.
 */

import { MISTAKE_CATEGORIES, type ConversationSummary, type MistakeCategory } from "@/lib/ai/schemas";
import { LIVE_SCENARIOS } from "@/lib/live/scenarios";
import type { TranscriptTurn } from "@/lib/live/transcript";

/** One row of `conversation_sessions`, as read by the owner's client. */
export interface ConversationSessionRecord {
  id: string;
  session_date: string;
  scenario: string;
  mode: string;
  duration_seconds: number;
  transcript: TranscriptTurn[];
  corrections: ConversationSummary | null;
  created_at?: string;
}

export interface MistakeCategoryCount {
  category: string;
  count: number;
}

export interface ConversationStats {
  totalSessions: number;
  totalSeconds: number;
  sessionsLast7Days: number;
  minutesLast7Days: number;
  sessionsLast30Days: number;
  /** Consecutive session days ending today or yesterday. */
  currentStreakDays: number;
  byScenario: Record<string, number>;
  byMode: Record<string, number>;
  totalMistakes: number;
  totalVocabulary: number;
  avgMistakesPerSession: number;
  avgDurationSeconds: number;
  totalUserWords: number;
  totalModelWords: number;
  /** User words / all transcript words; 0 when there are no words at all. */
  userTalkShare: number;
  topMistakeCategories: MistakeCategoryCount[];
}

const DAY_MS = 86_400_000;
/** A single session's transcript is capped in the export only if absurd. */
const MAX_TRANSCRIPT_CHARS_PER_SESSION = 20_000;

export const EMPTY_SUMMARY: ConversationSummary = { summary_he: "", mistakes: [], vocabulary: [] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The session's summary, tolerating null/malformed corrections as empty. */
export function sessionSummary(session: ConversationSessionRecord): ConversationSummary {
  const raw: unknown = session.corrections;
  if (!isRecord(raw)) return EMPTY_SUMMARY;
  const mistakes = Array.isArray(raw.mistakes)
    ? raw.mistakes.filter(isRecord).map((m) => ({
        original: asString(m.original),
        corrected: asString(m.corrected),
        explanation: asString(m.explanation),
        category: (MISTAKE_CATEGORIES as readonly string[]).includes(asString(m.category))
          ? (asString(m.category) as MistakeCategory)
          : ("other" as MistakeCategory),
      }))
    : [];
  const vocabulary = Array.isArray(raw.vocabulary)
    ? raw.vocabulary.filter(isRecord).map((v) => ({
        word: asString(v.word),
        meaning_he: asString(v.meaning_he),
        example: asString(v.example),
      }))
    : [];
  return { summary_he: asString(raw.summary_he), mistakes, vocabulary };
}

/** The session's transcript turns, tolerating malformed rows. */
export function sessionTranscript(session: ConversationSessionRecord): TranscriptTurn[] {
  const raw: unknown = session.transcript;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isRecord)
    .map((t) => ({ role: t.role === "model" ? ("model" as const) : ("user" as const), text: asString(t.text) }))
    .filter((t) => t.text.trim());
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Day number (UTC) for a "YYYY-MM-DD" session date, or null if unparseable. */
function dayNumberOfDate(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return null;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
}

function dayNumberOfInstant(instant: Date): number {
  return Math.floor(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate()) / DAY_MS);
}

export function computeConversationStats(sessions: ConversationSessionRecord[], now: Date): ConversationStats {
  const today = dayNumberOfInstant(now);
  const byScenario: Record<string, number> = Object.fromEntries(LIVE_SCENARIOS.map((s) => [s, 0]));
  const byMode: Record<string, number> = { voice: 0, typed: 0 };
  const categoryCounts = new Map<string, number>();
  const sessionDays = new Set<number>();

  let totalSeconds = 0;
  let secondsLast7Days = 0;
  let sessionsLast7Days = 0;
  let sessionsLast30Days = 0;
  let totalMistakes = 0;
  let totalVocabulary = 0;
  let totalUserWords = 0;
  let totalModelWords = 0;

  for (const session of sessions) {
    const seconds = Number.isFinite(session.duration_seconds) ? Math.max(0, session.duration_seconds) : 0;
    totalSeconds += seconds;
    byScenario[session.scenario] = (byScenario[session.scenario] ?? 0) + 1;
    byMode[session.mode] = (byMode[session.mode] ?? 0) + 1;

    const day = dayNumberOfDate(session.session_date);
    if (day !== null) {
      sessionDays.add(day);
      if (day >= today - 6 && day <= today) {
        sessionsLast7Days += 1;
        secondsLast7Days += seconds;
      }
      if (day >= today - 29 && day <= today) sessionsLast30Days += 1;
    }

    const summary = sessionSummary(session);
    totalMistakes += summary.mistakes.length;
    totalVocabulary += summary.vocabulary.length;
    for (const mistake of summary.mistakes) {
      categoryCounts.set(mistake.category, (categoryCounts.get(mistake.category) ?? 0) + 1);
    }

    for (const turn of sessionTranscript(session)) {
      if (turn.role === "user") totalUserWords += countWords(turn.text);
      else totalModelWords += countWords(turn.text);
    }
  }

  // Streak: consecutive session days ending today, or yesterday if today has
  // no session yet (the day isn't over).
  let currentStreakDays = 0;
  let cursor = sessionDays.has(today) ? today : today - 1;
  while (sessionDays.has(cursor)) {
    currentStreakDays += 1;
    cursor -= 1;
  }

  const totalWords = totalUserWords + totalModelWords;
  const count = sessions.length;
  return {
    totalSessions: count,
    totalSeconds,
    sessionsLast7Days,
    minutesLast7Days: Math.round((secondsLast7Days / 60) * 10) / 10,
    sessionsLast30Days,
    currentStreakDays,
    byScenario,
    byMode,
    totalMistakes,
    totalVocabulary,
    avgMistakesPerSession: count ? Math.round((totalMistakes / count) * 100) / 100 : 0,
    avgDurationSeconds: count ? Math.round(totalSeconds / count) : 0,
    totalUserWords,
    totalModelWords,
    userTalkShare: totalWords ? Math.round((totalUserWords / totalWords) * 1000) / 1000 : 0,
    topMistakeCategories: [...categoryCounts.entries()]
      .map(([category, n]) => ({ category, count: n }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category))
      .slice(0, 5),
  };
}

const SCENARIO_LABELS_HE: Record<string, string> = {
  free: "שיחה חופשית",
  job_interview: "ראיון עבודה",
  travel: "טיול",
  small_talk: "שיחת חולין",
  debate: "דיבייט",
};

function volumeLines(stats: ConversationStats): string[] {
  const scenarioParts = Object.entries(stats.byScenario)
    .filter(([, n]) => n > 0)
    .map(([key, n]) => `${SCENARIO_LABELS_HE[key] ?? key}: ${n}`);
  return [
    `- סך הכול שיחות: ${stats.totalSessions}`,
    `- סך הכול זמן שיחה: ${formatMinutes(stats.totalSeconds)} דקות`,
    `- ב־7 הימים האחרונים: ${stats.sessionsLast7Days} שיחות, ${stats.minutesLast7Days} דקות`,
    `- ב־30 הימים האחרונים: ${stats.sessionsLast30Days} שיחות`,
    `- רצף ימים נוכחי: ${stats.currentStreakDays}`,
    `- לפי נושא: ${scenarioParts.length ? scenarioParts.join(", ") : "—"}`,
    `- לפי אופן: קוליות ${stats.byMode.voice ?? 0}, בהקלדה ${stats.byMode.typed ?? 0}`,
  ];
}

function performanceLines(stats: ConversationStats): string[] {
  const categoryParts = stats.topMistakeCategories.map((c) => `${c.category}: ${c.count}`);
  return [
    `- משך שיחה ממוצע: ${formatMinutes(stats.avgDurationSeconds)} דקות`,
    `- טעויות: ${stats.totalMistakes} סך הכול, ממוצע ${stats.avgMistakesPerSession} לשיחה`,
    `- קטגוריות טעויות מובילות: ${categoryParts.length ? categoryParts.join(", ") : "—"}`,
    `- פריטי אוצר מילים בסיכומים: ${stats.totalVocabulary}`,
    `- מילים של הלומד בתמלילים: ${stats.totalUserWords} · מילים של השותף: ${stats.totalModelWords}`,
    `- חלק הדיבור של הלומד: ${Math.round(stats.userTalkShare * 100)}% מהמילים`,
  ];
}

function formatMinutes(seconds: number): string {
  const minutes = seconds / 60;
  return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
}

function newestFirst(sessions: ConversationSessionRecord[]): ConversationSessionRecord[] {
  return [...sessions].sort((a, b) => {
    const byCreated = (b.created_at ?? "").localeCompare(a.created_at ?? "");
    return byCreated !== 0 ? byCreated : b.session_date.localeCompare(a.session_date);
  });
}

/**
 * Markdown export of the whole history for Muse's monitoring: aggregate
 * volume/performance numbers first, then every session with its summary,
 * mistakes, vocabulary and full transcript (newest first).
 */
export function buildClaudeExport(sessions: ConversationSessionRecord[], generatedAt: Date): string {
  const stats = computeConversationStats(sessions, generatedAt);
  const lines: string[] = [];

  lines.push("# היסטוריית שיחות אנגלית — ייצוא לניטור של Muse");
  lines.push("");
  lines.push(`- תאריך ייצוא: ${generatedAt.toISOString().slice(0, 10)}`);
  lines.push("- נוצר מתוך אפליקציית English Journey, מהחשבון המחובר של הלומד, לצורך מעקב של Muse אחרי הספק וביצועים.");
  lines.push("");

  lines.push("## סיכום — הספק");
  lines.push(...volumeLines(stats));
  lines.push("");

  lines.push("## סיכום — ביצועים");
  lines.push(...performanceLines(stats));
  lines.push("");

  for (const session of newestFirst(sessions)) {
    const summary = sessionSummary(session);
    const scenarioLabel = SCENARIO_LABELS_HE[session.scenario] ?? session.scenario;
    const modeLabel = session.mode === "typed" ? "בהקלדה" : "קולית";
    lines.push(`## שיחה — ${session.session_date} · ${scenarioLabel} · ${modeLabel} · ${formatMinutes(Math.max(0, session.duration_seconds || 0))} דקות`);
    lines.push("");
    if (summary.summary_he) {
      lines.push(`**סיכום:** ${summary.summary_he}`);
      lines.push("");
    }
    if (summary.mistakes.length > 0) {
      lines.push("**טעויות עיקריות:**");
      for (const m of summary.mistakes) lines.push(`- \`${m.original}\` → \`${m.corrected}\` (${m.category})`);
      lines.push("");
    }
    if (summary.vocabulary.length > 0) {
      lines.push("**אוצר מילים:**");
      for (const v of summary.vocabulary) lines.push(`- **${v.word}** — ${v.meaning_he}`);
      lines.push("");
    }
    const turns = sessionTranscript(session);
    if (turns.length > 0) {
      lines.push("**תמליל:**");
      let used = 0;
      let truncated = false;
      for (const turn of turns) {
        const line = turn.role === "user" ? `**Learner:** ${turn.text}` : `**Partner:** ${turn.text}`;
        if (used + line.length > MAX_TRANSCRIPT_CHARS_PER_SESSION) {
          truncated = true;
          break;
        }
        used += line.length;
        lines.push(line);
      }
      if (truncated) lines.push("_(התמליל קוצר בייצוא — השיחה ארוכה במיוחד.)_");
      lines.push("");
    }
  }

  return lines.join("\n");
}

export interface ConversationReportEmail {
  subject: string;
  text: string;
}

/**
 * The per-session report email (plain text) sent to the owner's own inbox
 * after a conversation ends, so Muse can monitor practice from there.
 * `history` is the owner's saved sessions INCLUDING this one when the server
 * could load them; pass null when it could not — the aggregate section then
 * covers this session only and says so, rather than faking totals.
 */
export function buildConversationReportEmail(
  session: ConversationSessionRecord,
  history: ConversationSessionRecord[] | null,
): ConversationReportEmail {
  const summary = sessionSummary(session);
  const hasSummary = Boolean(session.corrections);
  const durationMinutes = Math.round(Math.max(0, session.duration_seconds || 0) / 60);
  const subject = `[English Journey] Conversation report · ${session.scenario} · ${durationMinutes} min · ${session.session_date}`;

  const scenarioLabel = SCENARIO_LABELS_HE[session.scenario] ?? session.scenario;
  const modeLabel = session.mode === "typed" ? "בהקלדה" : "קולית";
  const lines: string[] = [];

  lines.push(`דוח שיחה — English Journey · ${session.session_date} · ${scenarioLabel} · ${modeLabel} · ${durationMinutes} דקות`);
  lines.push("");
  lines.push("סיכום:");
  lines.push(hasSummary && summary.summary_he ? summary.summary_he : "לא הופק סיכום לשיחה זו (כנראה הייתה קצרה מדי).");
  lines.push("");

  lines.push("טעויות עיקריות:");
  if (hasSummary && summary.mistakes.length > 0) {
    for (const m of summary.mistakes) {
      lines.push(`- ${m.original} → ${m.corrected} (${m.category})`);
      if (m.explanation) lines.push(`  ${m.explanation}`);
    }
  } else {
    lines.push("- לא נרשמו טעויות.");
  }
  lines.push("");

  lines.push("אוצר מילים:");
  if (hasSummary && summary.vocabulary.length > 0) {
    for (const v of summary.vocabulary) lines.push(`- ${v.word} — ${v.meaning_he} — ${v.example}`);
  } else {
    lines.push("- לא נרשמו מילים חדשות.");
  }
  lines.push("");

  const aggregateSessions = history && history.length > 0 ? history : [session];
  const stats = computeConversationStats(aggregateSessions, new Date(`${session.session_date}T12:00:00Z`));
  lines.push("נתונים מצטברים (עד שיחה זו):");
  if (!history || history.length === 0) {
    lines.push("- הערה: ההיסטוריה המלאה לא הייתה זמינה בשרת — הנתונים להלן מתייחסים לשיחה זו בלבד.");
  }
  lines.push(...volumeLines(stats));
  lines.push(...performanceLines(stats));
  lines.push("");

  lines.push("תמליל מלא:");
  const turns = sessionTranscript(session);
  if (turns.length > 0) {
    for (const turn of turns) lines.push(`${turn.role === "user" ? "Learner" : "Partner"}: ${turn.text}`);
  } else {
    lines.push("(אין תמליל)");
  }

  return { subject, text: lines.join("\n") };
}
