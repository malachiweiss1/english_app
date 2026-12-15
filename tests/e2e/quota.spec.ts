import { test, expect, db, setAiMode } from "./fixtures";
import { makeTxtBook } from "./books";
import { openBook, uploadFile, word } from "./helpers";

test.describe("AI quota exhaustion", () => {
  test.afterEach(async () => setAiMode("ok"));

  test("reading, saved meanings and reviews keep working when the free quota is exhausted", async ({ authed: page, user }) => {
    await uploadFile(page, "quota.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await word(page, "house").click(); // "The old house stands by the river."
    const panel = page.getByTestId("translation-panel");
    await expect(panel.getByTestId("translation-he")).toHaveText("בית");
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible(); // saved automatically
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();

    await setAiMode("quota");

    // A known word in a NEW context reuses its earlier meaning without needing the AI at all
    // (here from the server: the device's own copy is cleared first).
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("ej:tr:")) localStorage.removeItem(k); });
    await word(page, "house", 1).click(); // "In the garden behind the house …"
    await expect(panel.getByTestId("translation-he")).toHaveText("בית");
    await expect(panel.getByTestId("reused-translation")).toBeVisible();
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();

    // An unknown word shows a clear quota message, and the reader stays usable.
    await word(page, "frogs").click();
    await expect(panel.getByText(/free AI quota is used up/)).toBeVisible();
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();
    await expect(word(page, "river")).toBeVisible(); // the book stays readable

    // The quota state is recorded and surfaced in settings.
    const usage = await db().query("select status from public.ai_usage where user_id = $1 and status = 'quota_exceeded'", [user.id]);
    expect(usage.rows.length).toBeGreaterThan(0);
    await page.goto("/settings");
    await expect(page.getByText(/free Gemini quota is exhausted/)).toBeVisible();

    // Exercises report the problem instead of failing silently…
    await page.goto("/practice/translation");
    await expect(page.getByText(/free AI quota is used up/)).toBeVisible();

    // …while flashcard reviews work fully offline from AI.
    await page.goto("/vocabulary/review");
    await page.locator('[data-testid="choice"][data-correct="true"]').click();
    await page.getByTestId("next-card").click();
    await expect.poll(async () => (await db().query("select count(*)::int as n from public.vocabulary_reviews where user_id = $1", [user.id])).rows[0].n).toBe(1);
  });

  test("the app-level daily request limit blocks further AI calls", async ({ authed: page, user }) => {
    await db().query("update public.user_settings set ai_daily_limit = 0 where user_id = $1", [user.id]);
    const res = await page.request.post("/api/translate", { data: { selection: "river", sentence: "The house stands by the river." } });
    expect(res.status()).toBe(429);
    expect((await res.json()).error.code).toBe("daily_limit");
  });
});

test("settings lists the Gemini models available to the server key", async ({ authed: page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Check available models" }).click();
  const list = page.getByTestId("model-list");
  await expect(list.getByText("gemini-2.5-flash-lite", { exact: true })).toBeVisible();
  await expect(list.getByText("gemini-flash-latest", { exact: true })).toBeVisible();
  await expect(list.getByText("text-embedding-004")).toHaveCount(0);
});
