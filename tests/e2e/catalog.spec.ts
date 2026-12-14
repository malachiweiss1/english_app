import { test, expect, db } from "./fixtures";

test.describe("discover books (Project Gutenberg)", () => {
  test("search the catalogue and add an EPUB to my books in one tap", async ({ authed: page, user }) => {
    await page.goto("/library");
    await page.getByTestId("discover-books").click();
    await expect(page).toHaveURL(/\/library\/discover$/);

    // Popular books are listed; books without an EPUB edition are hidden.
    const results = page.getByTestId("catalog-results");
    await expect(results.getByText("Pride and Prejudice")).toBeVisible();
    await expect(results.getByText("Jane Austen")).toBeVisible();
    await expect(results.getByText("No Epub Here")).toHaveCount(0);

    // Topics and search narrow the list.
    await page.getByRole("radio", { name: "Science fiction" }).click();
    await expect(page.getByTestId("catalog-book")).toHaveCount(1);
    await expect(results.getByText(/Frankenstein/)).toBeVisible();
    await page.getByRole("radio", { name: "Popular" }).click();
    await page.getByTestId("catalog-search").fill("austen");
    await expect(page.getByTestId("catalog-book")).toHaveCount(1);

    await page.getByTestId("catalog-add").click();
    await expect(page.getByText("\"Pride and Prejudice\" added to your library.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("catalog-book").getByRole("link", { name: "In my books" })).toBeVisible();
    const rows = (await db().query("select title, author, format, storage_path from public.books where user_id = $1", [user.id])).rows;
    expect(rows).toEqual([expect.objectContaining({ title: "Pride and Prejudice", author: "Jane Austen", format: "epub" })]);
    expect(rows[0].storage_path).toMatch(new RegExp(`^${user.id}/`));

    // It opens in the reader like any uploaded book.
    await page.getByTestId("catalog-book").getByRole("link", { name: "In my books" }).click();
    await expect(page.getByTestId("reader-text")).toContainText("It is a truth universally acknowledged");
  });

  test("the catalogue routes require sign-in", async ({ request }) => {
    expect((await request.get("/api/catalog/search?q=austen")).status()).toBe(401);
    expect((await request.get("/api/catalog/download?id=1342")).status()).toBe(401);
  });
});
