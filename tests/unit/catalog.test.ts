import { afterEach, describe, expect, it, vi } from "vitest";
import { displayAuthor, downloadEpub, MAX_CATALOG_BYTES, parseOpds, searchCatalog, searchShelf, toCatalogBook } from "@/lib/catalog/gutenberg";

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
      "https://www.gutenberg.org/cache/epub/1342/pg1342-images-3.epub",
    ]);
  });

  it("parses Gutenberg's OPDS search feed", () => {
    const xml = `<feed><entry><title>Sort Alphabetically</title><id>x</id></entry>
      <entry><title>Pride and Prejudice</title><content type="text">Austen, Jane</content>
      <id>https://www.gutenberg.org/ebooks/1342.opds</id><link href="/ebooks/1342.opds"/></entry>
      <entry><title>Alice&#8217;s Adventures &amp; More</title><content type="text">Lewis Carroll</content><id>https://www.gutenberg.org/ebooks/11.opds</id></entry></feed>`;
    expect(parseOpds(xml)).toEqual([
      expect.objectContaining({ id: 1342, title: "Pride and Prejudice", authors: ["Jane Austen"], cover: "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg" }),
      expect.objectContaining({ id: 11, title: "Alice’s Adventures & More", authors: ["Lewis Carroll"] }),
    ]);
  });

  it("falls back from Gutendex to OPDS to the built-in shelf", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      seen.push(new URL(url).hostname);
      if (url.includes("gutendex")) throw new Error("timeout");
      return new Response("busy", { status: 503 });
    }));
    const result = await searchCatalog("sherlock", 1);
    expect(seen).toEqual(["gutendex.com", "www.gutenberg.org"]);
    expect(result.source).toBe("shelf");
    expect(result.books.map((b) => b.id)).toEqual([1661]);
    expect(searchShelf("", "detective").books.length).toBeGreaterThanOrEqual(3);
  });

  it("uses OPDS results when Gutendex fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("gutendex")) return new Response("down", { status: 502 });
      return new Response(`<feed><entry><title>Emma</title><content>Austen, Jane</content><id>https://www.gutenberg.org/ebooks/158.opds</id></entry></feed>`);
    }));
    const result = await searchCatalog("emma", 1);
    expect(result.source).toBe("opds");
    expect(result.books[0]).toMatchObject({ id: 158, title: "Emma" });
  });
});
