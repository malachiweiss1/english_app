import type { Page } from "@playwright/test";
import { test, expect, aiCalls, aiPrompts, db } from "./fixtures";
import { makeTxtBook } from "./books";
import { uploadFile } from "./helpers";

const dailyWord = (page: Page, text: string, nth = 0) =>
  page.getByTestId("daily-text").locator("span.w", { hasText: new RegExp(`^${text}$`) }).nth(nth);

/** A right answer moves on by itself after half a second; a wrong one needs "Next". */
async function nextQuestion(page: Page) {
  const practice = page.getByTestId("daily-practice");
  const right = await practice.locator('[data-testid="daily-option"].border-success').count();
  const wrong = await practice.locator('[data-testid="daily-option"].border-destructive').count();
  if (wrong) await practice.getByTestId("daily-next").click();
  else {
    expect(right).toBe(1);
    await expect(practice.getByTestId("daily-next")).toHaveCount(0);
  }
  await expect(page.locator('[data-testid="daily-option"]:disabled')).toHaveCount(0);
}

/** Today's words and their meanings in the fake AI (a word, and an expression). */
const MEANING: Record<string, string> = { bank: "גדה", "walked down": "ירדה ברגל" };

test.describe("daily reading", () => {
  test.use({ dailyPrep: true });

  test("prepared ahead (words, expressions, summary); reading needs no AI; practice everywhere is about the day's words", async ({ authed: page, user }) => {
    const sessions = async () => (await db().query("select * from public.daily_sessions where user_id = $1 order by session_date, created_at", [user.id])).rows;
    await uploadFile(page, "daily.txt", "text/plain", Buffer.from(makeTxtBook(2)));

    // Opening the app makes today's passage and prepares it in the background.
    await page.goto("/");
    await expect.poll(async () => (await sessions())[0]?.status, { timeout: 30_000 }).toBe("reading");
    const first = (await sessions())[0];
    expect(first.word_count).toBeGreaterThanOrEqual(200);
    expect(first.word_count).toBeLessThan(260);
    expect(first.summary_he).toContain("סיכום הקריאה של היום");
    expect(Object.keys(first.translations)).toEqual(expect.arrayContaining(["g:bank", "g:reeds", "g:the"]));
    // Only expressions that really are in the passage are kept.
    expect(first.phrases.map((p: { text: string }) => p.text)).toEqual(["walked down"]);

    // Reading: a word, or a word of an expression, opens at once — no request, no AI call.
    const before = await aiCalls();
    let requests = 0;
    page.on("request", (r) => { if (/\/api\/(translate|daily)/.test(r.url())) requests++; });
    await page.getByTestId("daily-card").click();
    await expect(page.getByTestId("daily-ready")).toBeVisible();
    const panel = page.getByTestId("translation-panel");
    const close = () => panel.getByRole("button", { name: "Close", exact: true }).click();

    await dailyWord(page, "bank").click();
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    await expect(panel.getByTestId("no-ai-note")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    await close();

    // "walked" is part of "walked down": the whole expression is shown, and saved as one.
    await expect(dailyWord(page, "walked")).toHaveClass(/\bph\b/);
    await dailyWord(page, "walked").click();
    await expect(panel).toHaveAttribute("aria-label", "walked down");
    await expect(panel.getByTestId("translation-he")).toHaveText("ירדה ברגל");
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    await close();
    await expect(dailyWord(page, "down")).toHaveClass(/saved/);
    expect(requests).toBe(0);
    expect(await aiCalls()).toBe(before);

    // "Word forms": the short prepared meaning has none, so the full entry is fetched once and kept.
    await dailyWord(page, "bank").click();
    await panel.getByTestId("show-forms").click();
    await expect(panel.getByTestId("word-forms")).toContainText("banks");
    await close();
    const vocab = await db().query("select lemma, translation_he, jsonb_array_length(word_family) as forms from public.vocabulary where user_id = $1 order by lemma", [user.id]);
    expect(vocab.rows.map((r) => [r.lemma, r.translation_he])).toEqual([["bank", "גדה"], ["walk down", "ירדה ברגל"]]);
    expect(vocab.rows[0].forms).toBeGreaterThan(0);

    // Finished reading: the mark moves on, the words count, and every practice station is shown.
    await page.getByTestId("daily-finish-reading").click();
    await expect(page.getByTestId("daily-done")).toBeVisible();
    await expect(page.getByTestId("practice-stations")).toBeVisible();
    await expect(page.getByTestId("practice-focus")).toContainText("bank");
    const position = await db().query("select location from public.reading_positions where user_id = $1", [user.id]);
    expect(position.rows[0].location).toMatchObject({ section: first.end_loc.section, block: first.end_loc.block });
    const activity = await db().query("select words_read from public.daily_activity where user_id = $1", [user.id]);
    expect(activity.rows[0].words_read).toBe(first.word_count);
    // In the background: every exercise type is made for today's words, then tomorrow's passage.
    await expect(page.getByTestId("tomorrow-ready")).toBeVisible({ timeout: 30_000 });
    const types = async () => (await db().query("select distinct type from public.exercises where daily_session_id = $1 order by type", [first.id])).rows.map((r) => r.type);
    expect(await types()).toEqual(["fill_blank", "free_writing", "grammar_correction", "reading_comprehension", "sentence_construction", "translation"]);
    const exercisePrompts = (await aiPrompts()).filter((p) => p.system.startsWith("You create English exercises"));
    expect(exercisePrompts).toHaveLength(6);
    for (const p of exercisePrompts) {
      expect(p.user).toContain("TODAY'S READING");
      // Words as written in the book, with their meaning there.
      expect(p.user).toContain("- bank = גדה");
      expect(p.user).toContain('- walked down (form of "walk down") = ירדה ברגל');
    }
    // Comprehension and writing are about today's passage itself.
    expect(exercisePrompts.filter((p) => p.user.includes("The old house stands by the river"))).toHaveLength(2);
    const tomorrow = (await sessions())[1];
    expect(tomorrow.status).toBe("reading");
    const after = (a: { section: number; block: number }, b: { section: number; block: number }) => a.section > b.section || (a.section === b.section && a.block > b.block);
    expect(after(tomorrow.start_loc, first.end_loc)).toBe(true);

    // The quick quiz: meanings, then each word in its sentence. One wrong answer comes back.
    await page.getByTestId("station-quiz").click();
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
      await nextQuestion(page);
    }
    await expect(page.getByTestId("daily-done")).toContainText("practice 3/4");
    await expect(page.getByTestId("today-summary")).toContainText("סיכום הקריאה של היום");
    const afterQuiz = (await sessions())[0].practice;
    expect(afterQuiz).toMatchObject({ correct: 3, total: 4 });
    expect(afterQuiz.missed).toHaveLength(1);

    // Again: only the question missed, until 100%.
    await expect(page.getByTestId("station-quiz")).toContainText("1 questions to get right");
    await page.getByTestId("station-quiz").click();
    await expect(practice.getByText("1 / 1")).toBeVisible();
    {
      const question = (await practice.getByTestId("daily-question").innerText()).trim();
      const isMeaning = question in MEANING;
      const hint = isMeaning ? "" : await practice.getByText(/^Hint:/).innerText();
      const target = isMeaning ? question : Object.keys(MEANING).find((w) => hint.includes(MEANING[w]))!;
      await practice.getByTestId("daily-option").filter({ hasText: new RegExp(`^${isMeaning ? MEANING[target] : target}$`) }).click();
      await nextQuestion(page);
    }
    await expect(page.getByTestId("daily-done")).toContainText("practice 4/4");
    expect((await sessions())[0].practice).toEqual({ correct: 4, total: 4, missed: [] });

    // The Practice tab: the book's last reading; a tap on a word shows its meaning.
    const calls = await aiCalls();
    await page.goto("/practice");
    await expect(page.getByTestId("practice-book")).toHaveValue(first.book_id);
    // The quiz station opens this reading's own quiz, at 100% after the missed round.
    await expect(page.getByTestId("station-quiz")).toHaveAttribute("href", `/daily?quiz=${first.id}`);
    await expect(page.getByTestId("station-quiz").getByTestId("task-progress")).toContainText("4/4");
    // The words as written in the book.
    await expect(page.getByTestId("practice-focus")).toContainText("walked down");
    await expect(page.getByTestId("focus-word-meaning")).toHaveCount(0);
    await page.getByTestId("focus-word").filter({ hasText: "bank" }).click();
    await expect(page.getByTestId("focus-word-meaning")).toHaveText("גדה");
    // Every station opens a ready exercise: no AI call.
    for (const station of ["fill_blank", "reading_comprehension", "sentence_construction"]) {
      await page.goto("/practice");
      await page.getByTestId(`station-${station}`).click();
      await expect(page.getByText("Today’s words · The River House")).toBeVisible();
      await expect(page.getByTestId("exercise")).toBeVisible();
    }
    expect(await aiCalls()).toBe(calls);

    // A station is completed to 100%: a wrong answer comes back until it is right. No AI needed.
    await db().query(
      `delete from public.exercises e where e.daily_session_id = $1 and e.type = 'fill_blank'
         and e.id <> (select min(id::text)::uuid from public.exercises where daily_session_id = $1 and type = 'fill_blank')`,
      [first.id],
    );
    await page.goto("/practice");
    await page.getByTestId("station-fill_blank").click();
    await expect(page.getByTestId("station-progress")).toContainText("Answered right: 0 of 1");
    const exercise = page.getByTestId("exercise");
    await exercise.getByRole("button", { name: /^[A-D] fast$/ }).click();
    await expect(page.getByTestId("feedback")).toBeVisible();
    await page.getByRole("button", { name: "Next exercise" }).click();
    await exercise.getByRole("button", { name: /^[A-D] old$/ }).click();
    await expect(page.getByTestId("station-progress")).toContainText("Answered right: 1 of 1");
    await page.getByRole("button", { name: "Next exercise" }).click();
    await expect(page.getByTestId("station-complete")).toBeVisible();
    expect(await aiCalls()).toBe(calls);
    await page.goto("/practice");
    await expect(page.getByTestId("station-fill_blank").getByTestId("task-progress")).toContainText("100%");
    await expect(page.getByTestId("station-fill_blank").getByTestId("task-progress")).toContainText("1/1");
    // The reading's progress: the quiz and this task are at 100% (2 of the 6 required tasks).
    await expect(page.getByTestId("station-quiz").getByTestId("task-progress")).toContainText("100%");
    await expect(page.getByTestId("station-translation").getByTestId("task-progress")).toContainText("0%");
    await expect(page.getByTestId("reading-percent")).toHaveText("33%");
    await expect(page.getByTestId("reading-left")).toHaveText("2 of 6 tasks at 100% · 4 left to finish");
    // Flashcards, conversation, free writing and "which is correct" are optional, not in the 100%.
    const optional = page.getByTestId("optional-stations");
    for (const key of ["flashcards", "chat", "free_writing", "choose_correct"]) {
      await expect(optional.getByTestId(`station-${key}`).getByTestId("optional-badge")).toBeVisible();
      await expect(page.getByTestId("required-stations").getByTestId(`station-${key}`)).toHaveCount(0);
    }

    // English in an exercise: a tap on a word shows its meaning (not saved to the vocabulary).
    await page.getByTestId("station-grammar_correction").click();
    await page.getByTestId("tappable-word").first().click();
    await expect(page.getByTestId("translation-panel").getByTestId("translation-he")).toBeVisible();
    await expect(page.getByTestId("add-to-vocabulary")).toBeVisible();
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();

    // A double tap on a word opens its full panel, with its forms.
    await page.goto("/practice");
    await page.getByTestId("focus-word").filter({ hasText: "bank" }).dblclick();
    await expect(page.getByTestId("translation-panel").getByTestId("word-forms")).toContainText("banks");
    await expect(page.getByTestId("translation-panel").getByTestId("translation-he")).toHaveText("גדה");
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();

    // Flashcards start with the day's words (both directions).
    await page.goto("/vocabulary/review");
    await expect(page.getByTestId("review-mode-today")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("4 left")).toBeVisible();

    // Another book: its own daily passage; the first book keeps its own.
    const second = makeTxtBook(2).replace(/The River House/g, "The Hill House").replace(/THE RIVER HOUSE/g, "THE HILL HOUSE");
    await uploadFile(page, "second.txt", "text/plain", Buffer.from(second));
    await page.goto("/daily");
    await page.getByTestId("daily-book").selectOption({ label: "The Hill House" });
    await expect(page.getByTestId("daily-ready")).toBeVisible({ timeout: 30_000 });
    const todays = async () => (await sessions())
      .filter((s) => s.session_date.getTime() === first.session_date.getTime())
      .map((s) => [s.book_title, s.status]).sort();
    expect(await todays()).toEqual([["The Hill House", "reading"], ["The River House", "done"]]);
    await page.getByTestId("daily-book").selectOption({ label: "The River House" });
    await expect(page.getByTestId("daily-done")).toBeVisible();

    // The next day: yesterday's summary is the reminder, and the new passage is ready at once.
    await db().query("update public.daily_sessions set session_date = session_date - 1000 where user_id = $1", [user.id]);
    await db().query("update public.daily_sessions set session_date = session_date + 999 where user_id = $1", [user.id]);
    const nextDay = await aiCalls();
    await page.goto("/");
    await expect(page.getByTestId("daily-card")).toContainText("סיכום הקריאה של היום");
    await page.getByTestId("daily-card").click();
    await expect(page.getByTestId("previous-summary")).toContainText("סיכום הקריאה של היום");
    await expect(page.getByTestId("daily-ready")).toBeVisible();
    await page.getByTestId("daily-text").locator("p span.w").first().click();
    await expect(panel.getByTestId("no-ai-note")).toBeVisible();
    expect(await aiCalls()).toBe(nextDay);

    await panel.getByRole("button", { name: "Close", exact: true }).click();

    // Arrows: left goes back to yesterday's reading (done, with its practice), right returns.
    await expect(page.getByTestId("reading-next")).toBeDisabled();
    await page.getByTestId("reading-prev").click();
    await expect(page.getByTestId("daily-done")).toBeVisible();
    await expect(page.getByTestId("reading-label")).toContainText("An earlier reading");
    await expect(page.getByTestId("daily-another")).toHaveCount(0);
    await expect(page.getByTestId("practice-focus")).toContainText("bank");
    await expect(page.getByTestId("reading-prev")).toBeDisabled();
    await page.getByTestId("reading-next").click();
    await expect(page.getByTestId("daily-ready")).toBeVisible();
    await expect(page.getByTestId("reading-next")).toBeDisabled();
  });

  test("reading on (scrolling) closes the open translation; a tap opens it again", async ({ authed: page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await uploadFile(page, "scroll.txt", "text/plain", Buffer.from(makeTxtBook(2)));
    await page.goto("/daily");
    await expect(page.getByTestId("daily-ready")).toBeVisible({ timeout: 30_000 });
    const panel = page.getByTestId("translation-panel");
    await dailyWord(page, "bank").click();
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    // Even a tiny scroll closes it.
    await page.waitForTimeout(300);
    await expect(panel).toBeVisible();
    await page.evaluate(() => window.scrollBy(0, 15));
    await expect(panel).toHaveCount(0);
    await dailyWord(page, "bank").click();
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
  });

  test("another daily reading the same day uses the next passage; the book's mark follows the daily reading", async ({ authed: page, user }) => {
    const sessions = async () => (await db().query("select * from public.daily_sessions where user_id = $1 order by session_date, seq", [user.id])).rows;
    await uploadFile(page, "more.txt", "text/plain", Buffer.from(makeTxtBook(4)));
    await page.goto("/daily");
    await expect(page.getByTestId("daily-ready")).toBeVisible({ timeout: 30_000 });
    const first = (await sessions())[0];
    await page.getByTestId("daily-finish-reading").click();
    await expect(page.getByTestId("daily-done")).toBeVisible();
    await expect(page.getByTestId("tomorrow-ready")).toBeVisible({ timeout: 30_000 });
    const tomorrow = (await sessions())[1];
    expect(tomorrow.seq).toBe(1);

    // Another reading today: tomorrow's prepared passage becomes today's second reading (no AI needed).
    let requests = 0;
    page.on("request", (r) => { if (/\/api\/translate/.test(r.url())) requests++; });
    await page.getByTestId("daily-another").click();
    await expect(page.getByTestId("daily-seq")).toHaveText("Reading 2 today");

    // Started by mistake: it can be cancelled (it is tomorrow's again), then started again.
    await expect(page.getByTestId("today-readings").getByRole("button")).toHaveCount(2);
    await page.getByTestId("today-readings").getByRole("button", { name: /Reading 1/ }).click();
    await expect(page.getByTestId("daily-done")).toBeVisible();
    await page.getByTestId("today-readings").getByRole("button", { name: /Reading 2/ }).click();
    await page.getByTestId("daily-undo-another").click();
    await expect(page.getByTestId("daily-done")).toBeVisible();
    await expect(page.getByTestId("today-readings")).toHaveCount(0);
    await expect.poll(async () => (await sessions()).map((s) => [s.id, s.seq, s.session_date.getTime() > first.session_date.getTime()])).toEqual([[first.id, 1, false], [tomorrow.id, 1, true]]);
    await page.getByTestId("daily-another").click();
    await expect(page.getByTestId("daily-seq")).toHaveText("Reading 2 today");
    await expect(page.getByTestId("daily-ready")).toBeVisible();
    await expect(page.getByTestId("previous-summary")).toBeVisible();
    const moved = (await sessions()).find((s) => s.id === tomorrow.id);
    expect(moved.session_date.getTime()).toBe(first.session_date.getTime());
    expect(moved.seq).toBe(2);
    await page.getByTestId("daily-text").locator("p span.w").first().click();
    await expect(page.getByTestId("translation-panel").getByTestId("no-ai-note")).toBeVisible();
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();
    expect(requests).toBe(0);

    // A new passage for tomorrow is made after it, and finishing moves the book's mark on.
    await expect.poll(async () => (await sessions()).length, { timeout: 30_000 }).toBe(3);
    const next = (await sessions())[2];
    expect(next.start_loc.section * 1000 + next.start_loc.block).toBeGreaterThan(moved.end_loc.section * 1000 + moved.end_loc.block);
    await page.getByTestId("daily-finish-reading").click();
    await expect(page.getByTestId("daily-done")).toBeVisible();
    const position = await db().query("select location from public.reading_positions where user_id = $1", [user.id]);
    expect(position.rows[0].location).toMatchObject({ section: moved.end_loc.section, block: moved.end_loc.block });
    const activity = await db().query("select words_read from public.daily_activity where user_id = $1", [user.id]);
    expect(activity.rows[0].words_read).toBe(first.word_count + moved.word_count);

    // The book itself shows that mark (the end of the daily passage), and it cannot be set there.
    await page.goto("/library");
    await page.getByRole("link", { name: "Read: The River House" }).click();
    const marked = page.getByTestId("reader-text").locator("span.w.marked");
    await expect(marked).toBeInViewport();
    await expect(marked).toHaveAttribute("data-b", String(moved.end_loc.block));
    await expect(page.getByRole("button", { name: "Mark the book as finished" })).toHaveCount(0);
  });
});
