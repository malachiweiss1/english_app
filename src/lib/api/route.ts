import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AiError } from "@/lib/ai/errors";
import { createSupabaseUsageStore } from "@/lib/ai/usage-store";
import type { UsageStore } from "@/lib/ai/generate";
import { createSupabaseServerClient, getAuthedUser, type TypedSupabaseClient } from "@/lib/supabase/server";

export interface RouteContext {
  supabase: TypedSupabaseClient;
  userId: string;
  store: UsageStore;
}

export function jsonError(code: string, message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}

/**
 * Wraps a route handler: authenticates via the Supabase session cookie, validates the
 * JSON body, and maps errors (including AI quota errors) to stable JSON responses.
 */
export function authedRoute<T>(
  schema: z.ZodType<T> | null,
  handler: (ctx: RouteContext, body: T, request: Request) => Promise<Response>,
) {
  return async (request: Request) => {
    try {
      const supabase = await createSupabaseServerClient();
      const user = await getAuthedUser(supabase);
      if (!user) return jsonError("unauthorized", "Sign in required.", 401);

      let body = undefined as T;
      if (schema) {
        const raw = await request.json().catch(() => null);
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          return jsonError("bad_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), 400);
        }
        body = parsed.data;
      }
      const store = createSupabaseUsageStore(supabase, user.id);
      return await handler({ supabase, userId: user.id, store }, body, request);
    } catch (error) {
      if (error instanceof AiError) {
        const headers = error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
        return NextResponse.json(error.toJSON(), { status: error.status, headers });
      }
      console.error("Route error", error);
      const message = error instanceof Error ? error.message : "Unexpected error";
      return jsonError("server_error", message, 500);
    }
  };
}
