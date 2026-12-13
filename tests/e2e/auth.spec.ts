import { test, expect, createUser, login, env, PASSWORD } from "./fixtures";

test.describe("authentication & authorization", () => {
  test("unauthenticated visitors are redirected to login; APIs return 401", async ({ page, request }) => {
    await page.goto("/library");
    await expect(page).toHaveURL(/\/login\?next=%2Flibrary/);
    await expect(page.getByText("Registration is disabled")).toBeVisible();

    const res = await request.post("/api/translate", { data: { selection: "bank", sentence: "The bank." } });
    expect(res.status()).toBe(401);
    const status = await request.get("/api/ai/status");
    expect(status.status()).toBe(401);
  });

  test("wrong password shows an error", async ({ page }) => {
    const user = await createUser();
    await page.goto("/login");
    await page.locator("#email").fill(user.email);
    await page.locator("#password").fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Invalid email or password.")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("public sign-up is disabled", async () => {
    const { apiUrl, publishableKey } = env();
    const res = await fetch(`${apiUrl}/auth/v1/signup`, {
      method: "POST",
      headers: { apikey: publishableKey, "content-type": "application/json" },
      body: JSON.stringify({ email: "intruder@example.test", password: PASSWORD }),
    });
    expect(res.ok).toBe(false);
    expect(await res.text()).toMatch(/signup|disabled/i);
  });

  test("login, redirect back to the requested page, and sign out", async ({ page }) => {
    const user = await createUser();
    await page.goto("/vocabulary");
    await expect(page).toHaveURL(/\/login/);
    await page.locator("#email").fill(user.email);
    await page.locator("#password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/vocabulary$/);

    await page.goto("/settings");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });

  test("a user cannot open another user's book", async ({ browser }) => {
    const owner = await createUser();
    const other = await createUser();
    // Owner's book row inserted directly; the other user must not see it.
    const { db } = await import("./fixtures");
    const { rows } = await db().query(
      `insert into public.books (user_id, title, format, storage_path, file_size)
       values ($1, 'Private Diary', 'txt', $2, 10) returning id`,
      [owner.id, `${owner.id}/x/book.txt`],
    );
    const page = await browser.newPage();
    await login(page, other.email);
    await page.goto(`/read/${rows[0].id}`);
    await expect(page.getByText("Could not open this book.")).toBeVisible();
    await page.goto("/library");
    await expect(page.getByText("Private Diary")).toHaveCount(0);
    await page.close();
  });
});
