import type { Page } from "@playwright/test";
import { test, expect, aiCalls, db } from "./fixtures";
import { makeTxtBook } from "./books";
import { uploadFile } from "./helpers";

const dailyWord = (page: Page, text: string, nth = 0) =>
  page.getByTestId("daily-text").locator("span.w", { hasText: new RegExp(`^${text}$`) }).nth(nth);

const MEANING: Record<string, string> = { bank: "גדה", reeds: "תרגום של reeds" };

test.describe("daily reading", () => {
  test.use({ dailyPrep: true });

  test("passages are prepared ahead (every word + summary), so reading needs no AI call; tomorrow's is ready after today's", async ({ authed: page, user }) => {
    const sessions = async () => (await db().query("select * from public.daily_sessions where user_id = $1 order by session_date", [user.id])).rows;
    await uploadFile(page, "daily.txt", "text/plain", Buffer.from(makeTxtBook(2)));

    // Opening the app makes today's passage and prepares it in the background.
    await page.goto("/");
    await expect.poll(async () => (await sessions())[0]?.status, { timeout: 30_000 }).toBe("reading");
    const first = (await sessions())[0];
    expect(first.word_count).toBeGreaterThanOrEqual(200);
    expect(first.word_count).toBeLessThan(260);
    expect(first.summary_he).toContain("סיכום הקריאה של היום");
    const glossed = Object.keys(first.translations).filter((k) => k.startsWith("g:"));
    expect(glossed).toEqual(expect.arrayContaining(["g:bank", "g:reeds", "g:the"]));

    // Reading: any word opens at once, with no request and no AI call.
    const before = await aiCalls();
    let requests = 0;
    page.on("request", (r) => { if (/\/api\/(translate|daily)/.test(r.url())) requests++; });
    await page.getByTestId("daily-card").click();
    await expect(page.getByTestId("daily-ready")).toBeVisible();
    const panel = page.getByTestId("translation-panel");
    for (const w of ["bank", "reeds"]) {
      await dailyWord(page, w).click();
      await expect(panel.getByTestId("translation-he")).toHaveText(MEANING[w]);
      await expect(panel.getByTestId("no-ai-note")).toBeVisible();
      // A tapped word is saved and becomes one of today's words.
      await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dailyWord(page, w)).toHaveClass(/saved/);
    }
    expect(requests).toBe(0);
    expect(await aiCalls()).toBe(before);
    const vocab = await db().query("select lemma, translation_he from public.vocabulary where user_id = $1 order by lemma", [user.id]);
    expect(vocab.rows).toEqual([{ lemma: "bank", translation_he: "גדה" }, { lemma: "reed", translation_he: "תרגום של reeds" }]);

    // Finished reading: the book's mark moves to the end of the passage; the words count for today;
    // tomorrow's passage is made and prepared while practising.
    await page.getByTestId("daily-finish-reading").click();
    await expect(page.getByTestId("daily-practice")).toBeVisible();
    const position = await db().query("select location from public.reading_positions where user_id = $1", [user.id]);
    expect(position.rows[0].location).toMatchObject({ section: first.end_loc.section, block: first.end_loc.block });
    const activity = await db().query("select words_read from public.daily_activity where user_id = $1", [user.id]);
    expect(activity.rows[0].words_read).toBe(first.word_count);
    await expect(page.getByTestId("tomorrow-ready")).toBeVisible({ timeout: 30_000 });
    const [, tomorrow] = await sessions();
    expect(tomorrow.status).toBe("reading");
    expect(tomorrow.summary_he).toBeTruthy();
    const after = (a: { section: number; block: number }, b: { section: number; block: number }) => a.section > b.section || (a.section === b.section && a.block > b.block);
    expect(after(tomorrow.start_loc, first.end_loc)).toBe(true);

    // Practice: the tapped words' meanings, then each word in its sentence. One wrong answer comes back.
    let wrongOnce = true;
    const practice = page.getByTestId("daily-practice");
    for (let i = 0; i < 5; i++) {
      await expect(practice.getByTestId("daily-next")).toHaveCount(0);
      const question = (await practice.getByTestId("daily-question").innerText()).trim();
      const isMeaning = question in MEANING;
      const hint = isMeaning ? "" : await practice.getByText(/^Hint:/).innerText();
      const target = isMeaning ? question : Object.keys(MEANING).find((w) => hint.includes(MEANING[w]))!;
      const answer = isMeaning ? MEANING[target] : target;
      const options = practice.getByTestId("daily-option");
      if (wrongOnce) {
        wrongOnce = false;
        await options.filter({ hasNotText: answer }).first().click();
      } else {
        await options.filter({ hasText: new RegExp(`^${answer}$`) }).click();
      }
      await practice.getByTestId("daily-next").click();
    }
    await expect(page.getByTestId("daily-done")).toContainText("practice 3/4");
    await expect(page.getByTestId("today-summary")).toContainText("סיכום הקריאה של היום");
    expect((await sessions())[0].practice).toEqual({ correct: 3, total: 4 });

    // The next day: yesterday's summary is the reminder, and the new passage is ready at once.
    // Two steps, so no row lands on a date another row still holds.
    await db().query("update public.daily_sessions set session_date = session_date - 1000 where user_id = $1", [user.id]);
    await db().query("update public.daily_sessions set session_date = session_date + 999 where user_id = $1", [user.id]);
    const nextDay = await aiCalls();
    await page.goto("/");
    await expect(page.getByTestId("daily-card")).toContainText("סיכום הקריאה של היום");
    await page.getByTestId("daily-card").click();
    await expect(page.getByTestId("previous-summary")).toContainText("סיכום הקריאה של היום");
    await expect(page.getByTestId("daily-ready")).toBeVisible();
    const firstWord = page.getByTestId("daily-text").locator("p span.w").first();
    await firstWord.click();
    await expect(panel.getByTestId("no-ai-note")).toBeVisible();
    expect(await aiCalls()).toBe(nextDay);
  });
});
