import { describe, expect, it } from "vitest";
import {
  buildClaudeExport,
  buildConversationReportEmail,
  computeConversationStats,
  type ConversationSessionRecord,
} from "@/lib/live/history";
import {
  gmailSmtpConfig,
  selectReportTransport,
  sendConversationReportEmail,
} from "@/lib/ai/report-email";

const NOW = new Date("2026-12-31T12:00:00Z");

function session(partial: Partial<ConversationSessionRecord> & { id: string }): ConversationSessionRecord {
  return {
    session_date: "2026-12-31",
    scenario: "free",
    mode: "voice",
    duration_seconds: 600,
    transcript: [],
    corrections: null,
    created_at: "2026-12-31T10:00:00Z",
    ...partial,
  };
}

const FIXTURE: ConversationSessionRecord[] = [
  session({
    id: "s1",
    session_date: "2026-12-31",
    scenario: "free",
    mode: "voice",
    duration_seconds: 600,
    transcript: [
      { role: "user", text: "Hello I am go to school" },
      { role: "model", text: "Hello! Where do you go to school?" },
    ],
    corrections: {
      summary_he: "שיחה טובה על בית הספר.",
      mistakes: [
        { original: "I am go", corrected: "I go", explanation: "בלי am", category: "verb_tense" },
      ],
      vocabulary: [{ word: "commute", meaning_he: "נסיעה לעבודה", example: "I commute by bus." }],
    },
  }),
  session({
    id: "s2",
    session_date: "2026-12-30",
    scenario: "travel",
    mode: "voice",
    duration_seconds: 300,
    created_at: "2026-12-30T10:00:00Z",
    transcript: [
      { role: "user", text: "I want ticket" },
      { role: "model", text: "Sure thing" },
    ],
    corrections: {
      summary_he: "",
      mistakes: [
        { original: "ticket to airport", corrected: "ticket to the airport", explanation: "", category: "preposition" },
        { original: "I want go", corrected: "I want to go", explanation: "", category: "verb_tense" },
      ],
      vocabulary: [{ word: "departure", meaning_he: "יציאה", example: "The departure is at nine." }],
    },
  }),
  session({
    id: "s3",
    session_date: "2026-12-29",
    scenario: "free",
    mode: "typed",
    duration_seconds: 240,
    created_at: "2026-12-29T10:00:00Z",
    transcript: [
      { role: "user", text: "Thanks" },
      { role: "model", text: "You are welcome" },
    ],
    corrections: null,
  }),
  session({
    id: "s4",
    session_date: "2026-12-20",
    scenario: "debate",
    mode: "voice",
    duration_seconds: 480,
    created_at: "2026-12-20T10:00:00Z",
    transcript: [],
    // Malformed corrections on purpose: must be treated as an empty summary.
    corrections: { mistakes: "nope" } as unknown as ConversationSessionRecord["corrections"],
  }),
];

