import "server-only";

/**
 * Public-domain books from Project Gutenberg. Search goes through Gutendex (a free JSON API
 * over the Gutenberg catalogue); EPUB files are downloaded from gutenberg.org. Both are free
 * and need no key. Requests are made server-side only, to fixed hosts, by numeric book id.
 */

const GUTENDEX = (process.env.GUTENDEX_BASE_URL ?? "https://gutendex.com").replace(/\/$/, "");
const GUTENBERG = (process.env.GUTENBERG_BASE_URL ?? "https://www.gutenberg.org").replace(/\/$/, "");
const TIMEOUT_MS = 15_000;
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

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, headers: { "User-Agent": "EnglishJourney/1.0 (personal reading app)", ...init?.headers } });
  } finally {
    clearTimeout(timer);
  }
}

/** English books with an EPUB edition, most downloaded first (Gutendex's default order). */
export async function searchCatalog(query: string, page = 1, topic?: string): Promise<CatalogPage> {
  const params = new URLSearchParams({ languages: "en", mime_type: "application/epub+zip", page: String(page) });
  if (query.trim()) params.set("search", query.trim().slice(0, 100));
  if (topic?.trim()) params.set("topic", topic.trim().slice(0, 60));
  const res = await fetchWithTimeout(`${GUTENDEX}/books?${params}`, { next: { revalidate: 3600 } } as RequestInit);
  if (!res.ok) throw new Error(`catalog_unavailable:${res.status}`);
  const data = (await res.json()) as { count?: number; next?: string | null; results?: GutendexBook[] };
  return {
    books: (data.results ?? []).map(toCatalogBook).filter((b): b is CatalogBook => b !== null),
    total: data.count ?? 0,
    hasMore: !!data.next,
  };
}

/** Downloads a book's EPUB: the illustrated EPUB3 when small enough, else the lighter editions. */
export async function downloadEpub(id: number): Promise<ArrayBuffer> {
  if (!Number.isInteger(id) || id <= 0 || id > 10_000_000) throw new Error("invalid_id");
  let tooLarge = false;
  for (const variant of ["epub3.images", "epub.images", "epub.noimages"]) {
    const res = await fetchWithTimeout(`${GUTENBERG}/ebooks/${id}.${variant}`, { redirect: "follow" });
    if (!res.ok) {
      await res.body?.cancel();
      continue;
    }
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_CATALOG_BYTES) {
      tooLarge = true;
      await res.body?.cancel();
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
