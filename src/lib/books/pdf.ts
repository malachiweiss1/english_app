import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { titleFromFilename, type Block, type BookAnalysis, type BookDocument, type Section, type TocEntry } from "./types";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

/** Loads PDF.js lazily in the browser with same-origin worker and assets. */
export function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

const loadingTasks = new WeakMap<PDFDocumentProxy, { destroy(): Promise<void> }>();

/** Releases the document and its worker resources. */
export function destroyPdf(pdf: PDFDocumentProxy): Promise<void> {
  return loadingTasks.get(pdf)?.destroy() ?? Promise.resolve();
}

export async function openPdfDocument(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(data.slice(0)),
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  });
  const pdf = await task.promise;
  loadingTasks.set(pdf, task);
  return pdf;
}

interface RawItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

interface Line {
  text: string;
  x: number;
  y: number;
  height: number;
}

/** Groups positioned text items into lines (top to bottom). */
export function itemsToLines(items: RawItem[]): Line[] {
  const lines: Line[] = [];
  let current: Line | null = null;
  for (const item of items) {
    const x = item.transform[4];
    const y = item.transform[5];
    const h = Math.abs(item.height || item.transform[3] || 10);
    if (current && Math.abs(current.y - y) <= Math.max(2, h * 0.5)) {
      const needsSpace = current.text && !/\s$/.test(current.text) && item.str && !/^\s/.test(item.str);
      current.text += (needsSpace && x > current.x ? " " : "") + item.str;
    } else if (item.str.trim() || current) {
      if (current) lines.push(current);
      current = { text: item.str, x, y, height: h };
    }
    if (item.hasEOL && current) {
      lines.push(current);
      current = null;
    }
  }
  if (current) lines.push(current);
  return lines
    .map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text.length > 0);
}

/** Rebuilds paragraphs from lines using vertical gaps and indentation; repairs hyphenation. */
export function linesToBlocks(lines: Line[]): Block[] {
  // Drop lone page numbers / running headers made only of digits.
  const content = lines.filter((l) => !/^[\divxlc]{1,6}$/i.test(l.text));
  if (!content.length) return [];

  const minX = Math.min(...content.map((l) => l.x));
  const bodyHeight = [...content.map((l) => l.height)].sort((a, b) => a - b)[Math.floor(content.length / 2)] ?? 10;
  const isBody = (l: Line) => l.height <= bodyHeight * 1.25;
  // Typical line spacing, measured between consecutive body-text lines only (headings skew it).
  const gaps: number[] = [];
  for (let i = 1; i < content.length; i++) {
    const gap = content[i - 1].y - content[i].y;
    if (gap > 0 && isBody(content[i - 1]) && isBody(content[i])) gaps.push(gap);
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const typicalGap = sorted[Math.floor((sorted.length - 1) / 2)] ?? bodyHeight * 1.2;

  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "p", text: paragraph.join(" ").replace(/\s+/g, " ").trim() });
    paragraph = [];
  };

  for (let i = 0; i < content.length; i++) {
    const line = content[i];
    const prev = content[i - 1];
    const gap = prev ? prev.y - line.y : 0;
    const indented = line.x - minX > bodyHeight * 1.2;
    const bigGap = prev && (gap > typicalGap * 1.45 || gap < 0);
    const prevEndsSentence = prev ? /[.!?:"'”’]$/.test(prev.text) : true;
    const isHeading = line.height > bodyHeight * 1.25 && line.text.length < 100;

    if (isHeading) {
      flush();
      blocks.push({ type: "h", text: line.text, level: 2 });
      continue;
    }
    if (bigGap || (indented && prevEndsSentence)) flush();

    const last = paragraph[paragraph.length - 1];
    if (last && /[a-z]-$/.test(last) && /^[a-z]/.test(line.text)) {
      paragraph[paragraph.length - 1] = last.slice(0, -1) + line.text;
    } else {
      paragraph.push(line.text);
    }
  }
  flush();
  return blocks;
}

export async function extractPageBlocks(page: PDFPageProxy): Promise<Block[]> {
  const content = await page.getTextContent();
  const items = content.items.filter((i): i is RawItem & typeof i => "str" in i) as unknown as RawItem[];
  return linesToBlocks(itemsToLines(items));
}

