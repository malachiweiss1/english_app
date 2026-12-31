/**
 * Conversation-mode scenarios. Client-safe (no server-only imports): the picker
 * in the UI and the server-side session setup share these ids.
 */

export const LIVE_SCENARIOS = ["free", "job_interview", "travel", "small_talk", "debate"] as const;
export type LiveScenario = (typeof LIVE_SCENARIOS)[number];

export function isLiveScenario(value: unknown): value is LiveScenario {
  return typeof value === "string" && (LIVE_SCENARIOS as readonly string[]).includes(value);
}
