import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";

/** Uploads a book and waits until processing has finished (success toast or an error/warning). */
export async function uploadFile(page: Page, name: string, mimeType: string, buffer: Buffer, expect_: "added" | "any" = "added") {
  await page.goto("/library");
  await page.getByTestId("upload-input").setInputFiles({ name, mimeType, buffer });
  if (expect_ === "added") await expect(page.getByText(/added to your library\./).first()).toBeVisible({ timeout: 30_000 });
}

export async function openBook(page: Page, title: string) {
  await page.goto("/library");
  await page.getByRole("link", { name: `Read: ${title}` }).click();
  await expect(page).toHaveURL(/\/read\//);
}

export function word(page: Page, text: string, nth = 0) {
  return page.getByTestId("reader-text").locator("span.w", { hasText: new RegExp(`^${text}$`) }).nth(nth);
}

/** Long-press (mouse held still) — marks "I read up to here" in the reader. */
export async function longPress(page: Page, target: Locator) {
  const isWord = await target.evaluate((el) => el.classList.contains("w"));
  for (let attempt = 0; attempt < 3; attempt++) {
    // Centre it: "in view" is not enough when the word sits behind the fixed header or footer.
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    // Wait until scrolling (smooth wheel scrolling, section loading) has settled: a scroll cancels a long press.
    await expect.poll(async () => {
      const a = await page.evaluate(() => window.scrollY);
      await page.waitForTimeout(250);
      return a === (await page.evaluate(() => window.scrollY));
    }).toBe(true);
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    if (!isWord || (await target.evaluate((el) => el.classList.contains("marked")))) return;
  }
}

/** Scrolls down the continuous reader until the given section is mounted. */
export async function scrollToSection(page: Page, section: number) {
  const el = page.getByTestId("reader-text").locator(`[data-section="${section}"]`);
  await expect(async () => {
    await page.mouse.wheel(0, 2500);
    await expect(el).toBeAttached({ timeout: 700 });
  }).toPass({ timeout: 20_000 });
  return el;
}
