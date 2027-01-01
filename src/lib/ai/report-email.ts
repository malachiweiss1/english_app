import "server-only";
import nodemailer from "nodemailer";
import {
  buildConversationReportEmail,
  sessionTranscript,
  type ConversationSessionRecord,
} from "@/lib/live/history";

/**
 * Best-effort per-session report email.
 *
 * After a conversation ends, the conversation transcript (and nothing else —
 * no summary, mistakes, vocabulary or stats; see buildConversationReportEmail)
 * is emailed to the owner's own address so Muse can read the conversation
 * itself from his Gmail. A session with no transcript sends no email.
 *
 * Two transports, in priority order:
 *  1. "gmail" — the owner's own Gmail over SMTP with a Google App Password
 *     (GMAIL_USER + GMAIL_APP_PASSWORD). No third-party service or signup.
 *  2. "resend" — Resend's REST API (RESEND_API_KEY), plain fetch, no SDK.
 *
 * Entirely opt-in by environment: with neither configured this is a silent
 * no-op and the app works exactly as before. Any failure is logged and
 * swallowed — sending must never fail or meaningfully delay the session-end
 * response. Credentials are server-only env vars, never exposed to the browser.
 */

const RESEND_API_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "English Journey <onboarding@resend.dev>";

export type ReportTransport = "gmail" | "resend";

type EnvRecord = Record<string, string | undefined>;

/** Trimmed env value, or null when unset/blank. */
function envValue(env: EnvRecord, key: string): string | null {
  const value = env[key]?.trim();
  return value ? value : null;
}

/**
 * Which transport a report would use for this environment: Gmail whenever both
 * Gmail vars are set, else Resend when its key is set, else null (no email).
 * Pure so the priority rules are unit-testable without sending anything.
 */
export function selectReportTransport(env: EnvRecord): ReportTransport | null {
  if (envValue(env, "GMAIL_USER") && envValue(env, "GMAIL_APP_PASSWORD")) return "gmail";
  if (envValue(env, "RESEND_API_KEY")) return "resend";
  return null;
}

/**
 * Nodemailer options for Gmail SMTP (implicit TLS on port 465), or null when
 * the Gmail vars are not both set. The app password is normalized by stripping
 * whitespace: Google displays app passwords in space-separated groups of four,
 * and the pasted value works with or without them — stripping makes both
 * forms identical.
 */
export function gmailSmtpConfig(env: EnvRecord) {
  const user = envValue(env, "GMAIL_USER");
  const appPassword = envValue(env, "GMAIL_APP_PASSWORD");
  if (!user || !appPassword) return null;
  return {
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: appPassword.replace(/\s+/g, "") },
    // Keep a stuck SMTP conversation from hanging the session-end response.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  };
}

/** Recipient for Resend: CONVERSATION_REPORT_EMAIL, else the first ALLOWED_EMAILS entry. */
export function conversationReportRecipient(): string | null {
  const explicit = process.env.CONVERSATION_REPORT_EMAIL?.trim();
  if (explicit) return explicit;
  const first = process.env.ALLOWED_EMAILS?.split(",")
    .map((e) => e.trim())
    .filter(Boolean)[0];
  return first ?? null;
}

async function sendViaGmail(
  session: ConversationSessionRecord,
  history: ConversationSessionRecord[] | null,
  env: EnvRecord,
): Promise<boolean> {
  const config = gmailSmtpConfig(env);
  if (!config) return false;
  // Self-send is the intended use: an explicit report address wins, otherwise
  // the report goes to the Gmail account itself.
  const to = envValue(env, "CONVERSATION_REPORT_EMAIL") ?? config.auth.user;
  const { subject, text } = buildConversationReportEmail(session, history);
  const transporter = nodemailer.createTransport(config);
  try {
    await transporter.sendMail({ from: config.auth.user, to, subject, text });
    return true;
  } catch (error) {
    console.error("Conversation report email failed (Gmail SMTP)", error);
    return false;
  } finally {
    transporter.close();
  }
}

async function sendViaResend(
  session: ConversationSessionRecord,
  history: ConversationSessionRecord[] | null,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false; // Feature not set up yet — skip silently.
  const to = conversationReportRecipient();
  if (!to) return false;

  const from = process.env.RESEND_FROM?.trim() || DEFAULT_FROM;
  const { subject, text } = buildConversationReportEmail(session, history);
  try {
    const res = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("Conversation report email rejected by Resend", res.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Conversation report email failed (Resend)", error);
    return false;
  }
}

/**
 * Sends the report for one finished session. `history` should be the owner's
 * saved sessions including this one, or null when they could not be loaded.
 * Returns true only when an email was actually accepted by the transport.
 */
export async function sendConversationReportEmail(
  session: ConversationSessionRecord,
  history: ConversationSessionRecord[] | null,
): Promise<boolean> {
  // Transcript-only email: with no transcript there is nothing to send.
  if (sessionTranscript(session).length === 0) return false;
  const transport = selectReportTransport(process.env);
  if (transport === "gmail") return sendViaGmail(session, history, process.env);
  if (transport === "resend") return sendViaResend(session, history);
  return false; // No transport configured — skip silently.
}
