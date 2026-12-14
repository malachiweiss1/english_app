"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfJs } from "@/lib/books/pdf";
import { extractSentence } from "@/lib/text/sentence";
import { WORD_REGEX } from "@/lib/text/tokenize";
import { Spinner } from "@/components/ui/misc";

export interface LayoutWordHit {
  surface: string;
  sentence: string;
  before: string;
  rect: DOMRect;
}

function caretFromPoint(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    return pos ? { node: pos.offsetNode, offset: pos.offset } : null;
  }
  const range = doc.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** Concatenates the text-layer spans and returns each span's start offset in that text. */
function pageText(divs: HTMLElement[]) {
  let text = "";
  const starts: number[] = [];
  for (const div of divs) {
    if (text && !/\s$/.test(text)) text += /-$/.test(text) ? "" : " ";
    starts.push(text.length);
    text += div.textContent ?? "";
  }
  return { text, starts };
}

export function PdfLayoutPage({
  pdf,
  pageNumber,
  width,
  zoom,
  onWord,
  onSelectionText,
  markFraction,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  zoom: number;
  onWord: (hit: LayoutWordHit) => void;
  onSelectionText: (hit: LayoutWordHit | null) => void;
  /** "Read up to here" mark: vertical fraction of the page, if marked on this page. */
  markFraction?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const divsRef = useRef<HTMLElement[]>([]);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [mark, setMark] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let textLayer: { cancel: () => void } | null = null;
    // Reset before the asynchronous page render (a new page or zoom level).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setMark(null);
    (async () => {
      const pdfjs = await loadPdfJs();
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const scale = (width / base.width) * zoom;
      const viewport = page.getViewport({ scale });
      const outputScale = window.devicePixelRatio || 1;
      const canvas = canvasRef.current!;
      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      setSize({ w: Math.floor(viewport.width), h: Math.floor(viewport.height) });
      containerRef.current?.style.setProperty("--scale-factor", String(scale));
      containerRef.current?.style.setProperty("--total-scale-factor", String(scale));

      renderTask = page.render({
        canvas,
        viewport,
        transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
      });
      const textContainer = textRef.current!;
      textContainer.replaceChildren();
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textContainer, viewport });
      textLayer = layer;
      await Promise.all([renderTask.promise, layer.render()]);
      if (!cancelled) {
        divsRef.current = layer.textDivs;
        setLoading(false);
      }
    })().catch((error) => {
      if (!cancelled && (error as Error)?.name !== "RenderingCancelledException") {
        console.error("PDF render failed", error);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdf, pageNumber, width, zoom]);

  function contextFor(divIndex: number, start: number, end: number) {
    const { text, starts } = pageText(divsRef.current);
    const base = starts[divIndex] ?? 0;
    const ctx = extractSentence(text, base + start, base + end);
    return { sentence: ctx.sentence, before: ctx.before };
  }

  function handleClick(event: React.MouseEvent) {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return; // handled on pointer-up as a selection
    const caret = caretFromPoint(event.clientX, event.clientY);
    if (!caret || caret.node.nodeType !== Node.TEXT_NODE) return;
    const span = caret.node.parentElement;
    const divIndex = span ? divsRef.current.indexOf(span) : -1;
    if (divIndex < 0) return;
    const text = caret.node.textContent ?? "";
    for (const match of text.matchAll(WORD_REGEX)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (caret.offset >= start && caret.offset <= end) {
        const range = document.createRange();
        range.setStart(caret.node, start);
        range.setEnd(caret.node, end);
        const rect = range.getBoundingClientRect();
        const host = containerRef.current!.getBoundingClientRect();
        setMark({ left: rect.left - host.left, top: rect.top - host.top, width: rect.width, height: rect.height });
        onWord({ surface: match[0], ...contextFor(divIndex, start, end), rect });
        return;
      }
    }
  }

  function handlePointerUp() {
    // Defer so the browser finalises the selection first.
    setTimeout(() => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !containerRef.current?.contains(selection.anchorNode)) return;
      const surface = selection.toString().replace(/\s+/g, " ").trim();
      if (!surface || !/\p{L}/u.test(surface)) return;
      const anchorSpan = selection.anchorNode?.parentElement ?? null;
      const divIndex = anchorSpan ? divsRef.current.indexOf(anchorSpan) : -1;
      const ctx = divIndex >= 0 ? contextFor(divIndex, selection.anchorOffset, selection.anchorOffset + surface.length) : { sentence: surface, before: "" };
      onSelectionText({ surface, ...ctx, rect: selection.getRangeAt(0).getBoundingClientRect() });
    }, 10);
  }

  return (
    <div
      ref={containerRef}
      className="pdf-page"
      style={{ width: size?.w ?? width, height: size?.h ?? width * 1.3 }}
      onClick={handleClick}
      onPointerUp={handlePointerUp}
      data-testid="pdf-layout-page"
    >
      <canvas ref={canvasRef} />
      <div ref={textRef} className="textLayer" />
      {mark && <div className="pdf-word-mark" style={mark} />}
      {markFraction !== undefined && <div className="pdf-page-mark" style={{ top: `${markFraction * 100}%` }} data-testid="page-mark" />}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Spinner className="text-muted-foreground" />
        </div>
      )}
    </div>
  );
}
