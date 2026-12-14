import { test, expect, db } from "./fixtures";

async function seedAttempt(userId: string, hebrew: string, answer: string, corrected: string, mistake: { wrong: string; correct: string; description: string }) {
  const ex = await db().query(
    "insert into public.exercises (user_id, type, difficulty, prompt, solution) values ($1, 'translation', 2, $2, '{}') returning id",
    [userId, JSON.stringify({ type: "translation", hebrew, target_words: [] })]);
  await db().query(
    `insert into public.exercise_attempts (user_id, exercise_id, exercise_type, answer, score, is_correct, feedback, evaluated_by, local_date)
     values ($1, $2, 'translation', $3, 60, false, $4, 'ai', current_date)`,
    [userId, ex.rows[0].id, answer, JSON.stringify({ corrected, explanation_he: "הסבר קצר", mistakes: [{ ...mistake, category: "preposition" }] })]);
}

test.describe("which sentence is correct?", () => {
  test("pairs come from my corrected answers; a learned pair can be removed and restored", async ({ authed: page, user }) => {
    await page.goto("/practice/choose");
    await expect(page.getByText("No sentence pairs yet")).toBeVisible();

    await seedAttempt(user.id, "בקיץ הבא ניסע לים.", "We will go to the sea in the next summer.", "We will go to the sea next summer.",
      { wrong: "in the next summer", correct: "next summer", description: "עם next לא משתמשים ב-in" });
    await seedAttempt(user.id, "היא הולכת הביתה.", "She go home.", "She goes home.",
      { wrong: "go", correct: "goes", description: "גוף שלישי יחיד: goes" });

    await page.goto("/practice");
    await page.getByRole("link", { name: /Which sentence is correct\?/ }).click();
    const card = page.getByTestId("sentence-pair");
    await expect(card.getByTestId("pair-option")).toHaveCount(2);
    await expect(page.getByText("2 left")).toBeVisible();

    // Picking the wrong sentence shows the lesson and the pair comes back later.
    await card.locator('[data-testid="pair-option"]:not([data-correct])').click();
    await expect(page.getByTestId("pair-lesson")).toContainText("That is the sentence with the mistake.");
    await page.getByTestId("next-pair").click();
    await expect(page.getByText("2 left")).toBeVisible();

    // Picking the right one, then "Got it, remove": it is stored and never served again.
    const hebrew = await card.getByTestId("pair-hebrew").textContent();
    await card.locator('[data-testid="pair-option"][data-correct="true"]').click();
    await expect(page.getByTestId("pair-lesson")).toContainText("Correct!");
    await page.getByTestId("remove-pair").click();
    await expect(page.getByText("Removed. This pair will not come back.")).toBeVisible();
    await expect.poll(async () => (await db().query("select count(*)::int as n from public.sentence_pair_dismissals where user_id = $1", [user.id])).rows[0].n).toBe(1);

    await page.reload();
    await expect(page.getByText("1 left")).toBeVisible();
    await expect(card.getByTestId("pair-hebrew")).not.toHaveText(hebrew!);

    // Bring removed pairs back.
    await page.getByTestId("restore-pairs").click();
    await expect(page.getByText("2 left")).toBeVisible();
  });
});
