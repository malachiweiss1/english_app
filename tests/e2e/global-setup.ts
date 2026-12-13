import { execSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

/** Reads the LOCAL Supabase stack's development keys (never production credentials). */
export default async function globalSetup() {
  const env = execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const vars = Object.fromEntries(
    env.split("\n").map((l) => /^([A-Z_]+)="?(.*?)"?$/.exec(l.trim())).filter(Boolean).map((m) => [m![1], m![2]]),
  );
  const apiUrl = vars.API_URL;
  if (!apiUrl?.startsWith("http://127.0.0.1")) throw new Error("E2E tests must run against the local Supabase stack.");
  mkdirSync("test-results", { recursive: true });
  writeFileSync(
    "test-results/.e2e-env.json",
    JSON.stringify({ apiUrl, serviceRoleKey: vars.SERVICE_ROLE_KEY, publishableKey: vars.PUBLISHABLE_KEY ?? vars.ANON_KEY, dbUrl: vars.DB_URL }),
  );
}
