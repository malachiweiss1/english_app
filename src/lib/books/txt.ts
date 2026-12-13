import { CHARS_PER_PAGE, normalizeWeights, titleFromFilename, type Block, type BookAnalysis, type BookDocument, type Section } from "./types";

/** Decodes text, preferring UTF-8 and falling back to Windows-1252 for legacy files. */
export function decodeText(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

const HEADING_WORDS = /^(?:(?:chapter|book|part|section|volume|act|letter)\s+(?:[0-9]+|[ivxlcdm]+|[a-z-]+)\b.{0,80}|prologue|epilogue|preface|introduction|foreword|afterword)$/i;
// Roman numerals must be upper case so that short lines like "Mix." are not headings.
const HEADING_NUMBER = /^(?:[IVXLCDM]{1,7}|[0-9]{1,3})\.?$/;

export function isHeadingLine(line: string): boolean {
  const t = line.trim();
  return t.length > 0 && t.length < 90 && (HEADING_WORDS.test(t) || HEADING_NUMBER.test(t));
}
const TARGET_SECTION_CHARS = 12000;

interface ParsedTxt {
  title: string | null;
  author: string | null;
  sections: { title?: string; blocks: Block[] }[];
}

function stripGutenberg(text: string): { body: string; title: string | null; author: string | null } {
  const title = text.match(/^\s*Title:\s*(.+)$/m)?.[1]?.trim() ?? null;
  const author = text.match(/^\s*Author:\s*(.+)$/m)?.[1]?.trim() ?? null;
  const start = text.search(/^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG.*$/im);
  const end = text.search(/^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG.*$/im);
  if (start >= 0) {
    const afterStart = text.indexOf("\n", start) + 1;
    return { body: text.slice(afterStart, end > afterStart ? end : undefined), title, author };
  }
  return { body: text, title: null, author: null };
}

export function parseTxt(raw: string): ParsedTxt {
  const { body, title, author } = stripGutenberg(raw.replace(/\r\n?/g, "\n"));
  const lines = body.split("\n");
  const blankLines = lines.filter((l) => !l.trim()).length;
  // Files with no blank lines use one line per paragraph.
  const linePerParagraph = blankLines < lines.length * 0.05;

  const paragraphs: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) paragraphs.push(current.join(" ").replace(/\s+/g, " ").trim());
    current = [];
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (linePerParagraph || isHeadingLine(trimmed)) {
      flush();
      paragraphs.push(trimmed);
      continue;
    }
    // Join hard-wrapped lines; repair end-of-line hyphenation ("exam-\nple").
    if (current.length && /[a-z]-$/.test(current[current.length - 1]) && /^[a-z]/.test(trimmed)) {
      current[current.length - 1] = current[current.length - 1].slice(0, -1) + trimmed;
    } else {
      current.push(trimmed);
    }
  }
  flush();

  const sections: ParsedTxt["sections"] = [];
  let section: { title?: string; blocks: Block[]; chars: number } = { blocks: [], chars: 0 };
  const headingCount = paragraphs.filter(isHeadingLine).length;
  const useHeadings = headingCount >= 2;

  for (const paragraph of paragraphs) {
    const isHeading = isHeadingLine(paragraph);
    if (useHeadings && isHeading) {
      if (section.blocks.length) sections.push(section);
      section = { title: paragraph, blocks: [{ type: "h", text: paragraph, level: 2 }], chars: 0 };
      continue;
    }
    if (!useHeadings && section.chars > TARGET_SECTION_CHARS) {
      sections.push(section);
      section = { blocks: [], chars: 0 };
    }
    section.blocks.push({ type: "p", text: paragraph });
    section.chars += paragraph.length;
  }
  if (section.blocks.length) sections.push(section);

  // Merge tiny sections (e.g. a table of contents split into many headings).
  const merged: ParsedTxt["sections"] = [];
  for (const s of sections) {
    const prev = merged[merged.length - 1];
    const chars = s.blocks.reduce((n, b) => n + b.text.length, 0);
    if (prev && chars < 200) prev.blocks.push(...s.blocks);
    else merged.push({ title: s.title, blocks: s.blocks });
  }
  return { title, author, sections: merged.length ? merged : [{ blocks: [] }] };
}

export function analyzeTxt(buffer: ArrayBuffer, filename: string): BookAnalysis {
  const parsed = parseTxt(decodeText(buffer));
  const lengths = parsed.sections.map((s) => s.blocks.reduce((n, b) => n + b.text.length, 0));
  const totalChars = lengths.reduce((a, b) => a + b, 0);
  return {
    format: "txt",
    title: parsed.title ?? titleFromFilename(filename),
    author: parsed.author,
    description: null,
    pageCount: Math.max(1, Math.ceil(totalChars / CHARS_PER_PAGE)),
    sectionCount: parsed.sections.length,
    totalChars,
    textStatus: totalChars > 0 ? "ok" : "scanned",
    toc: parsed.sections
      .map((s, i) => ({ title: s.title ?? "", section: i, level: 1 }))
      .filter((e) => e.title),
    weights: normalizeWeights(lengths),
    cover: null,
  };
}

export function openTxt(buffer: ArrayBuffer): BookDocument {
  const parsed = parseTxt(decodeText(buffer));
  const lengths = parsed.sections.map((s) => s.blocks.reduce((n, b) => n + b.text.length, 0));
  return {
    format: "txt",
    sectionCount: parsed.sections.length,
    toc: parsed.sections.map((s, i) => ({ title: s.title ?? "", section: i, level: 1 })).filter((e) => e.title),
    weights: normalizeWeights(lengths),
    async getSection(index: number): Promise<Section> {
      const s = parsed.sections[index];
      return { index, title: s?.title, blocks: s?.blocks ?? [], hasText: Boolean(s?.blocks.length) };
    },
    destroy() {},
  };
}
