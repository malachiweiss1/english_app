import "server-only";
import { buildConversationReportEmail, type ConversationSessionRecord } from "@/lib/live/history";

/**
 * Best-effort per-session report email via Resend (plain fetch, no SDK).
 *
 * After a conversation ends, the report (summary, mistakes, vocabulary,
 * aggregate stats, full transcript) is emailed to the owner's own address so
 * Muse can monitor practice volume and performance from his Gmail.
 *
 * Entirely opt-in by environment: with no RESEND_API_KEY set this is a silent
 * no-op and the app works exactly as before. Any failure is logged and
 * swallowed — sending must never fail or meaningfully delay the session-end
 * response. Keys are server-only env vars, never exposed to the browser.
 */

const RESEND_API_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "English Journey <onboarding@resend.dev>";

/** Recipient: CONVERSATION_REPORT_EMAIL, else the first ALLOWED_EMAILS entry. */
export function conversationReportRecipient(): string | null {
  const explicit = process.env.CONVERSATION_REPORT_EMAIL?.trim();
  if (explicit) return explicit;
  const first = process.env.ALLOWED_EMAILS?.split(",")
    .map((e) => e.trim())
    .filter(Boolean)[0];
  return first ?? null;
}

/**
 * Sends the report for one finished session. `history` should be the owner's
 * saved sessions including this one, or null when they could not be loaded.
 * Returns true only when an email was actually accepted by Resend.
 */
export async function sendConversationReportEmail(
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
    console.error("Conversation report email failed", error);
    return false;
  }
}
