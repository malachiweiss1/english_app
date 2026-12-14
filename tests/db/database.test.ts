import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  asAnon, asUser, createUser, deleteUser, insertBook, insertWord, pool, today, totalXp,
} from "./helpers";

let alice: string;
let bob: string;

beforeAll(async () => {
  alice = await createUser();
  bob = await createUser();
});

afterAll(async () => {
  await deleteUser(alice);
  await deleteUser(bob);
  await pool.end();
});

describe("user bootstrap", () => {
  it("creates profile, settings and the default 100 XP daily challenge", async () => {
    const goals = await asUser(alice, async (c) =>
      (await c.query("select goal_type, target, xp_reward from public.daily_goals order by sort_order")).rows);
    expect(goals).toEqual([
      { goal_type: "reading_words", target: 1000, xp_reward: 30 },
      { goal_type: "new_words", target: 5, xp_reward: 20 },
      { goal_type: "reviews", target: 10, xp_reward: 20 },
      { goal_type: "translations", target: 5, xp_reward: 20 },
      { goal_type: "comprehension", target: 1, xp_reward: 10 },
    ]);
    const settings = await asUser(alice, async (c) => (await c.query("select timezone from public.user_settings")).rows);
    expect(settings).toEqual([{ timezone: "Asia/Jerusalem" }]);
  });

  it("rejects invalid timezones", async () => {
    await expect(asUser(alice, (c) => c.query("update public.user_settings set timezone = 'Mars/Olympus'"))).rejects.toThrow(/invalid timezone/);
  });
});

describe("row level security", () => {
  it("isolates books between users", async () => {
    const bookId = await insertBook(alice, "Alice's secret book");
    const bobSees = await asUser(bob, async (c) => (await c.query("select id from public.books where id = $1", [bookId])).rows);
    expect(bobSees).toHaveLength(0);
    const bobUpdate = await asUser(bob, (c) => c.query("update public.books set title = 'hacked' where id = $1", [bookId]));
    expect(bobUpdate.rowCount).toBe(0);
    const bobDelete = await asUser(bob, (c) => c.query("delete from public.books where id = $1", [bookId]));
    expect(bobDelete.rowCount).toBe(0);
  });

  it("prevents inserting rows for another user", async () => {
    await expect(asUser(bob, (c) => c.query(
      "insert into public.books (user_id, title, format, storage_path, file_size) values ($1, 'x', 'txt', 'p', 1)", [alice],
    ))).rejects.toThrow(/row-level security/);
  });

  it("prevents referencing another user's book", async () => {
    const aliceBook = await insertBook(alice);
    await expect(asUser(bob, (c) => c.query(
      "insert into public.bookmarks (user_id, book_id, location) values ($1, $2, '{}')", [bob, aliceBook],
    ))).rejects.toThrow(/does not belong/);
  });

  it("gives anonymous users no access", async () => {
    // anon has no table privileges at all (and RLS would return no rows anyway).
    await expect(asAnon((c) => c.query("select * from public.books"))).rejects.toThrow(/permission denied/);
    await expect(asAnon((c) => c.query("select public.get_dashboard()"))).rejects.toThrow(/permission denied/);
  });

  it("blocks clients from writing XP, activity or achievements directly", async () => {
    await expect(asUser(alice, (c) => c.query(
      "insert into public.xp_events (user_id, source, source_key, amount, local_date) values ($1, 'exercise', 'x', 1000, current_date)", [alice],
    ))).rejects.toThrow(/permission denied|row-level security/);
    await expect(asUser(alice, (c) => c.query(
      "insert into public.daily_activity (user_id, activity_date, xp_earned) values ($1, current_date, 999)", [alice],
    ))).rejects.toThrow(/permission denied|row-level security/);
    await expect(asUser(alice, (c) => c.query("select public.award_xp($1, 'exercise', 'k', 10)", [alice])))
      .rejects.toThrow(/permission denied/);
  });

  it("ignores client attempts to change total_xp", async () => {
    const before = await totalXp(alice);
    await asUser(alice, (c) => c.query("update public.profiles set total_xp = 99999, display_name = 'A'"));
    expect(await totalXp(alice)).toBe(before);
  });

  it("restricts storage objects to the user's own folder", async () => {
    await expect(asUser(bob, (c) => c.query(
      "insert into storage.objects (bucket_id, name, owner_id) values ('books', $1, $2)", [`${alice}/x/book.pdf`, bob],
    ))).rejects.toThrow(/row-level security/);
    // Insert as bob, then look as alice, inside one transaction that is rolled back.
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: bob, role: "authenticated" })]);
      await client.query("set local role authenticated");
      const ok = await client.query(
        "insert into storage.objects (bucket_id, name, owner_id) values ('books', $1, $2) returning id", [`${bob}/x/book.pdf`, bob]);
      expect(ok.rowCount).toBe(1);
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: alice, role: "authenticated" })]);
      const aliceSees = await client.query("select name from storage.objects where name like $1", [`${bob}/%`]);
      expect(aliceSees.rows).toHaveLength(0);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});

