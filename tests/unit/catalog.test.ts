import { afterEach, describe, expect, it, vi } from "vitest";
import { displayAuthor, downloadEpub, MAX_CATALOG_BYTES, toCatalogBook } from "@/lib/catalog/gutenberg";

describe("Gutenberg catalogue", () => {
  it("shows authors as 'First Last'", () => {
    expect(displayAuthor("Austen, Jane")).toBe("Jane Austen");
    expect(displayAuthor("Homer")).toBe("Homer");
  });

  it("keeps only public-domain books with an EPUB and an https cover", () => {
    const base = { id: 1, title: "A  Book", authors: [{ name: "Doe, Jane" }], download_count: 3 };
    expect(toCatalogBook({ ...base, formats: { "text/plain": "x" } })).toBeNull();
    expect(toCatalogBook({ ...base, copyright: true, formats: { "application/epub+zip": "x" } })).toBeNull();
    expect(toCatalogBook({ ...base, formats: { "application/epub+zip": "x", "image/jpeg": "https://www.gutenberg.org/c.jpg" } }))
      .toMatchObject({ id: 1, title: "A Book", authors: ["Jane Doe"], cover: "https://www.gutenberg.org/c.jpg" });
    expect(toCatalogBook({ ...base, formats: { "application/epub+zip": "x", "image/jpeg": "javascript:alert(1)" } })?.cover).toBeNull();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("downloads only by numeric id and falls back to a smaller edition", async () => {
    await expect(downloadEpub(-1)).rejects.toThrow("invalid_id");
    const zip = new Uint8Array([0x50, 0x4b, 3, 4]);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      if (url.endsWith("epub3.images")) return new Response("big", { headers: { "content-length": String(MAX_CATALOG_BYTES + 1) } });
      if (url.endsWith("epub.images")) return new Response("nope", { status: 404 });
      return new Response(zip);
    }));
    const buffer = await downloadEpub(1342);
    expect(new Uint8Array(buffer)).toEqual(zip);
    expect(urls).toEqual([
      "https://www.gutenberg.org/ebooks/1342.epub3.images",
      "https://www.gutenberg.org/ebooks/1342.epub.images",
      "https://www.gutenberg.org/ebooks/1342.epub.noimages",
    ]);
  });
});
