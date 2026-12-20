import { test, expect } from "./fixtures";
import { makeTxtBook } from "./books";
import { openBook, uploadFile, word } from "./helpers";

test.describe("mobile (iPhone viewport)", () => {
  test("bottom navigation works and pages do not overflow horizontally", async ({ authed: page }) => {
    const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Library" }) }).last();
    await expect(nav).toBeVisible();
    for (const [name, path] of [["Library", "/library"], ["Practice", "/practice"], ["Vocabulary", "/vocabulary"], ["Progress", "/progress"], ["Home", "/"]] as const) {
      await nav.getByRole("link", { name }).click();
      await expect(page).toHaveURL(new RegExp(`${path === "/" ? "/$" : path}`));
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
    }
  });

  test("tapping a word opens the translation panel inside the viewport", async ({ authed: page }) => {
    await uploadFile(page, "mobile.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await word(page, "river").tap();
    const panel = page.getByTestId("translation-panel");
    await expect(panel.getByTestId("translation-he")).toHaveText("נהר");
    const vp = page.viewportSize()!;
    // Wait for the slide-in animation to finish before measuring.
    await expect.poll(async () => { const b = await panel.boundingBox(); return b ? b.y + b.height : Infinity; }).toBeLessThanOrEqual(vp.height + 1);
    const box = await panel.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
  });

  test("a touch long-press no longer marks the word; a normal tap translates", async ({ authed: page }) => {
    await uploadFile(page, "touch.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    const target = word(page, "garden");
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const box = (await target.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForTimeout(800);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
    await expect(page.getByTestId("reader-text").locator("span.w.marked")).toHaveCount(0);
    await expect(page.getByTestId("reader-progress")).toHaveText("0%");
    if (await page.getByTestId("translation-panel").count()) await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();

    await word(page, "river").tap();
    await expect(page.getByTestId("translation-panel").getByTestId("translation-he")).toHaveText("נהר");
  });

  test("Hebrew interface switches to RTL", async ({ authed: page }) => {
    await page.goto("/settings");
    await page.getByRole("radio", { name: "עברית" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "הגדרות" })).toBeVisible();
    await page.getByRole("radio", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });
});
