import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";
import pg from "pg";

interface E2EEnv { apiUrl: string; serviceRoleKey: string; publishableKey: string; dbUrl: string }
export const env = (): E2EEnv => JSON.parse(readFileSync("test-results/.e2e-env.json", "utf8"));

export const FAKE_AI = "http://127.0.0.1:8787";
export const PASSWORD = "e2e-password-123";

export async function createUser(email = `e2e-${randomUUID().slice(0, 8)}@example.test`) {
  const { apiUrl, serviceRoleKey } = env();
  const res = await fetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}`, "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
  });
  if (!res.ok) throw new Error(`createUser failed: ${res.status} ${await res.text()}`);
  const user = (await res.json()) as { id: string; email: string };
  return { id: user.id, email };
}

let pool: pg.Pool | null = null;
/** Direct database access for assertions (local stack only). */
export function db() {
  pool ??= new pg.Pool({ connectionString: env().dbUrl, max: 2 });
  return pool;
}

export async function setAiMode(mode: "ok" | "quota") {
  await fetch(`${FAKE_AI}/__control`, { method: "POST", body: JSON.stringify({ mode }) });
}
/** The latest prompts the fake AI received (system start, last user message). */
export async function aiPrompts(): Promise<{ system: string; user: string }[]> {
  return ((await (await fetch(`${FAKE_AI}/__stats`)).json()) as { prompts: { system: string; user: string }[] }).prompts;
}
export async function aiCalls(): Promise<number> {
  return ((await (await fetch(`${FAKE_AI}/__stats`)).json()) as { calls: number }).calls;
}

export async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

export const test = base.extend<{ user: { id: string; email: string }; authed: Page; dailyPrep: boolean }>({
  // Background preparation of daily passages makes AI calls of its own, so it is off unless a test
  // turns it on (tests count AI calls).
  dailyPrep: [false, { option: true }],
  user: async ({}, use) => {
    await use(await createUser());
  },
  authed: async ({ page, user, dailyPrep }, use) => {
    if (!dailyPrep) await page.addInitScript(() => localStorage.setItem("ej:dailyPrep", "off"));
    await login(page, user.email);
    await use(page);
  },
});

export { expect };
