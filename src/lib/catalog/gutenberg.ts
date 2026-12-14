import "server-only";

/**
 * Public-domain books from Project Gutenberg. Search goes through Gutendex (a free JSON API
 * over the Gutenberg catalogue); EPUB files are downloaded from gutenberg.org. Both are free
 * and need no key. Requests are made server-side only, to fixed hosts, by numeric book id.
 */

const GUTENDEX = (process.env.GUTENDEX_BASE_URL ?? "https://gutendex.com").replace(/\/$/, "");
const GUTENBERG = (process.env.GUTENBERG_BASE_URL ?? "https://www.gutenberg.org").replace(/\/$/, "");
const SEARCH_TIMEOUT_MS = 6_000;
const DOWNLOAD_TIMEOUT_MS = 20_000;
/** Serverless responses are limited to ~4.5 MB, so larger illustrated editions fall back to text-only ones. */
export const MAX_CATALOG_BYTES = 4 * 1024 * 1024;

export interface CatalogBook {
  id: number;
  title: string;
  authors: string[];
  cover: string | null;
  downloads: number;
  subjects: string[];
}

export interface CatalogPage {
  books: CatalogBook[];
  total: number;
  hasMore: boolean;
}

interface GutendexBook {
  id: number;
  title: string;
  authors?: { name: string }[];
  subjects?: string[];
  formats?: Record<string, string>;
  download_count?: number;
  copyright?: boolean | null;
}

/** "Austen, Jane" -> "Jane Austen". */
export function displayAuthor(name: string): string {
  const parts = name.split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length === 2 ? `${parts[1]} ${parts[0]}` : name.trim();
}

