"use client";

import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { BookAnalysis, BookDocument, BookFormat } from "./types";

/** The largest book accepted. Files over the storage's 50 MB limit per file are kept in parts. */
export const MAX_BOOK_BYTES = 250 * 1024 * 1024;
/** Storage takes at most 50 MB per file (free plan): a larger book is stored as parts of this size. */
export const SINGLE_FILE_BYTES = 50 * 1024 * 1024;
export const PART_BYTES = 45 * 1024 * 1024;

/** How many stored parts a book file of this size has (1: a single file at storage_path). */
export function partCount(size: number | null | undefined): number {
  return size && size > SINGLE_FILE_BYTES ? Math.ceil(size / PART_BYTES) : 1;
}

/** Storage paths of a book's file: the file itself, or its parts ("book.pdf.part0", …). */
export function filePaths(storagePath: string, size: number | null | undefined): string[] {
  const n = partCount(size);
  return n === 1 ? [storagePath] : Array.from({ length: n }, (_, i) => `${storagePath}.part${i}`);
}

const MIME: Record<BookFormat, string> = {
  pdf: "application/pdf",
  epub: "application/epub+zip",
  txt: "text/plain",
};

/** Detects the format from magic bytes, falling back to the extension. */
export async function detectFormat(file: File): Promise<BookFormat | null> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const ascii = String.fromCharCode(...head);
  if (ascii.startsWith("%PDF")) return "pdf";
  if (head[0] === 0x50 && head[1] === 0x4b) {
    return /\.epub$/i.test(file.name) || ascii.includes("application/epub+zip") ? "epub" : null;
  }
  if (/\.txt$/i.test(file.name) || file.type === "text/plain") {
    // Reject binary data disguised as text.
    const sample = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    const nulls = sample.filter((b) => b === 0).length;
    return nulls === 0 ? "txt" : null;
  }
  return null;
}

export async function analyzeBook(file: File, format: BookFormat): Promise<BookAnalysis> {
  const buffer = await file.arrayBuffer();
  if (format === "pdf") return (await import("./pdf")).analyzePdf(buffer, file.name);
  if (format === "epub") return (await import("./epub")).analyzeEpub(buffer, file.name);
  return (await import("./txt")).analyzeTxt(buffer, file.name);
}

export async function openBookDocument(format: BookFormat, buffer: ArrayBuffer, weights?: number[] | null): Promise<BookDocument> {
  if (format === "pdf") return (await import("./pdf")).openPdf(buffer);
  if (format === "epub") return (await import("./epub")).openEpub(buffer, weights);
  return (await import("./txt")).openTxt(buffer);
}

// ---------------------------------------------------------------------------
// Offline cache for downloaded book files (Cache Storage, keyed by book id).
// ---------------------------------------------------------------------------

const CACHE_NAME = "ej-books-v1";
const cacheKey = (bookId: string) => `/__books/${bookId}`;

export async function getBookFile(bookId: string, storagePath: string, size?: number | null): Promise<ArrayBuffer> {
  if ("caches" in window) {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(cacheKey(bookId));
      if (hit) return await hit.arrayBuffer();
    } catch {
      // Cache Storage may be unavailable (private mode); fall through to download.
    }
  }
  // A large book is stored in parts: they are downloaded and joined back into one file.
  const storage = getSupabaseBrowserClient().storage.from("books");
  const parts = await Promise.all(
    filePaths(storagePath, size).map(async (path) => {
      const { data, error } = await storage.download(path);
      if (error || !data) throw error ?? new Error("Download failed");
      return data;
    }),
  );
  const buffer = await new Blob(parts).arrayBuffer();
  if ("caches" in window) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(cacheKey(bookId), new Response(buffer.slice(0), { headers: { "content-type": "application/octet-stream" } }));
    } catch {
      // Quota exceeded: reading still works without the offline copy.
    }
  }
  return buffer;
}

export async function evictBookFile(bookId: string) {
  if (!("caches" in window)) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.delete(cacheKey(bookId));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Upload: browser → private Supabase Storage directly (no Vercel payload limits).
// ---------------------------------------------------------------------------

export interface UploadResult {
  id: string;
  title: string;
  textStatus: BookAnalysis["textStatus"];
}

export async function uploadBook(
  file: File,
  userId: string,
  onStage?: (stage: "processing" | "uploading" | "saving") => void,
): Promise<UploadResult> {
  if (file.size > MAX_BOOK_BYTES) throw Object.assign(new Error("too_large"), { code: "too_large" });
  const format = await detectFormat(file);
  if (!format) throw Object.assign(new Error("unsupported"), { code: "unsupported" });

  onStage?.("processing");
  const analysis = await analyzeBook(file, format);

  onStage?.("uploading");
  const supabase = getSupabaseBrowserClient();
  const id = crypto.randomUUID();
  const storagePath = `${userId}/${id}/book.${format}`;
  const paths = filePaths(storagePath, file.size);
  for (let i = 0; i < paths.length; i++) {
    const body = paths.length === 1 ? file : file.slice(i * PART_BYTES, (i + 1) * PART_BYTES, "application/octet-stream");
    const { error: uploadError } = await supabase.storage
      .from("books")
      .upload(paths[i], body, { contentType: paths.length === 1 ? MIME[format] : "application/octet-stream", upsert: false, cacheControl: "31536000" });
    if (uploadError) {
      if (i > 0) await supabase.storage.from("books").remove(paths.slice(0, i));
      throw uploadError;
    }
  }

  let coverPath: string | null = null;
  if (analysis.cover) {
    const path = `${userId}/${id}/cover.jpg`;
    const { error } = await supabase.storage.from("books").upload(path, analysis.cover, { contentType: "image/jpeg", upsert: true });
    if (!error) coverPath = path;
  }

  onStage?.("saving");
  const { error: insertError } = await supabase.from("books").insert({
    id,
    user_id: userId,
    title: analysis.title,
    author: analysis.author,
    description: analysis.description,
    format,
    storage_path: storagePath,
    cover_path: coverPath,
    file_size: file.size,
    page_count: analysis.pageCount,
    section_count: analysis.sectionCount,
    total_chars: analysis.totalChars,
    text_status: analysis.textStatus,
    toc: analysis.toc as unknown as never,
    section_weights: analysis.weights as unknown as never,
  });
  if (insertError) {
    // Do not leave orphaned files behind.
    await supabase.storage.from("books").remove([...paths, ...(coverPath ? [coverPath] : [])]);
    throw insertError;
  }
  return { id, title: analysis.title, textStatus: analysis.textStatus };
}

export async function deleteBook(book: { id: string; storage_path: string; cover_path: string | null; file_size?: number | null }) {
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.from("books").delete().eq("id", book.id);
  if (error) throw error;
  await supabase.storage.from("books").remove([...filePaths(book.storage_path, book.file_size), ...(book.cover_path ? [book.cover_path] : [])]);
  await evictBookFile(book.id);
}