async function outlineToToc(pdf: PDFDocumentProxy): Promise<TocEntry[]> {
  const outline = await pdf.getOutline().catch(() => null);
  if (!outline) return [];
  const entries: TocEntry[] = [];
  const visit = async (items: typeof outline, level: number) => {
    for (const item of items) {
      try {
        const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
        if (Array.isArray(dest) && dest[0]) {
          const pageIndex = await pdf.getPageIndex(dest[0] as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
          entries.push({ title: item.title.trim(), section: pageIndex, level });
        }
      } catch {
        // Skip broken outline entries.
      }
      if (item.items?.length && level < 3) await visit(item.items, level + 1);
    }
  };
  await visit(outline, 1);
  return entries;
}

async function renderCover(pdf: PDFDocumentProxy): Promise<Blob | null> {
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 360 / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82));
  } catch {
    return null;
  }
}

/** Samples pages to classify the PDF: real text, partially scanned or fully scanned. */
export async function detectTextStatus(pdf: PDFDocumentProxy): Promise<{ status: "ok" | "partial" | "scanned"; avgChars: number }> {
  const n = pdf.numPages;
  const sample = Math.min(n, 12);
  const indexes = new Set<number>();
  for (let i = 0; i < sample; i++) indexes.add(1 + Math.floor((i * (n - 1)) / Math.max(1, sample - 1)));
  let withText = 0;
  let total = 0;
  for (const pageNumber of indexes) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const chars = content.items.reduce((sum, item) => sum + ("str" in item ? item.str.replace(/\s/g, "").length : 0), 0);
    total += chars;
    if (chars >= 25) withText++;
  }
  const ratio = withText / indexes.size;
  const status = withText === 0 ? "scanned" : ratio < 0.6 ? "partial" : "ok";
  return { status, avgChars: total / indexes.size };
}

export async function analyzePdf(buffer: ArrayBuffer, filename: string): Promise<BookAnalysis> {
  const pdf = await openPdfDocument(buffer);
  try {
    const meta = await pdf.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as { Title?: string; Author?: string; Subject?: string };
    const metaTitle = meta?.metadata?.get("dc:title") ?? info.Title;
    const metaAuthor = meta?.metadata?.get("dc:creator") ?? info.Author;
    const [toc, textInfo, cover] = await Promise.all([outlineToToc(pdf), detectTextStatus(pdf), renderCover(pdf)]);
    const cleanTitle = typeof metaTitle === "string" && metaTitle.trim() && !/^untitled|\.pdf$|^microsoft word/i.test(metaTitle.trim())
      ? metaTitle.trim()
      : titleFromFilename(filename);
    return {
      format: "pdf",
      title: cleanTitle.slice(0, 500),
      author: typeof metaAuthor === "string" && metaAuthor.trim() ? metaAuthor.trim().slice(0, 300) : null,
      description: typeof info.Subject === "string" && info.Subject.trim() ? info.Subject.trim().slice(0, 2000) : null,
      pageCount: pdf.numPages,
      sectionCount: pdf.numPages,
      totalChars: Math.round(textInfo.avgChars * pdf.numPages),
      textStatus: textInfo.status,
      toc,
      weights: null,
      cover,
    };
  } finally {
    await destroyPdf(pdf);
  }
}

export async function openPdf(buffer: ArrayBuffer): Promise<BookDocument & { pdf: PDFDocumentProxy }> {
  const pdf = await openPdfDocument(buffer);
  const toc = await outlineToToc(pdf);
  const cache = new Map<number, Promise<Section>>();
  return {
    format: "pdf",
    pdf,
    sectionCount: pdf.numPages,
    toc,
    weights: Array.from({ length: pdf.numPages }, () => 1 / pdf.numPages),
    getSection(index: number) {
      if (!cache.has(index)) {
        cache.set(index, (async () => {
          const page = await pdf.getPage(index + 1);
          const blocks = await extractPageBlocks(page);
          return { index, page: index + 1, blocks, hasText: blocks.length > 0 };
        })());
      }
      return cache.get(index)!;
    },
    destroy() {
      void destroyPdf(pdf);
    },
  };
}