describe("computeConversationStats", () => {
  it("computes totals, windows, streak and breakdowns", () => {
    const stats = computeConversationStats(FIXTURE, NOW);
    expect(stats.totalSessions).toBe(4);
    expect(stats.totalSeconds).toBe(1620);
    // Dec 25–31 window: s1+s2+s3.
    expect(stats.sessionsLast7Days).toBe(3);
    expect(stats.minutesLast7Days).toBe(19);
    expect(stats.sessionsLast30Days).toBe(4);
    // Dec 29, 30, 31 are consecutive; Dec 28 is missing.
    expect(stats.currentStreakDays).toBe(3);
    expect(stats.byScenario.free).toBe(2);
    expect(stats.byScenario.travel).toBe(1);
    expect(stats.byScenario.debate).toBe(1);
    expect(stats.byScenario.job_interview).toBe(0);
    expect(stats.byMode).toEqual({ voice: 3, typed: 1 });
  });

  it("computes mistakes, vocabulary and talk share", () => {
    const stats = computeConversationStats(FIXTURE, NOW);
    expect(stats.totalMistakes).toBe(3);
    expect(stats.totalVocabulary).toBe(2);
    expect(stats.avgMistakesPerSession).toBe(0.75);
    expect(stats.avgDurationSeconds).toBe(405);
    expect(stats.totalUserWords).toBe(10);
    expect(stats.totalModelWords).toBe(12);
    expect(stats.userTalkShare).toBeCloseTo(10 / 22, 3);
    expect(stats.topMistakeCategories).toEqual([
      { category: "verb_tense", count: 2 },
      { category: "preposition", count: 1 },
    ]);
  });

  it("returns all zeros (no NaN) for an empty history", () => {
    const stats = computeConversationStats([], NOW);
    expect(stats.totalSessions).toBe(0);
    expect(stats.totalSeconds).toBe(0);
    expect(stats.sessionsLast7Days).toBe(0);
    expect(stats.minutesLast7Days).toBe(0);
    expect(stats.sessionsLast30Days).toBe(0);
    expect(stats.currentStreakDays).toBe(0);
    expect(stats.totalMistakes).toBe(0);
    expect(stats.totalVocabulary).toBe(0);
    expect(stats.avgMistakesPerSession).toBe(0);
    expect(stats.avgDurationSeconds).toBe(0);
    expect(stats.userTalkShare).toBe(0);
    expect(stats.topMistakeCategories).toEqual([]);
  });

  it("tolerates null and malformed corrections and transcripts", () => {
    const weird = [
      session({
        id: "w1",
        corrections: { summary_he: 42, mistakes: [null, { original: "x" }], vocabulary: "no" } as unknown as ConversationSessionRecord["corrections"],
        transcript: [{ role: "user" }, { nope: true }, { role: "model", text: "Hi there" }] as unknown as ConversationSessionRecord["transcript"],
      }),
      session({ id: "w2", corrections: null, transcript: null as unknown as ConversationSessionRecord["transcript"] }),
    ];
    const stats = computeConversationStats(weird, NOW);
    expect(stats.totalSessions).toBe(2);
    // The one partially-formed mistake entry still counts; junk is dropped.
    expect(stats.totalMistakes).toBe(1);
    expect(stats.totalVocabulary).toBe(0);
    expect(stats.totalUserWords).toBe(0);
    expect(stats.totalModelWords).toBe(2);
  });
});

describe("buildClaudeExport", () => {
  it("contains the aggregate numbers, a mistake, a vocabulary word and a transcript line", () => {
    const md = buildClaudeExport(FIXTURE, NOW);
    expect(md).toContain("ייצוא לניטור של Muse");
    expect(md).toContain("תאריך ייצוא: 2026-12-31");
    expect(md).toContain("סך הכול שיחות: 4");
    expect(md).toContain("ב־7 הימים האחרונים: 3 שיחות, 19 דקות");
    expect(md).toContain("רצף ימים נוכחי: 3");
    expect(md).toContain("`I am go` → `I go` (verb_tense)");
    expect(md).toContain("**commute** — נסיעה לעבודה");
    expect(md).toContain("**Learner:** Hello I am go to school");
    expect(md).toContain("**Partner:** Hello! Where do you go to school?");
    expect(md).toContain("שיחה טובה על בית הספר.");
  });

  it("lists sessions newest first and handles an empty history", () => {
    const md = buildClaudeExport(FIXTURE, NOW);
    expect(md.indexOf("2026-12-31")).toBeLessThan(md.indexOf("2026-12-20"));
    const empty = buildClaudeExport([], NOW);
    expect(empty).toContain("סך הכול שיחות: 0");
    expect(empty).toContain("חלק הדיבור של הלומד: 0%");
  });
});

