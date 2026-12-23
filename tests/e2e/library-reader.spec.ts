import fs from "node:fs/promises";
import path from "node:path";
import { test, expect, aiCalls, db, login } from "./fixtures";
import { makePdf, makeTxtBook, paragraphsToPages, RIVER_PARAGRAPHS } from "./books";
import { longPress, openBook, scrollToSection, setMark, uploadFile, word } from "./helpers";

test.describe("library, reader & contextual translation", () => {
  test("TXT upload extracts metadata; words are clickable and translated in context; cache avoids repeat AI calls", async ({ authed: page, user }) => {
    await uploadFile(page, "river-house.txt", "text/plain", Buffer.from(makeTxtBook()));
    await expect(page.getByText("\"The River House\" added to your library.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Read: The River House" })).toBeVisible();
    await expect(page.getByText("Test Writer").first()).toBeVisible();

    // Stored privately under the user's folder.
    const { rows } = await db().query("select storage_path, section_count, text_status from public.books where user_id = $1", [user.id]);
    expect(rows[0].storage_path.startsWith(`${user.id}/`)).toBe(true);
    expect(rows[0].text_status).toBe("ok");
    expect(rows[0].section_count).toBeGreaterThanOrEqual(3);

    await openBook(page, "The River House");
    await expect(word(page, "river")).toBeVisible();

    // "bank" in the river sentence → riverbank meaning.
    const before = await aiCalls();
    await word(page, "bank").click();
    const panel = page.getByTestId("translation-panel");
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    expect(await aiCalls()).toBe(before + 1);
    // A single tapped word is saved automatically, with its word forms.
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    await expect(panel.getByTestId("word-family")).toContainText("banks");
    // Each form comes with its own example sentence and translation.
    await expect(panel.getByTestId("word-form").filter({ hasText: "banks" }).getByTestId("word-form-example")).toContainText("There are two banks here.");
    await expect(page.getByTestId("reader-text").locator("span.w.saved", { hasText: /^bank$/ }).first()).toBeVisible();

    // "bank" in another sentence is highlighted (saved) → its saved meaning at once, with no AI call…
    await word(page, "bank", 1).click();
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    await expect(panel.getByTestId("no-ai-note")).toHaveText("From your vocabulary — no AI.");
    expect(await aiCalls()).toBe(before + 1);
    // …and "Translate for this sentence" gives the financial meaning (context-aware).
    await panel.getByRole("button", { name: "Translate for this sentence" }).click();
    await expect(panel.getByTestId("translation-he")).toHaveText("בנק");
    await expect(panel.getByTestId("no-ai-note")).toHaveCount(0);
    expect(await aiCalls()).toBe(before + 2);
    // Already saved in another sense → not saved again automatically; it can be added separately.
    await expect(panel.getByTestId("add-to-vocabulary")).toBeVisible();

    // Same word + same context again after a reload → remembered on the device: no request, no AI call.
    await page.reload();
    let requests = 0;
    page.on("request", (r) => { if (r.url().includes("/api/translate")) requests++; });
    await word(page, "bank", 1).click();
    await expect(panel.getByTestId("translation-he")).toHaveText("בנק");
    await word(page, "bank").click();
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    expect(requests).toBe(0);
    expect(await aiCalls()).toBe(before + 2);
    await expect(panel.getByTestId("no-ai-note")).toHaveText("Translated before — shown from memory, no AI.");
    const cache = await db().query("select count(*)::int as n from public.translation_cache where user_id = $1", [user.id]);
    expect(cache.rows[0].n).toBe(2);

    // The next day, with this device's memory gone: a highlighted (saved) word still opens
    // from the vocabulary — no server request, no AI call.
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ej:tr:")).forEach((k) => localStorage.removeItem(k)));
    await page.reload();
    await word(page, "bank").click();
    await expect(panel.getByTestId("translation-he")).toHaveText("גדה");
    await expect(panel.getByTestId("no-ai-note")).toHaveText("From your vocabulary — no AI.");
    await expect(panel.getByTestId("word-family")).toContainText("banks");
    expect(requests).toBe(0);
    expect(await aiCalls()).toBe(before + 2);

    // Saved once → every occurrence of the word is highlighted.
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    const vocab = await db().query("select word, lemma, translation_he, source_sentence, examples, word_family from public.vocabulary where user_id = $1", [user.id]);
    expect(vocab.rows).toHaveLength(1);
    expect(vocab.rows[0]).toMatchObject({ lemma: "bank", translation_he: "גדה" });
    // The book sentence is the source, not repeated as an example.
    expect(vocab.rows[0].examples.map((e: { source: string }) => e.source)).toEqual(["ai"]);
    expect(vocab.rows[0].word_family).toContainEqual(expect.objectContaining({ form: "banks", kind: "inflection", example_en: "There are two banks here." }));
    expect(vocab.rows[0].source_sentence).toContain("walked down to the bank");
    const cards = await db().query("select direction from public.vocabulary_cards where user_id = $1 order by direction", [user.id]);
    expect(cards.rows.map((r) => r.direction)).toEqual(["en_he", "he_en"]);

    // Removing it from the vocabulary.
    await panel.getByTestId("remove-from-vocabulary").click();
    await expect(panel.getByTestId("add-to-vocabulary")).toBeVisible();
    await expect.poll(async () => (await db().query("select 1 from public.vocabulary where user_id = $1", [user.id])).rowCount).toBe(0);
    await expect(page.getByTestId("reader-text").locator("span.w.saved")).toHaveCount(0);
  });

  test("a long selection is translated whole, in Hebrew letters only, with its hard words", async ({ authed: page, user }) => {
    const text = [
      "Title: Buddenbrooks", "", "Author: Thomas Mann", "", "CHAPTER I", "",
      "Everyone laughed at the story. But old Johann Buddenbrook could hold in no longer, and he laughed loudest of all.", "",
    ].join("\n");
    await uploadFile(page, "buddenbrooks.txt", "text/plain", Buffer.from(text));
    await openBook(page, "Buddenbrooks");
    await page.getByRole("button", { name: "Phrase mode" }).click();
    const para = page.getByTestId("reader-text").locator("p", { hasText: "hold in no longer" }).first();
    const before = await aiCalls();
    await para.locator("span.w", { hasText: /^But$/ }).click();
    await para.locator("span.w", { hasText: /^longer$/ }).click();
    const panel = page.getByTestId("translation-panel");
    // The first answer translated only "hold in" and had Russian letters; it is retried once.
    await expect(panel.getByTestId("translation-he")).toHaveText("אבל יוהאן בודנברוק הזקן לא יכול היה להתאפק עוד");
    expect(await aiCalls()).toBe(before + 2);
    await expect(panel).not.toContainText(/\p{Script=Cyrillic}/u);
    await expect(panel.getByTestId("word-family")).toHaveCount(0);
    await expect(panel).toContainText("hold in = להתאפק");

    // Only the hard words are listed ("could" is basic), and each can be added to the vocabulary.
    const hard = panel.getByTestId("key-word");
    await expect(hard).toHaveCount(2);
    await expect(hard.nth(0)).toContainText("hold in");
    await expect(hard.nth(1)).toContainText("no longer");
    await expect(hard.nth(1)).toContainText("כבר לא");
    await panel.getByRole("button", { name: "Add “no longer” to vocabulary" }).click();
    await expect(panel.getByRole("button", { name: "Remove “no longer” from vocabulary" })).toBeVisible();
    const saved = async () =>
      (await db().query("select lemma, translation_he, source_sentence from public.vocabulary where user_id = $1 order by lemma", [user.id])).rows;
    expect(await saved()).toEqual([expect.objectContaining({ lemma: "no longer", translation_he: "כבר לא", source_sentence: expect.stringContaining("hold in no longer") })]);
    await panel.getByRole("button", { name: "Add “hold in” to vocabulary" }).click();
    await expect(panel.getByRole("button", { name: "Remove “hold in” from vocabulary" })).toBeVisible();
    expect((await saved()).map((r) => r.lemma)).toEqual(["hold in", "no longer"]);
    // A tap on the check removes the word again.
    await panel.getByRole("button", { name: "Remove “no longer” from vocabulary" }).click();
    await expect(panel.getByRole("button", { name: "Add “no longer” to vocabulary" })).toBeVisible();
    expect((await saved()).map((r) => r.lemma)).toEqual(["hold in"]);
  });

  test("multi-word selection is translated as a phrase", async ({ authed: page, user }) => {
    await uploadFile(page, "phrases.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    await page.getByRole("button", { name: "Phrase mode" }).click();
    const para = page.getByTestId("reader-text").locator("p", { hasText: "looked forward to" }).first();
    await para.locator("span.w", { hasText: /^looked$/ }).click();
    await para.locator("span.w", { hasText: /^to$/ }).first().click(); // "looked forward to"
    const panel = page.getByTestId("translation-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("translation-he")).toHaveText("ציפה ל");
    // Phrases go to the stronger free model.
    const model = async () => (await db().query("select model from public.ai_usage where user_id = $1 and feature = 'translate' order by created_at desc limit 1", [user.id])).rows[0]?.model;
    expect(await model()).toBe("gemini-flash-latest");

    // The translated phrase stays highlighted like a saved word, also after a reload…
    const phrase = para.locator("span.w.passage");
    await expect(phrase).toHaveText(["looked", "forward", "to"]);
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    await page.reload();
    const para2 = page.getByTestId("reader-text").locator("p", { hasText: "looked forward to" }).first();
    await expect(para2.locator("span.w.passage.saved")).toHaveCount(3);
    // …and tapping any of its words reopens the whole phrase from memory: no request, no AI call.
    let requests = 0;
    page.on("request", (r) => { if (r.url().includes("/api/translate")) requests++; });
    await para2.locator("span.w.passage", { hasText: /^forward$/ }).click();
    await expect(panel.getByTestId("translation-he")).toHaveText("ציפה ל");
    await expect(panel.getByText("looked forward to", { exact: true }).first()).toBeVisible();
    expect(requests).toBe(0);

    // "Translate again" asks the model afresh instead of using the cache.
    const before = await aiCalls();
    await panel.getByTestId("retranslate").click();
    await expect.poll(aiCalls).toBe(before + 1);
    await expect(panel.getByTestId("translation-he")).toHaveText("ציפה ל");

    // The highlight can be removed; then a tap translates the single word again.
    await panel.getByTestId("remove-highlight").click();
    await expect(para2.locator("span.w.passage")).toHaveCount(0);
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    await page.reload();
    await expect(page.getByTestId("reader-text").locator("span.w.passage")).toHaveCount(0);
  });

  test("the book is one long scroll; the mark comes only from the daily reading and long-press does nothing", async ({ authed: page, user, browser }) => {
    await uploadFile(page, "position.txt", "text/plain", Buffer.from(makeTxtBook(3)));
    await openBook(page, "The River House");
    await expect(page.getByRole("contentinfo").getByText("Your mark is set at the end of each daily reading")).toBeVisible();

    // Scrolling loads the next sections into the same page — no Next button.
    const second = await scrollToSection(page, 1);
    await expect(page.getByRole("contentinfo").getByRole("button", { name: "Next" })).toHaveCount(0);
    // Scrolling alone does not advance progress or save a position.
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("reader-progress")).toHaveText("0%");
    expect((await db().query("select 1 from public.reading_positions where user_id = $1", [user.id])).rowCount).toBe(0);

    // A long press no longer marks anything.
    const target = second.locator("span.w").nth(40);
    await longPress(page, target);
    await page.waitForTimeout(1000);
    await expect(page.getByTestId("reader-text").locator("span.w.marked")).toHaveCount(0);
    expect((await db().query("select 1 from public.reading_positions where user_id = $1", [user.id])).rowCount).toBe(0);
    await expect(page.getByRole("button", { name: "Mark the book as finished" })).toHaveCount(0);

    // The mark the daily reading saved (end of its last paragraph) is shown in the book.
    const text = (await target.textContent())!;
    const char = Number(await target.getAttribute("data-s"));
    const block = Number(await target.getAttribute("data-b"));
    await setMark(user.id, { section: 1, block, char }, 0.4);
    await page.reload();
    const marked = page.getByTestId("reader-text").locator("span.w.marked");
    await expect(marked).toHaveText(text);
    await expect(marked).toBeInViewport();
    await expect(page.getByTestId("reader-progress")).not.toHaveText("0%");

    // "Go to my mark" brings the yellow word back from far away in the book, and it stays there.
    await scrollToSection(page, 2);
    await page.getByTestId("reader-text").locator('[data-section="2"]').scrollIntoViewIfNeeded();
    await expect(marked).not.toBeInViewport();
    await page.getByRole("button", { name: "Go to my mark" }).click();
    await expect(marked).toBeInViewport();
    await page.waitForTimeout(2000);
    await expect(marked).toBeInViewport();

    const other = await browser.newContext();
    const page2 = await other.newPage();
    await login(page2, user.email);
    await openBook(page2, "The River House");
    await expect(page2.getByTestId("reader-text").locator("span.w.marked")).toBeInViewport();
    await other.close();
  });

  test("a tapped word that is part of an expression takes the whole expression; saved words are coloured everywhere", async ({ authed: page, user }) => {
    await uploadFile(page, "expr.txt", "text/plain", Buffer.from(makeTxtBook(1)));
    await openBook(page, "The River House");
    const panel = page.getByTestId("translation-panel");
    await word(page, "walked").click();
    await expect(panel).toHaveAttribute("aria-label", "walked down");
    await expect(panel.getByTestId("translation-he")).toHaveText("ירדה ברגל");
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    const { rows } = await db().query("select word, lemma from public.vocabulary where user_id = $1", [user.id]);
    expect(rows).toEqual([{ word: "walked down", lemma: "walk down" }]);
    await expect(word(page, "walked")).toHaveClass(/\bsaved\b/);
    await expect(word(page, "down")).toHaveClass(/\bsaved\b/);

    // A saved word is coloured wherever it appears again, not only where it was tapped.
    await word(page, "river").click();
    await expect(panel.getByRole("button", { name: "Saved" })).toBeVisible();
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    const rivers = page.getByTestId("reader-text").locator("span.w", { hasText: /^river$/ });
    expect(await rivers.count()).toBeGreaterThan(1);
    for (let i = 0; i < await rivers.count(); i++) await expect(rivers.nth(i)).toHaveClass(/\bsaved\b/);
  });

  test("returning to a book offers an AI recap of only the text before the mark", async ({ authed: page, user }) => {
    await uploadFile(page, "recap.txt", "text/plain", Buffer.from(makeTxtBook(3)));
    await openBook(page, "The River House");
    // No mark yet → no offer, and the recap button is disabled.
    await expect(page.getByTestId("recap-offer")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Recap: where was I?" })).toBeDisabled();

    const second = await scrollToSection(page, 1);
    const target = second.locator("span.w").nth(25);
    const markedWord = (await target.textContent())!;
    await setMark(user.id, { section: 1, block: Number(await target.getAttribute("data-b")), char: Number(await target.getAttribute("data-s")) }, 0.4);

    await page.reload();
    const before = await aiCalls();
    await page.getByTestId("recap-offer").click();
    const recap = page.getByTestId("recap");
    await expect(recap.getByText("אנה עומדת ליד הנהר.")).toBeVisible();
    await expect(recap.getByText("Anna")).toBeVisible();
    // The passage sent to the AI ends exactly at the marked word.
    await expect(recap.getByText(new RegExp(`${markedWord}\\W*$`))).toBeVisible();
    expect(await aiCalls()).toBe(before + 1);

    // Reopening for the same mark uses the saved recap (no new AI call).
    await recap.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Recap: where was I?" }).click();
    await expect(page.getByTestId("recap").getByText("אנה עומדת ליד הנהר.")).toBeVisible();
    expect(await aiCalls()).toBe(before + 1);
  });

  test("PDF upload: text extraction, page navigation and original layout mode", async ({ authed: page, user }) => {
    const paragraphs = Array.from({ length: 6 }, () => RIVER_PARAGRAPHS).flat();
    const pdf = makePdf({ pages: paragraphsToPages(paragraphs, 30), title: "A PDF Story" });
    await uploadFile(page, "story.pdf", "application/pdf", pdf);
    await expect(page.getByRole("link", { name: "Read: A PDF Story" })).toBeVisible();
    const { rows } = await db().query("select page_count, text_status, author from public.books where user_id = $1", [user.id]);
    expect(rows[0]).toMatchObject({ text_status: "ok", author: "PDF Author" });
    expect(rows[0].page_count).toBeGreaterThan(1);

    await openBook(page, "A PDF Story");
    await expect(word(page, "river")).toBeVisible();
    await word(page, "river").click();
    await expect(page.getByTestId("translation-he")).toHaveText("נהר");
    await page.getByTestId("translation-panel").getByRole("button", { name: "Close", exact: true }).click();

    await page.getByRole("button", { name: "Original layout" }).click();
    await expect(page.getByTestId("pdf-layout-page").first().locator("canvas")).toBeVisible();
    await expect(page.getByTestId("pdf-layout-page").first().locator(".textLayer span").first()).toBeAttached();
    // A long press on the page image does not mark anything.
    await longPress(page, page.getByTestId("pdf-layout-page").first());
    await page.waitForTimeout(1000);
    await expect(page.getByTestId("page-mark")).toHaveCount(0);
    expect((await db().query("select 1 from public.reading_positions where user_id = $1", [user.id])).rowCount).toBe(0);
  });

  test("scanned PDFs are detected and the user is warned (no silent failure)", async ({ authed: page, user }) => {
    const pdf = makePdf({ pages: [Array(20).fill("x"), Array(20).fill("x")], scanned: true, title: "Scanned Book" });
    await uploadFile(page, "scan.pdf", "application/pdf", pdf, "any");
    await expect(page.getByText(/Scanned PDF: no selectable text/).first()).toBeVisible();
    const { rows } = await db().query("select text_status from public.books where user_id = $1", [user.id]);
    expect(rows[0].text_status).toBe("scanned");
    await expect(page.getByText("Scanned", { exact: true })).toBeVisible();

    await openBook(page, "Scanned Book");
    await expect(page.getByTestId("pdf-layout-page").first().locator("canvas")).toBeVisible();
  });

  test("unsupported files are rejected with a message", async ({ authed: page }) => {
    await uploadFile(page, "image.png", "image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), "any");
    await expect(page.getByText("Unsupported file type. Use PDF, EPUB or TXT.")).toBeVisible();
  });

  test("library search, metadata edit and delete", async ({ authed: page, user }) => {
    // The search box appears once the library has more than three books.
    for (const name of ["alpha", "beta", "gamma", "delta"]) {
      await uploadFile(page, `${name}.txt`, "text/plain", Buffer.from(`The ${name} story by the river.\n\nThe old house stands by the river and the garden is green.`));
    }
    await expect(page.getByRole("link", { name: /Read: / })).toHaveCount(4);
    await page.getByRole("button", { name: "Edit" }).first().click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Renamed Book");
    await page.getByRole("textbox", { name: "Author", exact: true }).fill("Someone");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("link", { name: "Read: Renamed Book" })).toBeVisible();

    await page.getByLabel("Search title or author").fill("nothing-matches");
    await expect(page.getByText("No books match your search.")).toBeVisible();
    await page.getByLabel("Search title or author").fill("someone");
    await expect(page.getByRole("link", { name: /Read: / })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Read: Renamed Book" })).toBeVisible();

    await page.getByRole("button", { name: "Edit" }).first().click();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("menuitem", { name: "Delete book" }).click();
    await expect(page.getByRole("link", { name: "Read: Renamed Book" })).toHaveCount(0);
    await expect.poll(async () => (await db().query("select count(*)::int as n from public.books where user_id = $1", [user.id])).rows[0].n).toBe(3);
  });

  test("a book over 50 MB is stored in parts and opens as one file; deleting removes every part", async ({ authed: page, user }) => {
    test.setTimeout(120_000);
    // A short book padded with blank lines to 55 MB.
    const text = makeTxtBook(1);
    const big = Buffer.concat([Buffer.from(text), Buffer.alloc(55 * 1024 * 1024 - text.length, 0x0a)]);
    const file = path.join(test.info().outputDir, "big.txt");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, big);
    await page.goto("/library");
    await page.getByTestId("upload-input").setInputFiles(file);
    await expect(page.getByText(/added to your library\./).first()).toBeVisible({ timeout: 60_000 });
    const objects = async () => (await db().query("select name from storage.objects where bucket_id = 'books' and name like $1 and name like '%book.txt%' order by name", [`${user.id}/%`])).rows.map((r) => r.name.split("/").pop());
    expect(await objects()).toEqual(["book.txt.part0", "book.txt.part1"]);

    await openBook(page, "The River House");
    await expect(word(page, "river")).toBeVisible();

    await page.goto("/library");
    await page.getByRole("button", { name: "Edit" }).first().click();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("menuitem", { name: "Delete book" }).click();
    await expect(page.getByRole("link", { name: "Read: The River House" })).toHaveCount(0);
    await expect.poll(objects).toEqual([]);
  });
});
