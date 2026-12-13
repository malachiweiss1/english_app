// Lists Gemini models available to GEMINI_API_KEY that support generateContent.
// Usage: GEMINI_API_KEY=... npm run ai:models   (or put it in .env.local)
import { readFileSync, existsSync } from "node:fs";

if (!process.env.GEMINI_API_KEY && existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^GEMINI_API_KEY=(.*)$/);
    if (m) process.env.GEMINI_API_KEY = m[1].trim();
  }
}
const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error("GEMINI_API_KEY is not set.");
  process.exit(1);
}
const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
  headers: { "x-goog-api-key": key },
});
if (!res.ok) {
  console.error(`Request failed: HTTP ${res.status}`, await res.text());
  process.exit(1);
}
const { models = [] } = await res.json();
for (const m of models) {
  if (!m.supportedGenerationMethods?.includes("generateContent")) continue;
  const name = m.name.replace(/^models\//, "");
  if (/flash/i.test(name)) console.log(`${name.padEnd(40)} ${m.displayName ?? ""}`);
}