export function toCatalogBook(b: GutendexBook): CatalogBook | null {
  const formats = b.formats ?? {};
  if (!Object.keys(formats).some((k) => k.startsWith("application/epub+zip"))) return null;
  if (b.copyright === true) return null;
  const cover = Object.entries(formats).find(([k]) => k.startsWith("image/jpeg"))?.[1] ?? null;
  return {
    id: b.id,
    title: b.title.replace(/\s+/g, " ").trim().slice(0, 300),
    authors: (b.authors ?? []).map((a) => displayAuthor(a.name)).slice(0, 3),
    cover: cover && /^https:\/\//.test(cover) ? cover : null,
    downloads: b.download_count ?? 0,
    subjects: (b.subjects ?? []).slice(0, 4),
  };
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = SEARCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
      headers: { "User-Agent": "EnglishJourney/1.0 (personal reading app)", ...init?.headers },
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Gutenberg's own cover image for a book id. */
export const coverFor = (id: number) => `${GUTENBERG}/cache/epub/${id}/pg${id}.cover.medium.jpg`;

async function searchGutendex(query: string, page: number, topic?: string): Promise<CatalogPage> {
  const params = new URLSearchParams({ languages: "en", mime_type: "application/epub+zip", page: String(page) });
  if (query.trim()) params.set("search", query.trim().slice(0, 100));
  if (topic?.trim()) params.set("topic", topic.trim().slice(0, 60));
  const res = await fetchWithTimeout(`${GUTENDEX}/books?${params}`);
  if (!res.ok) throw new Error(`gutendex:${res.status}`);
  const data = (await res.json()) as { count?: number; next?: string | null; results?: GutendexBook[] };
  return {
    books: (data.results ?? []).map(toCatalogBook).filter((b): b is CatalogBook => b !== null),
    total: data.count ?? 0,
    hasMore: !!data.next,
  };
}

const decodeXml = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();

/** Parses Gutenberg's OPDS (Atom) search feed: one entry per book, linked as /ebooks/<id>.opds. */
export function parseOpds(xml: string): CatalogBook[] {
  const books: CatalogBook[] = [];
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = Number(/\/ebooks\/(\d+)(?:\.opds)?["'/]/.exec(entry)?.[1] ?? /<id>[^<]*?\/ebooks\/(\d+)/.exec(entry)?.[1]);
    const title = decodeXml(/<title[^>]*>([\s\S]*?)<\/title>/.exec(entry)?.[1] ?? "");
    if (!Number.isInteger(id) || id <= 0 || !title) continue;
    const author = decodeXml(/<content[^>]*>([\s\S]*?)<\/content>/.exec(entry)?.[1] ?? /<name>([\s\S]*?)<\/name>/.exec(entry)?.[1] ?? "");
    books.push({ id, title: title.slice(0, 300), authors: author ? [displayAuthor(author)] : [], cover: coverFor(id), downloads: 0, subjects: [] });
  }
  return books;
}

async function searchOpds(query: string, page: number, topic?: string): Promise<CatalogPage> {
  const terms = [query.trim().slice(0, 100), topic?.trim() ?? ""].filter(Boolean).join(" ");
  const params = new URLSearchParams({ sort_order: "downloads", start_index: String((page - 1) * 25 + 1) });
  if (terms) params.set("query", terms);
  const res = await fetchWithTimeout(`${GUTENBERG}/ebooks/search.opds/?${params}`, { headers: { Accept: "application/atom+xml" } }, 8_000);
  if (!res.ok) throw new Error(`opds:${res.status}`);
  const xml = await res.text();
  const books = parseOpds(xml);
  return { books, total: books.length, hasMore: /rel="next"/.test(xml) && books.length > 0 };
}

/** Always-available shelf of popular classics (Gutenberg ids), used when the online catalogues fail. */
const SHELF: { id: number; title: string; author: string; topics: string[] }[] = [
  { id: 1342, title: "Pride and Prejudice", author: "Jane Austen", topics: ["love"] },
  { id: 11, title: "Alice's Adventures in Wonderland", author: "Lewis Carroll", topics: ["children"] },
  { id: 1661, title: "The Adventures of Sherlock Holmes", author: "Arthur Conan Doyle", topics: ["detective", "short stories"] },
  { id: 84, title: "Frankenstein; Or, The Modern Prometheus", author: "Mary Wollstonecraft Shelley", topics: ["science fiction"] },
  { id: 64317, title: "The Great Gatsby", author: "F. Scott Fitzgerald", topics: ["love"] },
  { id: 174, title: "The Picture of Dorian Gray", author: "Oscar Wilde", topics: [] },
  { id: 345, title: "Dracula", author: "Bram Stoker", topics: ["adventure"] },
  { id: 2701, title: "Moby Dick; Or, The Whale", author: "Herman Melville", topics: ["adventure"] },
  { id: 98, title: "A Tale of Two Cities", author: "Charles Dickens", topics: [] },
  { id: 46, title: "A Christmas Carol", author: "Charles Dickens", topics: ["short stories"] },
  { id: 1400, title: "Great Expectations", author: "Charles Dickens", topics: [] },
  { id: 43, title: "The Strange Case of Dr. Jekyll and Mr. Hyde", author: "Robert Louis Stevenson", topics: ["science fiction"] },
  { id: 120, title: "Treasure Island", author: "Robert Louis Stevenson", topics: ["adventure", "children"] },
  { id: 74, title: "The Adventures of Tom Sawyer", author: "Mark Twain", topics: ["adventure", "humor", "children"] },
  { id: 76, title: "Adventures of Huckleberry Finn", author: "Mark Twain", topics: ["adventure", "humor"] },
  { id: 1260, title: "Jane Eyre", author: "Charlotte Brontë", topics: ["love"] },
  { id: 768, title: "Wuthering Heights", author: "Emily Brontë", topics: ["love"] },
  { id: 158, title: "Emma", author: "Jane Austen", topics: ["love", "humor"] },
  { id: 35, title: "The Time Machine", author: "H. G. Wells", topics: ["science fiction"] },
  { id: 36, title: "The War of the Worlds", author: "H. G. Wells", topics: ["science fiction"] },
  { id: 2852, title: "The Hound of the Baskervilles", author: "Arthur Conan Doyle", topics: ["detective"] },
  { id: 244, title: "A Study in Scarlet", author: "Arthur Conan Doyle", topics: ["detective"] },
  { id: 16, title: "Peter Pan", author: "J. M. Barrie", topics: ["children", "adventure"] },
  { id: 55, title: "The Wonderful Wizard of Oz", author: "L. Frank Baum", topics: ["children"] },
  { id: 113, title: "The Secret Garden", author: "Frances Hodgson Burnett", topics: ["children"] },
  { id: 45, title: "Anne of Green Gables", author: "L. M. Montgomery", topics: ["children", "humor"] },
  { id: 514, title: "Little Women", author: "Louisa May Alcott", topics: ["children", "love"] },
  { id: 215, title: "The Call of the Wild", author: "Jack London", topics: ["adventure"] },
  { id: 236, title: "The Jungle Book", author: "Rudyard Kipling", topics: ["children", "short stories"] },
  { id: 2591, title: "Grimms' Fairy Tales", author: "Jacob Grimm and Wilhelm Grimm", topics: ["children", "short stories"] },
  { id: 2814, title: "Dubliners", author: "James Joyce", topics: ["short stories"] },
  { id: 1952, title: "The Yellow Wallpaper", author: "Charlotte Perkins Gilman", topics: ["short stories"] },
];

export function searchShelf(query: string, topic?: string): CatalogPage {
  const q = query.trim().toLowerCase();
  const books = SHELF.filter((b) =>
    (!q || `${b.title} ${b.author}`.toLowerCase().includes(q)) && (!topic || b.topics.includes(topic.toLowerCase())))
    .map((b) => ({ id: b.id, title: b.title, authors: [b.author], cover: coverFor(b.id), downloads: 0, subjects: b.topics }));
  return { books, total: books.length, hasMore: false };
}

/**
 * English books with an EPUB edition, most popular first. Tries Gutendex, then Gutenberg's own
 * OPDS search, then a built-in shelf of classics, so the store never comes up empty.
 */
export async function searchCatalog(query: string, page = 1, topic?: string): Promise<CatalogPage & { source: string }> {
  try {
    const result = await searchGutendex(query, page, topic);
    if (result.books.length || page > 1) return { ...result, source: "gutendex" };
  } catch (error) {
    console.warn("Gutendex search failed", error);
  }
  try {
    const result = await searchOpds(query, page, topic);
    if (result.books.length || page > 1) return { ...result, source: "opds" };
  } catch (error) {
    console.warn("Gutenberg OPDS search failed", error);
  }
  return { ...(page > 1 ? { books: [], total: 0, hasMore: false } : searchShelf(query, topic)), source: "shelf" };
}

/** Downloads a book's EPUB: the illustrated EPUB3 when small enough, else the lighter editions. */
export async function downloadEpub(id: number): Promise<ArrayBuffer> {
  if (!Number.isInteger(id) || id <= 0 || id > 10_000_000) throw new Error("invalid_id");
  let tooLarge = false;
  // The /ebooks/ links redirect to the generated files in /cache/epub/; both are tried.
  for (const variant of [
    "ebooks/{id}.epub3.images", "cache/epub/{id}/pg{id}-images-3.epub",
    "ebooks/{id}.epub.images", "cache/epub/{id}/pg{id}-images.epub",
    "ebooks/{id}.epub.noimages", "cache/epub/{id}/pg{id}.epub",
  ]) {
    const res = await fetchWithTimeout(`${GUTENBERG}/${variant.replaceAll("{id}", String(id))}`, { redirect: "follow" }, DOWNLOAD_TIMEOUT_MS).catch(() => null);
    if (!res) continue;
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_CATALOG_BYTES) {
      tooLarge = true;
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_CATALOG_BYTES) {
      tooLarge = true;
      continue;
    }
    // A ZIP archive starts with "PK".
    const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
    if (head[0] === 0x50 && head[1] === 0x4b) return buffer;
  }
  throw new Error(tooLarge ? "too_large" : "not_found");
}
