import type { Page } from "@playwright/test";
import { test, expect, aiCalls, db } from "./fixtures";
import { makeTxtBook } from "./books";
import { uploadFile } from "./helpers";

const dailyWord = (page: Page, text: string, nth = 0) =>
  page.getByTestId("daily-text").locator("span.w", { hasText: new RegExp(`^${text}$`) }).nth(nth);

const MEANING: Record<string, string> = { bank: "גדה", reeds: "תרגום של reeds" };

test.describe("daily reading", () => {
  test("mark words, translate them in one go, read with instant meanings, practise, and see the summary the next day", async ({ authed: page, user }) => {
    await uploadFile(page, "daily.txt", "text/plain", Buffer.from(makeTxtBook(2)));
    await page.goto("/");
    await page.getByTestId("daily-card").click();
    await expect(page).toHaveURL(/\/daily$/);
    await page.getByTestId("daily-start").click();

    // 1. Marking: taps mark and unmark words; nothing is translated yet.
    const before = await aiCalls();
    await dailyWord(page, "bank").click();
    await dailyWord(page, "reeds").click();
    await expect(page.getByTestId("marked-count")).toHaveText("Marked: 2");
    await dailyWord(page, "reeds").click();
    await expect(page.getByTestId("marked-count")).toHaveText("Marked: 1");
    await dailyWord(page, "reeds").click();
    await expect(dailyWord(page, "reeds")).toHaveClass(/picked/);
    await expect(page.getByTestId("translation-panel")).toHaveCount(0);
    expect(await aiCalls()).toBe(before);

    // The passage is whole paragraphs of about 200 words.
    const session = async () => (await db().query("select * from public.daily_sessions where user_id = $1 order by session_date desc limit 1", [user.id])).rows[0];
    const first = await session();
    expect(first.word_count).toBeGreaterThanOrEqual(200);
    expect(first.word_count).toBeLessThan(260);
    await expect.poll(async () => (await session()).marks.length).toBe(2);

    // 2. "Translate now": one AI request for the words, one for the summary.
    await page.getByTestId("daily-translate").click();
    await expect(page.getByTestId("daily-finish-reading")).toBeVisible();
    expect(await aiCalls()).toBe(before + 2);
    await expect(dailyWord(page, "bank")).toHaveClass(/saved/);
    const vocab = await db().query("select lemma, translation_he from public.vocabulary where user_id = $1 order by lemma", [user.id]);
    expect(vocab.rows).toEqual([{ lemma: "bank", translation_he: "גדה" }, { lemma: "reed", translation_he: "תרגום של reeds" }]);

    // Reading: a marked word opens at once, with no request and no AI call.
    let requests = 0;
    page.on("request", (r) => { if (r.url().includes("/api/translate")) requests++; });
    await dailyWord(page, "bank").click();
    const panel = page.getByTestId("translation-panel");
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    await expect(panel.getByTestId("no-ai-note")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    expect(requests).toBe(0);
    expect(await aiCalls()).toBe(before + 2);
    await panel.getByRole("button", { name: "Close", exact: true }).click();

    // 3. Finished reading: the book's mark moves to the end of the passage; the words count for today.
    await page.getByTestId("daily-finish-reading").click();
    await expect(page.getByTestId("daily-practice")).toBeVisible();
    const position = await db().query("select location from public.reading_positions where user_id = $1", [user.id]);
    expect(position.rows[0].location).toMatchObject({ section: first.end_loc.section, block: first.end_loc.block });
    const activity = await db().query("select words_read from public.daily_activity where user_id = $1", [user.id]);
    expect(activity.rows[0].words_read).toBe(first.word_count);

    // Practice: meanings first, then each word in its sentence. One wrong answer comes back at the end.
    let wrongOnce = true;
    const practice = page.getByTestId("daily-practice");
    // 2 meanings + 2 sentences + the wrong one again.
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

    // Done: the score, and the Hebrew summary kept for tomorrow.
    await expect(page.getByTestId("daily-done")).toContainText("practice 3/4");
    await expect(page.getByTestId("today-summary")).toContainText("סיכום הקריאה של היום");
    const done = await session();
    expect(done.status).toBe("done");
    expect(done.practice).toEqual({ correct: 3, total: 4 });
    // The first answer to each meaning also counted as a flashcard review.
    const reviewed = await db().query(
      "select count(*)::int as n from public.vocabulary_cards c join public.vocabulary v on v.id = c.vocabulary_id where v.user_id = $1 and c.direction = 'en_he' and c.reps > 0",
      [user.id]);
    expect(reviewed.rows[0].n).toBe(2);

    // The next day: yesterday's summary is the reminder, and the new passage starts where the last one ended.
    await db().query("update public.daily_sessions set session_date = session_date - 1 where user_id = $1", [user.id]);
    await page.goto("/");
    await expect(page.getByTestId("daily-card")).toContainText("סיכום הקריאה של היום");
    await page.getByTestId("daily-card").click();
    await expect(page.getByTestId("previous-summary")).toContainText("סיכום הקריאה של היום");
    await page.getByTestId("daily-start").click();
    await expect(page.getByTestId("marked-count")).toHaveText("Marked: 0");
    const second = await session();
    expect(second.id).not.toBe(first.id);
    const after = (a: { section: number; block: number }, b: { section: number; block: number }) => a.section > b.section || (a.section === b.section && a.block > b.block);
    expect(after(second.start_loc, first.end_loc)).toBe(true);

    // Knowing every word: straight to reading, with only the summary asked of the AI.
    const beforeSecond = await aiCalls();
    await page.getByTestId("daily-translate").click();
    await expect(page.getByTestId("daily-finish-reading")).toBeVisible();
    expect(await aiCalls()).toBe(beforeSecond + 1);
  });
});
