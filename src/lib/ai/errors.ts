export type AiErrorCode =
  | "not_configured"
  | "daily_limit"
  | "quota_exceeded"
  | "rate_limited"
  | "auth_error"
  | "model_not_found"
  | "invalid_response"
  | "blocked"
  | "upstream_error"
  | "timeout";

const HTTP_STATUS: Record<AiErrorCode, number> = {
  not_configured: 503,
  daily_limit: 429,
  quota_exceeded: 429,
  rate_limited: 429,
  auth_error: 502,
  model_not_found: 502,
  invalid_response: 502,
  blocked: 422,
  upstream_error: 502,
  timeout: 504,
};

export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly retryAfterSeconds?: number;

  constructor(code: AiErrorCode, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  get status(): number {
    return HTTP_STATUS[this.code];
  }

  toJSON() {
    return { error: { code: this.code, message: this.message, retryAfterSeconds: this.retryAfterSeconds } };
  }
}

/** Codes that mean "AI is unavailable for now" — the UI falls back to offline features. */
export const AI_UNAVAILABLE_CODES: AiErrorCode[] = ["not_configured", "daily_limit", "quota_exceeded", "rate_limited"];
