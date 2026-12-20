import { test, expect, aiCalls, db } from "./fixtures";
import { makeTxtBook } from "./books";
import { openBook, setMark, uploadFile } from "./helpers";

test.describe("AI exercises, evaluation and adaptive tracking", () => {
  test("translation exercise: generation, AI evaluation with feedback, XP only on the first attempt", async ({ authed: page, user }) => {
    await page.goto("/practice/translation");
    const ex = page.getByTestId("exercise");
    await expect(ex.getByText(/הבית הישן עומד ליד הנהר/)).toBeVisible();

    // A batch is generated once and stored for reuse.
    const stored = await db().query("select count(*)::int as n from public.exercises where user_id = $1 and type = 'translation'", [user.id]);
    expect(stored.rows[0].n).toBeGreaterThan(1);

    await page.getByLabel("Your answer").fill("The old house is near the river, wrong");
    await page.getByRole("button", { name: "Submit" }).click();
    const fb = page.getByTestId("feedback");
    await expect(fb).toBeVisible();
    await expect(fb.getByText("Score: 40/100")).toBeVisible();
    await expect(fb.getByText("Verb tenses")).toBeVisible();
    await expect(fb.getByText("An alternative natural phrasing.")).toBeVisible();
    await expect(fb.getByText("Reference answer:")).toBeVisible();

    // Mistakes are tracked for adaptive learning.
    const mistakes = await db().query("select category from public.user_mistakes where user_id = $1", [user.id]);
    expect(mistakes.rows.map((r) => r.category)).toContain("verb_tense");

    // Exact reference answer is accepted locally (no AI call) on the next exercise.
    await page.getByRole("button", { name: "Next exercise" }).click();
    // No full stop at the end: still an exact, correct answer.
    await page.getByLabel("Your answer").fill("The old house stands by the river");
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByTestId("feedback").getByText("Score: 100/100")).toBeVisible();
    await expect(page.getByTestId("your-sentence")).toHaveText("The old house stands by the river");
    await expect(page.getByTestId("right-sentence")).toHaveCount(0);

    const xp = await db().query("select coalesce(sum(amount),0)::int as n from public.xp_events where user_id = $1 and source = 'exercise'", [user.id]);
    expect(xp.rows[0].n).toBe(4 + 10);

    // Resubmitting an already-answered exercise does not award XP again.
    const { rows: [attempt] } = await db().query("select exercise_id from public.exercise_attempts where user_id = $1 order by created_at limit 1", [user.id]);
    const res = await page.request.post("/api/exercises/submit", { data: { exerciseId: attempt.exercise_id, answer: "The old house stands by the river." } });
    expect(res.ok()).toBe(true);
    const xp2 = await db().query("select coalesce(sum(amount),0)::int as n from public.xp_events where user_id = $1 and source = 'exercise'", [user.id]);
    expect(xp2.rows[0].n).toBe(14);

    // Translation goal counts the exercises.
    const act = await db().query("select translations from public.daily_activity where user_id = $1", [user.id]);
    expect(act.rows[0].translations).toBe(2);
  });

  test("a self-contradicting \"corrected\" answer is re-checked before it is shown", async ({ authed: page }) => {
    await page.goto("/practice/translation");
    await expect(page.getByTestId("exercise")).toBeVisible();
    const before = await aiCalls();
    await page.getByLabel("Your answer").fill("We will travel europe in the next summer");
    await page.getByRole("button", { name: "Submit" }).click();
    const fb = page.getByTestId("feedback");
    // The first evaluation dropped "next"; the retry keeps the full meaning.
    await expect(fb.getByText("We will travel around Europe next summer.")).toBeVisible();
    await expect(fb.getByText("We will travel to Europe in the summer.")).toHaveCount(0);
    await expect(fb.getByText("לא משתמשים ב-the לפני next summer.")).toBeVisible();
    // The learner's sentence is shown above the correct one, with the different words marked.
    await expect(fb.getByTestId("your-sentence")).toHaveText("We will travel europe in the next summer");
    await expect(fb.getByTestId("your-sentence").locator("span.line-through")).toHaveText(["europe", "in", "the"]);
    await expect(fb.getByTestId("right-sentence").locator("strong")).toHaveText(["around", "Europe"]);
    expect(await aiCalls()).toBe(before + 2);
  });

  test("fill-in-the-blank is evaluated locally; grammar correction accepts the fix", async ({ authed: page }) => {
    await page.goto("/practice/fill_blank");
    await page.getByRole("button", { name: /^[A-D] fast$/ }).click();
    await expect(page.getByTestId("feedback").getByText("Not quite")).toBeVisible();
    await expect(page.getByTestId("feedback").getByText("Correct answer:")).toBeVisible();
    await page.getByRole("button", { name: "Next exercise" }).click();
    await page.getByRole("button", { name: /^[A-D] old$/ }).click();
    await expect(page.getByTestId("feedback").getByText("Correct!")).toBeVisible();

    await page.goto("/practice/grammar_correction");
    await expect(page.getByText("She go to school yesterday.")).toBeVisible();
    await page.getByLabel("Your answer").fill("She went to school yesterday.");
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByTestId("feedback").getByText("Score: 100/100")).toBeVisible();
  });

  test("sentence construction and free writing get structured AI feedback", async ({ authed: page }) => {
    await page.goto("/practice/sentence_construction");
    await expect(page.getByTestId("exercise").locator("p.text-2xl", { hasText: "resilient" })).toBeVisible();
    await page.getByLabel("Your answer").fill("My grandmother is a resilient woman who never gives up.");
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByTestId("feedback").getByText("Score: 88/100")).toBeVisible();
    await expect(page.getByTestId("feedback").getByText("Strengths")).toBeVisible();

    await page.goto("/practice/free_writing");
    await expect(page.getByText(/Summarise what you have read/)).toBeVisible();
    await page.getByLabel("Your answer").fill("Anna lives in an old house by the river. She likes to read in the garden and listen to the birds. One day a strange letter arrives and she wants to know who sent it to her family.");
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByTestId("feedback").getByText("Meaning", { exact: true })).toBeVisible();
  });

  test("\"Too easy\" raises the difficulty and serves a harder exercise", async ({ authed: page, user }) => {
    await page.goto("/practice/fill_blank");
    const ex = page.getByTestId("exercise");
    await expect(ex.getByText("Difficulty 2/5")).toBeVisible();
    await page.getByTestId("too-easy").click();
    await expect(page.getByText("Difficulty raised to 3/5")).toBeVisible();
    // The pool generated at level 2 is not reused: the next exercise is at level 3.
    await expect(ex.getByText("Difficulty 3/5")).toBeVisible();
    const level = await db().query("select level::float from public.skill_levels where user_id = $1 and skill = 'fill_blank'", [user.id]);
    expect(level.rows[0].level).toBe(3);
    const gen = await db().query("select distinct difficulty from public.exercises where user_id = $1 and type = 'fill_blank' order by 1", [user.id]);
    expect(gen.rows.map((r) => r.difficulty)).toEqual([2, 3]);

    await page.getByTestId("too-hard").click();
    await expect(page.getByText("Difficulty lowered to 2/5.")).toBeVisible();
    await expect(ex.getByText("Difficulty 2/5")).toBeVisible();
  });

  test("reading comprehension needs reading progress and only uses text already read", async ({ authed: page, user }) => {
    await page.goto("/practice/reading_comprehension");
    await expect(page.getByText("Add and read a book first.")).toBeVisible();

    await uploadFile(page, "comp.txt", "text/plain", Buffer.from(makeTxtBook(3)));
    await openBook(page, "The River House");
    const last = page.getByTestId("reader-text").locator('[data-section="0"] span.w').last();
    await setMark(user.id, { section: 0, block: Number(await last.getAttribute("data-b")), char: Number(await last.getAttribute("data-s")) }, 0.34);

    await page.goto("/practice/reading_comprehension");
    await expect(page.getByText(/Where does the old house stand\?/)).toBeVisible();
    // Stored with the reading progress at generation time (spoiler guard for reuse).
    const ex = await db().query("select source_progress from public.exercises where user_id = $1 and type = 'reading_comprehension' limit 1", [user.id]);
    expect(Number(ex.rows[0].source_progress)).toBeGreaterThan(0);
    await page.getByRole("button", { name: /^[A-D] By the river$/ }).click();
    await expect(page.getByTestId("feedback").getByText("Correct!")).toBeVisible();
    const act = await db().query("select comprehension from public.daily_activity where user_id = $1", [user.id]);
    expect(act.rows[0].comprehension).toBe(1);
  });

  test("conversation with corrections", async ({ authed: page, user }) => {
    await page.goto("/practice/chat");
    await page.getByLabel("Write in English…").fill("I has read two chapters.");
    await page.getByRole("button", { name: "Send" }).click();
    const log = page.getByTestId("chat-log");
    await expect(log.getByText("What did you like most about the chapter?")).toBeVisible();
    await expect(log.getByText("I have", { exact: true })).toBeVisible();
    const msgs = await db().query("select count(*)::int as n from public.conversation_messages where user_id = $1", [user.id]);
    expect(msgs.rows[0].n).toBe(2);
    // The conversation is resumed after a reload.
    await page.reload();
    await expect(page.getByTestId("chat-log").getByText("I has read two chapters.")).toBeVisible();
  });
});