describe("buildConversationReportEmail", () => {
  it("builds the stable subject and a body that is the transcript only", () => {
    const { subject, text } = buildConversationReportEmail(FIXTURE[0], FIXTURE);
    expect(subject).toBe("[English Journey] Conversation report · free · 10 min · 2026-12-31");
    // Every transcript turn, speaker-labelled, in order — and nothing else.
    expect(text).toBe(
      "Learner: Hello I am go to school\nPartner: Hello! Where do you go to school?",
    );
    // No summary, mistakes/corrections, vocabulary or aggregate stats, even
    // though the session and history passed in carry all of them.
    expect(text).not.toContain("שיחה טובה על בית הספר.");
    expect(text).not.toContain("verb_tense");
    expect(text).not.toContain("→");
    expect(text).not.toContain("commute");
    expect(text).not.toContain("נסיעה לעבודה");
    expect(text).not.toContain("סך הכול שיחות");
    expect(text).not.toContain("סיכום");
    expect(text).not.toContain("אוצר מילים");
  });

  it("is transcript-only also when there is no summary or history", () => {
    const { subject, text } = buildConversationReportEmail(FIXTURE[2], null);
    expect(subject).toBe("[English Journey] Conversation report · free · 4 min · 2026-12-29");
    expect(text).toBe("Learner: Thanks\nPartner: You are welcome");
    expect(text).not.toContain("לא הופק סיכום לשיחה זו");
    expect(text).not.toContain("ההיסטוריה המלאה לא הייתה זמינה בשרת");
    expect(text).not.toContain("סך הכול שיחות");
  });

  it("produces an empty body when the session has no transcript", () => {
    const empty = session({ id: "s-empty", transcript: [] });
    const { text } = buildConversationReportEmail(empty, null);
    expect(text).toBe("");
  });
});

describe("sendConversationReportEmail", () => {
  it("sends nothing when the session has no transcript, even with a transport configured", async () => {
    const saved = { ...process.env };
    process.env.GMAIL_USER = "owner@example.com";
    process.env.GMAIL_APP_PASSWORD = "abcdefghijklmnop";
    try {
      const empty = session({ id: "s-empty", transcript: [] });
      // The guard runs before any transport is touched, so this resolves
      // immediately with false instead of attempting an SMTP send.
      await expect(sendConversationReportEmail(empty, null)).resolves.toBe(false);
    } finally {
      process.env = saved;
    }
  });
});

describe("selectReportTransport", () => {
  const gmail = { GMAIL_USER: "owner@example.com", GMAIL_APP_PASSWORD: "abcdefghijklmnop" };

  it("prefers Gmail when both Gmail vars are set, even with Resend also set", () => {
    expect(selectReportTransport({ ...gmail, RESEND_API_KEY: "re_test" })).toBe("gmail");
  });

  it("falls back to Resend when only the Resend key is set", () => {
    expect(selectReportTransport({ RESEND_API_KEY: "re_test" })).toBe("resend");
  });

  it("returns null when nothing is set", () => {
    expect(selectReportTransport({})).toBeNull();
    expect(selectReportTransport({ GMAIL_USER: "  ", GMAIL_APP_PASSWORD: "", RESEND_API_KEY: " " })).toBeNull();
  });

  it("ignores Gmail when only one of the two Gmail vars is set", () => {
    expect(selectReportTransport({ GMAIL_USER: "owner@example.com" })).toBeNull();
    expect(selectReportTransport({ GMAIL_APP_PASSWORD: "abcdefghijklmnop" })).toBeNull();
    // …and Resend still applies underneath the half-configured Gmail vars.
    expect(selectReportTransport({ GMAIL_USER: "owner@example.com", RESEND_API_KEY: "re_test" })).toBe("resend");
  });
});

describe("gmailSmtpConfig", () => {
  it("targets Gmail SMTP over implicit TLS and strips spaces from the app password", () => {
    const config = gmailSmtpConfig({
      GMAIL_USER: "owner@example.com",
      GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
    });
    expect(config).toMatchObject({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: "owner@example.com", pass: "abcdefghijklmnop" },
    });
  });

  it("is null when either Gmail var is missing", () => {
    expect(gmailSmtpConfig({ GMAIL_USER: "owner@example.com" })).toBeNull();
    expect(gmailSmtpConfig({ GMAIL_APP_PASSWORD: "abcdefghijklmnop" })).toBeNull();
    expect(gmailSmtpConfig({})).toBeNull();
  });
});