describe("vocabulary and spaced repetition", () => {
  it("creates two cards (both directions) per saved word and awards XP once", async () => {
    const user = await createUser();
    const id = await insertWord(user, "ephemeral", "חולף");
    const cards = await asUser(user, async (c) =>
      (await c.query("select direction, state from public.vocabulary_cards where vocabulary_id = $1 order by direction", [id])).rows);
    expect(cards).toEqual([{ direction: "en_he", state: 0 }, { direction: "he_en", state: 0 }]);
    expect((await today(user)).new_words).toBe(1);
    expect(await totalXp(user)).toBe(2 + 10 /* first_word achievement */);
    await deleteUser(user);
  });

  it("enforces unique lemma+sense per user", async () => {
    const user = await createUser();
    await insertWord(user, "bank", "בנק");
    await insertWord(user, "bank", "גדה"); // different sense is allowed
    await expect(insertWord(user, "Bank", "בנק")).rejects.toThrow(/duplicate key/);
    await deleteUser(user);
  });

  it("records reviews atomically, rejects replays, and never masters after one success", async () => {
    const user = await createUser();
    const vocabId = await insertWord(user, "resilient", "עמיד");
    const cardId = await asUser(user, async (c) =>
      (await c.query("select id from public.vocabulary_cards where vocabulary_id = $1 and direction = 'en_he'", [vocabId])).rows[0].id);

    const review = (reps: number, state: number, stability: number) => asUser(user, async (c) =>
      (await c.query(
        "select public.record_review($1, 3, now() + interval '1 day', $2, 5, 0, 1, 0, $3, 0, $4, 1500) as r",
        [cardId, stability, reps, state],
      )).rows[0].r);

    const first = await review(1, 2, 400);
    expect(first.xp).toBe(1);
    // A single successful review — even with huge stability — must not master the word,
    // because the other direction has not been learned and reps < 3.
    expect(first.status).toBe("learning");

    await expect(review(1, 2, 400)).rejects.toThrow(/stale review/);

    const second = await review(2, 2, 400);
    expect(second.xp).toBe(0); // one review XP per card per day
    const t = await today(user);
    expect(t.reviews).toBe(2);
    expect(t.reviews_correct).toBe(2);
    await deleteUser(user);
  });

  it("marks a word mastered only when both directions are stable after 3+ reps", async () => {
    const user = await createUser();
    const vocabId = await insertWord(user, "meticulous", "קפדני");
    await pool.query(
      "update public.vocabulary_cards set state = 2, stability = 30, reps = 2 where vocabulary_id = $1", [vocabId]);
    const cards = (await pool.query("select id from public.vocabulary_cards where vocabulary_id = $1 order by direction", [vocabId])).rows;
    const reviewCard = (id: string) => asUser(user, async (c) =>
      (await c.query("select public.record_review($1, 3, now() + interval '30 days', 40, 5, 10, 30, 0, 3, 0, 2, 1000) as r", [id])).rows[0].r);
    expect((await reviewCard(cards[0].id)).status).toBe("reviewing");
    expect((await reviewCard(cards[1].id)).status).toBe("mastered");
    expect((await today(user)).words_mastered).toBe(1);
    await deleteUser(user);
  });
});

