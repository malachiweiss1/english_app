import { test, expect, db } from "./fixtures";
import { makeTxtBook } from "./books";
import { openBook, uploadFile, word } from "./helpers";

async function saveWord(page: import("@playwright/test").Page, text: string, nth = 0) {
  await word(page, text, nth).click();
  const panel = page.getByTestId("translation-panel");
  await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible(); // single words save automatically
  await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();
}

test.describe("vocabulary, spaced repetition, XP and goals", () => {
  test("saved words appear in the vocabulary list; flashcard reviews are scheduled with FSRS and award XP once", async ({ authed: page, user }) => {
    await uploadFile(page, "vocab.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await saveWord(page, "river");
    await saveWord(page, "garden");

    await page.goto("/vocabulary");
    const list = page.getByTestId("vocabulary-list");
    await expect(list.getByText("river")).toBeVisible();
    await expect(list.getByText("garden")).toBeVisible();
    await page.getByLabel("Search words").fill("gard");
    await expect(list.getByText("river")).toHaveCount(0);
    await expect(list.getByText("garden")).toBeVisible();

    // Saving words: +1 new_words each and 2 XP each.
    const act = await db().query("select new_words, xp_earned from public.daily_activity where user_id = $1", [user.id]);
    expect(act.rows[0]).toMatchObject({ new_words: 2 });

    await page.goto("/vocabulary/review");
    let reviewed = 0;
    while (reviewed < 4) {
      await expect(page.getByTestId("flashcard")).toBeVisible();
      await expect(page.getByTestId("flashcard-answer")).toHaveCount(0); // the next question is shown
      await expect(page.getByTestId("choice")).toHaveCount(4);
      await page.locator('[data-testid="choice"][data-correct="true"]').click();
      await expect(page.getByTestId("flashcard-answer")).toBeVisible();
      await expect(page.getByTestId("choice-result")).toHaveText("Correct!");
      // A right answer moves on by itself (no Continue button).
      await expect(page.getByTestId("next-card")).toHaveCount(0);
      reviewed++;
      await expect(page.getByTestId("choice-result")).toHaveCount(0);
      // Cards rated Good on first sight come back within the learning steps; stop after 4 ratings.
      if (await page.getByText("Session complete").isVisible()) break;
    }

    await expect.poll(async () => (await db().query("select count(*)::int as n from public.vocabulary_reviews where user_id = $1", [user.id])).rows[0].n).toBe(reviewed);
    const cards = await db().query("select state, reps, due from public.vocabulary_cards where user_id = $1 and reps > 0", [user.id]);
    expect(cards.rows.length).toBeGreaterThan(0);
    for (const c of cards.rows) expect(new Date(c.due).getTime()).toBeGreaterThan(Date.now() - 1000);

    // One success never makes a word "mastered".
    const status = await db().query("select status from public.vocabulary where user_id = $1", [user.id]);
    for (const r of status.rows) expect(r.status).not.toBe("mastered");

    // Review XP: at most 1 XP per card per day, however many times it is reviewed.
    const xp = await db().query("select coalesce(sum(amount),0)::int as n from public.xp_events where user_id = $1 and source = 'review'", [user.id]);
    expect(xp.rows[0].n).toBeLessThanOrEqual(4);
    expect(xp.rows[0].n).toBeGreaterThan(0);
  });

  test("a wrong answer waits for Continue; a word can be left out of practice and brought back", async ({ authed: page, user }) => {
    await uploadFile(page, "skip.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await saveWord(page, "river");
    await saveWord(page, "garden");

    await page.goto("/vocabulary/review");
    await expect(page.getByTestId("choice")).toHaveCount(4);
    await page.locator('[data-testid="choice"]:not([data-correct])').first().click();
    await expect(page.getByTestId("choice-result")).toHaveText(/Not this time/);
    await page.waitForTimeout(1000);
    // Still on the same card until Continue.
    await expect(page.getByTestId("flashcard-answer")).toBeVisible();
    await page.getByTestId("next-card").click();
    await expect(page.getByTestId("flashcard-answer")).toHaveCount(0);

    // "Don't practise": every card of that word leaves the session (both directions).
    const front = (await page.getByTestId("flashcard").locator("p").first().innerText()).trim();
    const before = Number((await page.getByText(/\d+ left/).innerText()).match(/\d+/)![0]);
    await page.getByTestId("skip-word").click();
    await expect(page.getByText(/will not be practised/)).toBeVisible();
    const { rows } = await db().query("select lemma, translation_he from public.vocabulary where user_id = $1 and skip_practice", [user.id]);
    expect(rows).toHaveLength(1);
    expect([rows[0].lemma, rows[0].translation_he]).toContain(front);
    await expect.poll(async () => Number((await page.getByText(/\d+ left/).innerText().catch(() => "0 left")).match(/\d+/)![0])).toBeLessThan(before);
    for (let i = 0; i < 6; i++) {
      if (!(await page.getByTestId("flashcard").isVisible())) break;
      const shown = (await page.getByTestId("flashcard").locator("p").first().innerText()).trim();
      expect([rows[0].lemma, rows[0].translation_he]).not.toContain(shown);
      await page.locator('[data-testid="choice"][data-correct="true"]').click();
      await expect(page.getByTestId("choice-result")).toHaveCount(0);
    }
    // Not counted on the dashboard either.
    const dash = await db().query("select count(*)::int as n from public.vocabulary_cards c join public.vocabulary v on v.id = c.vocabulary_id where c.user_id = $1 and not v.skip_practice and c.state = 0", [user.id]);
    expect(dash.rows[0].n).toBeLessThanOrEqual(2);

    // Brought back from the word's details.
    await page.goto("/vocabulary");
    await page.getByTestId("vocabulary-list").getByText(rows[0].lemma).click();
    const toggle = page.getByTestId("practice-toggle");
    await expect(toggle).toContainText("Not practised");
    await toggle.getByRole("button", { name: "Practise again" }).click();
    await expect(toggle).toContainText("This word is in your reviews.");
    expect((await db().query("select count(*)::int as n from public.vocabulary where user_id = $1 and skip_practice", [user.id])).rows[0].n).toBe(0);
  });

  test("dashboard shows XP, daily challenge progress and due reviews", async ({ authed: page, user }) => {
    await uploadFile(page, "dash.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await expect(word(page, "river")).toBeVisible();
    for (const w of ["river", "garden", "house", "old", "quickly"]) {
      const target = word(page, w);
      if ((await target.count()) === 0) continue;
      await saveWord(page, w);
    }
    const saved = (await db().query("select count(*)::int as n from public.vocabulary where user_id = $1", [user.id])).rows[0].n;
    await page.goto("/");
    await expect(page.getByTestId("continue-reading")).toContainText("The River House");
    const challenge = page.getByTestId("daily-challenge");
    expect(saved).toBeGreaterThanOrEqual(4);
    await expect(challenge.getByRole("listitem").filter({ hasText: "Learn 5 new words" })).toContainText(`${Math.min(saved, 5)}/5`);
    await expect(page.getByTestId("today-xp")).toContainText(String(saved * 2 + (saved >= 5 ? 20 : 0)));
    // New cards are available for review.
    await expect(page.getByRole("link", { name: "Review now" })).toBeVisible();
    await expect(challenge.getByTestId("goal-reading_words")).toContainText("Read 200 words");
    // The database has every update, so no update notice is shown.
    await expect(page.getByTestId("db-update-notice")).toHaveCount(0);
    await expect(challenge.getByTestId("goal-reading_words")).toContainText("0/200");
    // Each goal row opens its activity.
    await expect(challenge.getByTestId("goal-new_words")).toHaveAttribute("href", /\/read\//);
    await expect(challenge.getByTestId("goal-translations")).toHaveAttribute("href", "/practice/translation");
    await challenge.getByTestId("goal-reviews").click();
    await expect(page).toHaveURL(/\/vocabulary\/review$/);
  });

  test("editing and deleting a vocabulary entry", async ({ authed: page, user }) => {
    await uploadFile(page, "edit.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await saveWord(page, "river");
    await page.goto("/vocabulary");
    await page.getByTestId("vocabulary-list").getByText("river").click();
    await page.getByLabel("Hebrew translation").fill("נהר גדול");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await db().query("select translation_he from public.vocabulary where user_id = $1", [user.id])).rows[0]?.translation_he).toBe("נהר גדול");
    // Saving closes the entry; reopen it to delete.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByTestId("vocabulary-list").getByText("river").click();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete" }).click();
    await expect.poll(async () => (await db().query("select count(*)::int as n from public.vocabulary where user_id = $1", [user.id])).rows[0].n).toBe(0);
  });
});
