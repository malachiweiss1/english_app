import type { Book as EpubBook } from "epubjs";
import type { NavItem } from "epubjs/types/navigation";
import { CHARS_PER_PAGE, normalizeWeights, titleFromFilename, type Block, type BookAnalysis, type BookDocument, type Section, type TocEntry } from "./types";

interface SpineItem {
  index: number;
  href: string;
  linear: boolean;
  load: (request: (path: string) => Promise<object>) => Promise<Element | Document>;
  unload: () => void;
}

const BLOCK_TAGS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "LI", "PRE", "SECTION", "ARTICLE",
  "ASIDE", "HEADER", "FOOTER", "TD", "TH", "DD", "DT", "FIGCAPTION", "BODY", "UL", "OL", "TABLE", "TR",
]);
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NAV", "HEAD", "TITLE", "svg", "SVG", "MATH", "math"]);

function hasBlockChild(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    if (BLOCK_TAGS.has(child.tagName.toUpperCase()) || hasBlockChild(child)) return true;
  }
  return false;
}

/** Converts an (X)HTML chapter into plain text blocks for the interactive reader. */
export function htmlToBlocks(root: Element | Document): Block[] {
  const blocks: Block[] = [];
  const start = root instanceof Document || "body" in root ? (root as Document).body ?? (root as Document).documentElement : root;
  const body = start.querySelector?.("body") ?? start;

  const emit = (el: Element, text: string, inQuote: boolean) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const tag = el.tagName.toUpperCase();
    if (/^H[1-6]$/.test(tag)) blocks.push({ type: "h", text: clean, level: Math.min(3, Number(tag[1])) });
    else if (inQuote || tag === "BLOCKQUOTE") blocks.push({ type: "quote", text: clean });
    else blocks.push({ type: "p", text: clean });
  };

  const walk = (el: Element, parentInQuote = false) => {
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag) || SKIP_TAGS.has(el.tagName)) return;
    const inQuote = parentInQuote || tag === "BLOCKQUOTE";
    if (!hasBlockChild(el)) {
      emit(el, el.textContent ?? "", inQuote);
      return;
    }
    // Mixed content: emit loose text runs between block children as paragraphs.
    let loose = "";
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) {
        loose += node.textContent ?? "";
      } else if (node.nodeType === 1) {
        const child = node as Element;
        const childTag = child.tagName.toUpperCase();
        if (BLOCK_TAGS.has(childTag) || hasBlockChild(child)) {
          if (loose.trim()) emit(el.ownerDocument.createElement("p"), loose, inQuote);
          loose = "";
          walk(child, inQuote);
        } else if (!SKIP_TAGS.has(childTag)) {
          loose += child.textContent ?? "";
        }
      }
    }
    if (loose.trim()) emit(el.ownerDocument.createElement("p"), loose, inQuote);
  };
  walk(body as Element);
  return blocks;
}

async function openEpubBook(buffer: ArrayBuffer): Promise<EpubBook> {
  const { default: ePub } = await import("epubjs");
  const book = ePub(buffer.slice(0) as ArrayBuffer);
  await book.ready;
  return book;
}

function spineItems(book: EpubBook): SpineItem[] {
  const items = ((book.spine as unknown as { spineItems: SpineItem[] }).spineItems ?? []).filter((s) => s.linear !== false);
  return items;
}

function flattenToc(book: EpubBook, items: NavItem[], linear: SpineItem[], level = 1, out: TocEntry[] = []): TocEntry[] {
  for (const item of items) {
    const href = item.href.split("#")[0];
    const spineSection = book.spine.get(href) as unknown as SpineItem | null;
    const index = spineSection ? linear.findIndex((s) => s.index === spineSection.index) : -1;
    if (index >= 0 && item.label?.trim()) out.push({ title: item.label.trim(), section: index, level });
    if (item.subitems?.length && level < 3) flattenToc(book, item.subitems, linear, level + 1, out);
  }
  return out;
}

async function loadSectionBlocks(book: EpubBook, item: SpineItem): Promise<Block[]> {
  const contents = await item.load(book.load.bind(book) as (path: string) => Promise<object>);
  try {
    return htmlToBlocks(contents);
  } finally {
    item.unload();
  }
}

async function coverBlob(book: EpubBook): Promise<Blob | null> {
  try {
    const url = await book.coverUrl();
    if (!url) return null;
    const blob = await (await fetch(url)).blob();
    if (!blob.size) return null;
    // Normalise to a reasonably small JPEG.
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 360 / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85));
  } catch {
    return null;
  }
}

export async function analyzeEpub(buffer: ArrayBuffer, filename: string): Promise<BookAnalysis> {
  const book = await openEpubBook(buffer);
  try {
    const metadata = await book.loaded.metadata;
    const navigation = await book.loaded.navigation;
    const linear = spineItems(book);
    const lengths: number[] = [];
    for (const item of linear) {
      const blocks = await loadSectionBlocks(book, item).catch(() => [] as Block[]);
      lengths.push(blocks.reduce((n, b) => n + b.text.length, 0));
    }
    const totalChars = lengths.reduce((a, b) => a + b, 0);
    const description = metadata.description ? new DOMParser().parseFromString(metadata.description, "text/html").body.textContent?.trim() ?? null : null;
    return {
      format: "epub",
      title: (metadata.title?.trim() || titleFromFilename(filename)).slice(0, 500),
      author: metadata.creator?.trim().slice(0, 300) || null,
      description: description?.slice(0, 2000) || null,
      pageCount: Math.max(1, Math.ceil(totalChars / CHARS_PER_PAGE)),
      sectionCount: linear.length,
      totalChars,
      textStatus: totalChars > 0 ? "ok" : "scanned",
      toc: flattenToc(book, navigation.toc ?? [], linear),
      weights: normalizeWeights(lengths),
      cover: await coverBlob(book),
    };
  } finally {
    book.destroy();
  }
}

export async function openEpub(buffer: ArrayBuffer, storedWeights?: number[] | null): Promise<BookDocument> {
  const book = await openEpubBook(buffer);
  const navigation = await book.loaded.navigation;
  const linear = spineItems(book);
  const cache = new Map<number, Promise<Section>>();
  const toc = flattenToc(book, navigation.toc ?? [], linear);
  const weights = storedWeights && storedWeights.length === linear.length ? storedWeights : linear.map(() => 1 / Math.max(1, linear.length));
  return {
    format: "epub",
    sectionCount: linear.length,
    toc,
    weights,
    getSection(index: number) {
      if (!cache.has(index)) {
        cache.set(index, (async () => {
          const item = linear[index];
          const blocks = item ? await loadSectionBlocks(book, item) : [];
          const title = toc.filter((e) => e.section === index)[0]?.title;
          return { index, title, blocks, hasText: blocks.length > 0 };
        })());
      }
      return cache.get(index)!;
    },
    destroy() {
      book.destroy();
    },
  };
}