describe("reading time", () => {
  it("never accepts more active seconds than elapsed wall-clock time", async () => {
    const user = await createUser();
    const book = await insertBook(user);
    const session = randomUUID();
    const beat = (secs: number) => asUser(user, async (c) =>
      (await c.query("select public.reading_heartbeat($1, $2, $3, 1, 0.1) as r", [session, book, secs])).rows[0].r);

    const first = await beat(30);
    expect(first.accepted_seconds).toBe(30);
    const second = await beat(60); // sent immediately: almost no time has passed
    expect(second.accepted_seconds).toBeLessThanOrEqual(3);
    await deleteUser(user);
  });

  it("awards 1 XP per active minute and the reading goal at 10 minutes", async () => {
    const user = await createUser();
    const book = await insertBook(user);
    // The minutes goal is optional now (off by default); switch it on for this test.
    await pool.query("update public.daily_goals set is_active = false where user_id = $1", [user]);
    await pool.query("insert into public.daily_goals (user_id, goal_type, target, xp_reward) values ($1, 'reading_minutes', 10, 30)", [user]);
    const session = randomUUID();
    let total = 0;
    for (let i = 0; i < 6; i++) {
      // Simulate 2 minutes of elapsed wall-clock time between heartbeats.
      await pool.query("update public.reading_sessions set last_heartbeat_at = now() - interval '130 seconds' where id = $1", [session]);
      const r = await asUser(user, async (c) =>
        (await c.query("select public.reading_heartbeat($1, $2, 120, 2, 0.2) as r", [session, book])).rows[0].r);
      total = r.today_seconds;
    }
    expect(total).toBe(60 + 5 * 120);
    const xp = (await pool.query(
      "select source, sum(amount)::int as s from public.xp_events where user_id = $1 group by source order by source", [user])).rows;
    expect(xp).toContainEqual({ source: "reading", s: 11 });
    expect(xp).toContainEqual({ source: "daily_goal", s: 30 });
    expect((await today(user)).pages_read).toBe(12);
    await deleteUser(user);
  });

  it("counts words read towards the daily words goal, capped per call", async () => {
    const user = await createUser();
    const book = await insertBook(user);
    const words = (n: number) => asUser(user, async (c) =>
      (await c.query("select public.record_words_read($1, $2) as r", [book, n])).rows[0].r);
    expect((await words(600)).today_words).toBe(600);
    expect((await words(-50)).today_words).toBe(600);
    const done = await words(500);
    expect(done.today_words).toBe(1100);
    expect(done.xp).toBe(30); // the 1,000-word goal
    expect((await words(50_000)).today_words).toBe(11_100);
    const xp = (await pool.query("select count(*)::int as n from public.xp_events where user_id = $1 and source_key like 'reading_words:%'", [user])).rows[0].n;
    expect(xp).toBe(1);
    const goal = await asUser(user, async (c) => (await c.query("select public.get_dashboard() as d")).rows[0].d.goals[0]);
    expect(goal).toMatchObject({ goal_type: "reading_words", target: 1000, value: 11_100 });
    // Another user's book is refused.
    const other = await createUser();
    await expect(asUser(other, (c) => c.query("select public.record_words_read($1, 10)", [book]))).rejects.toThrow(/book not found/);
    await deleteUser(other);
    await deleteUser(user);
  });

  it("marks a book completed once and awards completion XP once", async () => {
    const user = await createUser();
    const book = await insertBook(user);
    for (const p of [0.99, 0.995]) {
      await asUser(user, (c) => c.query(
        `insert into public.reading_positions (book_id, user_id, location, progress) values ($1, $2, '{}', $3)
         on conflict (book_id) do update set progress = excluded.progress`, [book, user, p]));
    }
    const rows = (await pool.query("select count(*)::int as n from public.xp_events where user_id = $1 and source = 'book_completed'", [user])).rows;
    expect(rows[0].n).toBe(1);
    const achievements = (await pool.query("select achievement_code from public.user_achievements where user_id = $1", [user])).rows;
    expect(achievements.map((a) => a.achievement_code)).toContain("book_done");
    await deleteUser(user);
  });
});

describe("exercises and XP integrity", () => {
  async function exercise(user: string, type = "translation") {
    return asUser(user, async (c) => (await c.query(
      `insert into public.exercises (user_id, type, difficulty, prompt) values ($1, $2, 2, '{}') returning id`, [user, type],
    )).rows[0].id as string);
  }
  const attempt = (user: string, exerciseId: string, score: number) => asUser(user, (c) => c.query(
    `insert into public.exercise_attempts (user_id, exercise_id, exercise_type, answer, score, is_correct, evaluated_by, local_date)
     values ($1, $2, 'ignored', 'answer', $3, $4, 'ai', '2000-01-01')`, [user, exerciseId, score, score >= 70]));

  it("counts only the first attempt of an exercise toward XP and goals", async () => {
    const user = await createUser();
    const ex = await exercise(user);
    await attempt(user, ex, 80);
    await attempt(user, ex, 100);
    await attempt(user, ex, 100);
    const t = await today(user);
    expect(t.translations).toBe(1);
    expect(t.exercises).toBe(1);
    const xp = (await pool.query("select sum(amount)::int as s from public.xp_events where user_id = $1 and source = 'exercise'", [user])).rows[0].s;
    expect(xp).toBe(8);
    // The trigger overrides client-provided type and date.
    const row = (await pool.query("select exercise_type, local_date = public.user_local_date($1) as today from public.exercise_attempts where user_id = $1 limit 1", [user])).rows[0];
    expect(row).toEqual({ exercise_type: "translation", today: true });
    await deleteUser(user);
  });

  it("completes the translation goal after 5 translations and caps exercise XP per day", async () => {
    const user = await createUser();
    for (let i = 0; i < 5; i++) await attempt(user, await exercise(user), 100);
    const goal = (await pool.query(
      "select amount from public.xp_events where user_id = $1 and source = 'daily_goal' and source_key like 'translations:%'", [user])).rows;
    expect(goal).toEqual([{ amount: 20 }]);
    for (let i = 0; i < 30; i++) await attempt(user, await exercise(user, "fill_blank"), 100);
    const xp = (await pool.query("select sum(amount)::int as s from public.xp_events where user_id = $1 and source = 'exercise'", [user])).rows[0].s;
    expect(xp).toBe(250);
    await deleteUser(user);
  });

  it("adapts the skill level up for strong answers and down for weak ones", async () => {
    const user = await createUser();
    for (let i = 0; i < 3; i++) await attempt(user, await exercise(user), 100);
    const up = (await pool.query("select level::float from public.skill_levels where user_id = $1 and skill = 'translation'", [user])).rows[0].level;
    expect(up).toBeGreaterThan(2);
    for (let i = 0; i < 6; i++) await attempt(user, await exercise(user), 10);
    const down = (await pool.query("select level::float from public.skill_levels where user_id = $1 and skill = 'translation'", [user])).rows[0].level;
    expect(down).toBeLessThan(up);
    await deleteUser(user);
  });

  it("\"too easy\" / \"too hard\" move the level one whole step, within 1-5, only for the owner", async () => {
    const user = await createUser();
    const ex = await exercise(user);
    const rate = (who: string, rating: string) => asUser(who, async (c) =>
      (await c.query("select public.rate_exercise_difficulty($1, $2) as level", [ex, rating])).rows[0].level as number);
    expect(await rate(user, "easy")).toBe(3);
    expect(await rate(user, "easy")).toBe(4);
    expect(await rate(user, "easy")).toBe(5);
    expect(await rate(user, "easy")).toBe(5);
    expect(await rate(user, "hard")).toBe(1); // min(level 5, exercise difficulty 2) - 1
    expect(await rate(user, "hard")).toBe(1);
    await expect(rate(user, "boring")).rejects.toThrow(/invalid rating/);
    await expect(rate(bob, "easy")).rejects.toThrow(/exercise not found/);
    const level = (await pool.query("select level::float from public.skill_levels where user_id = $1 and skill = 'translation'", [user])).rows[0].level;
    expect(level).toBe(1);
    await deleteUser(user);
  });
});

