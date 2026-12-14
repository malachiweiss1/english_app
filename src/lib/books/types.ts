export type BookFormat = "pdf" | "epub" | "txt";

export interface Block {
  type: "p" | "h" | "quote";
  text: string;
  /** Heading level 1-3 for type "h". */
  level?: number;
}

export interface Section {
  index: number;
  title?: string;
  blocks: Block[];
  /** PDF: 1-based page number. */
  page?: number;
  hasText: boolean;
}

export interface TocEntry {
  title: string;
  section: number;
  level: number;
}

/** A parsed book that the reader can render section by section (chapter or PDF page). */
export interface BookDocument {
  format: BookFormat;
  sectionCount: number;
  toc: TocEntry[];
  /** Relative length of each section (sums to 1). Uniform when unknown. */
  weights: number[];
  getSection(index: number): Promise<Section>;
  destroy(): void;
}

export interface BookAnalysis {
  format: BookFormat;
  title: string;
  author: string | null;
  description: string | null;
  pageCount: number;
  sectionCount: number;
  totalChars: number;
  textStatus: "ok" | "partial" | "scanned";
  toc: TocEntry[];
  weights: number[] | null;
  cover: Blob | null;
}

/** Characters per "virtual page" for formats without fixed pages (EPUB, TXT). */
export const CHARS_PER_PAGE = 1500;

export function normalizeWeights(lengths: number[]): number[] {
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!total) return lengths.map(() => 1 / Math.max(1, lengths.length));
  return lengths.map((l) => l / total);
}

/** Progress (0..1) from a section index and the fraction read within it. */
export function progressFor(weights: number[], section: number, offset: number): number {
  let before = 0;
  for (let i = 0; i < section && i < weights.length; i++) before += weights[i];
  const p = before + (weights[section] ?? 0) * Math.min(1, Math.max(0, offset));
  return Math.min(1, Math.max(0, p));
}

/** Inverse of progressFor: finds the section and in-section offset for a global progress. */
export function locateProgress(weights: number[], progress: number): { section: number; offset: number } {
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    if (progress <= acc + weights[i] || i === weights.length - 1) {
      return { section: i, offset: weights[i] ? Math.min(1, Math.max(0, (progress - acc) / weights[i])) : 0 };
    }
    acc += weights[i];
  }
  return { section: 0, offset: 0 };
}

export function titleFromFilename(name: string): string {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Untitled";
}

/** Fraction (0..1) of a section's text that comes before the given block/character offset. */
export function fractionInSection(blocks: { text: string }[], block: number, char = 0): number {
  const total = blocks.reduce((n, b) => n + b.text.length, 0);
  if (!total) return 0;
  let before = 0;
  for (let i = 0; i < block && i < blocks.length; i++) before += blocks[i].text.length;
  before += Math.min(char, blocks[block]?.text.length ?? 0);
  return Math.min(1, Math.max(0, before / total));
}
