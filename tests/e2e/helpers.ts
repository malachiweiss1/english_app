import type { Page } from "@playwright/test";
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