describe("dashboard and statistics", () => {
  it("computes streaks from consecutive active days", async () => {
    const user = await createUser();
    await pool.query(
      `insert into public.daily_activity (user_id, activity_date, xp_earned)
       select $1, public.user_local_date($1) - d, 10 from unnest(array[1,2,3,6,7,8,9,10]) d`, [user]);
    const dash = await asUser(user, async (c) => (await c.query("select public.get_dashboard() as d")).rows[0].d);
    expect(dash.current_streak).toBe(3);
    expect(dash.longest_streak).toBe(5);
    expect(dash.week).toHaveLength(7);
    expect(dash.goals).toHaveLength(5);
    await deleteUser(user);
  });

  it("returns statistics for the requested window", async () => {
    const user = await createUser();
    await insertWord(user, "candid", "כן");
    const stats = await asUser(user, async (c) => (await c.query("select public.get_stats(7) as s")).rows[0].s);
    expect(stats.daily).toHaveLength(7);
    expect(stats.daily[6].total_words).toBe(1);
    expect(stats.totals.words_total).toBe(1);
    await deleteUser(user);
  });

  it("computes levels from XP", async () => {
    const { rows } = await pool.query(
      "select public.level_for_xp(x) as l from unnest(array[0, 99, 100, 299, 300, 1000, 4500]) x");
    expect(rows.map((r) => r.l)).toEqual([1, 1, 2, 2, 3, 5, 10]);
  });
});

describe("sentence pair dismissals", () => {
  it("lets users retire only their own pairs", async () => {
    const owner = await createUser();
    const other = await createUser();
    const ex = (await pool.query(
      "insert into public.exercises (user_id, type, difficulty, prompt) values ($1, 'translation', 2, '{}') returning id", [owner])).rows[0].id;
    const attempt = (await pool.query(
      `insert into public.exercise_attempts (user_id, exercise_id, exercise_type, answer, score, is_correct, evaluated_by, local_date)
       values ($1, $2, 'translation', 'She go home.', 50, false, 'ai', current_date) returning id`, [owner, ex])).rows[0].id;

    await expect(asUser(other, (c) => c.query("insert into public.sentence_pair_dismissals (user_id, attempt_id) values ($1, $2)", [other, attempt]))).rejects.toThrow(/row-level security/);
    await asUser(owner, (c) => c.query("insert into public.sentence_pair_dismissals (attempt_id) values ($1)", [attempt]));
    expect((await asUser(other, (c) => c.query("select * from public.sentence_pair_dismissals"))).rows).toHaveLength(0);
    expect((await asUser(owner, (c) => c.query("select attempt_id from public.sentence_pair_dismissals"))).rows).toEqual([{ attempt_id: attempt }]);
    await deleteUser(other);
    await deleteUser(owner);
  });
});
