"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  ArrowLeft, Bookmark, BookmarkPlus, ChevronLeft, ChevronRight, FileText, Languages, List, Minus, Plus, Settings2, TextSelect, Trash2,
  FileImage,
} from "lucide-react";
import { toast } from "sonner";
import { getBookFile, openBookDocument } from "@/lib/books";
import { CHARS_PER_PAGE, locateProgress, progressFor, type BookDocument, type Section } from "@/lib/books/types";
import { queryKeys, requireUserId, useSettings, useUpdateSettings, useVocabularyIndex } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { ActiveTimeCounter } from "@/lib/reader/active-time";
import { getDeviceId, parseLocation, pickLatestPosition, readLocalPosition, writeLocalPosition, type ReaderLocation, type StoredPosition } from "@/lib/reader/position";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { buildVocabularyMatcher } from "@/lib/text/lemma";
import { extractSentence } from "@/lib/text/sentence";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { EmptyState, ErrorState, SegmentedControl, Spinner } from "@/components/ui/misc";
import { PdfLayoutPage, type LayoutWordHit } from "./pdf-layout-page";
import { TextSection, type ActiveRange } from "./text-section";
import { TranslationPanel, type TranslationRequest } from "./translation-panel";

const HEARTBEAT_MS = 30_000;
const SAVE_REMOTE_MS = 5_000;
const HEADER_PX = 56;

type ReaderTheme = "auto" | "light" | "sepia" | "dark";

export function Reader({ bookId }: { bookId: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { resolvedTheme } = useTheme();
  const supabase = getSupabaseBrowserClient();

  // ---------------------------------------------------------------- data
  const bookQuery = useQuery({
    queryKey: queryKeys.book(bookId),
    queryFn: async () => {
      const { data, error } = await supabase.from("books").select("*, reading_positions(*)").eq("id", bookId).single();
      if (error) throw error;
      return data;
    },
    staleTime: Infinity,
  });
  const book = bookQuery.data;
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const { data: vocabIndex } = useVocabularyIndex();
  const matcher = useMemo(() => (vocabIndex ? buildVocabularyMatcher(vocabIndex) : null), [vocabIndex]);

  const bookmarksQuery = useQuery({
    queryKey: ["bookmarks", bookId],
    queryFn: async () => {
      const { data, error } = await supabase.from("bookmarks").select("*").eq("book_id", bookId).order("progress");
      if (error) throw error;
      return data;
    },
  });

  // ---------------------------------------------------------------- state
  const [doc, setDoc] = useState<BookDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<"text" | "layout">("text");
  const [sectionIndex, setSectionIndex] = useState(0);
  const [section, setSection] = useState<Section | null>(null);
  const [request, setRequest] = useState<(TranslationRequest & { vocabId?: string }) | null>(null);
  const [active, setActive] = useState<ActiveRange | null>(null);
  const [anchor, setAnchor] = useState<ActiveRange | null>(null);
  const [phraseMode, setPhraseMode] = useState(false);
  const [selectionHit, setSelectionHit] = useState<{ request: TranslationRequest; top: number; left: number } | null>(null);
  const [dialog, setDialog] = useState<null | "toc" | "bookmarks" | "settings">(null);
  const [zoom, setZoom] = useState(1);
  const [contentWidth, setContentWidth] = useState(720);
  const [progress, setProgress] = useState(0);
  const [prefs, setPrefs] = useState<{ fontSize: number; lineHeight: number; theme: ReaderTheme; font: "serif" | "sans" } | null>(null);

  const pendingRestore = useRef<ReaderLocation | null>(null);
  const locationRef = useRef<ReaderLocation>({ section: 0, block: 0, offset: 0 });
  const progressRef = useRef(0);
  const modeRef = useRef<"text" | "layout">("text");
  const lastRemoteSave = useRef(0);
  const remoteSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const sessionId = useMemo(() => crypto.randomUUID(), []);
  const counter = useRef<ActiveTimeCounter | null>(null);
  const visitedPages = useRef(new Set<number>());
  const pendingPages = useRef(0);

  // Initialise reader preferences from the synced settings (render-phase update, runs once).
  if (settings && !prefs) {
    setPrefs({
      fontSize: settings.reader_font_size,
      lineHeight: Number(settings.reader_line_height),
      theme: settings.reader_theme as ReaderTheme,
      font: settings.reader_font_family as "serif" | "sans",
    });
  }

  // ---------------------------------------------------------------- open the book
  useEffect(() => {
    if (!book) return;
    let cancelled = false;
    let opened: BookDocument | null = null;
    (async () => {
      try {
        const buffer = await getBookFile(book.id, book.storage_path);
        opened = await openBookDocument(book.format as "pdf" | "epub" | "txt", buffer, book.section_weights as number[] | null);
        if (cancelled) {
          opened.destroy();
          return;
        }
        const remoteRow = book.reading_positions;
        const remoteLocation = parseLocation(remoteRow?.location);
        const remote: StoredPosition | null = remoteRow && remoteLocation
          ? { location: remoteLocation, progress: Number(remoteRow.progress), mode: remoteRow.mode as "text" | "layout", updatedAt: remoteRow.updated_at }
          : null;
        const latest = pickLatestPosition(readLocalPosition(book.id), remote);
        const forcedLayout = book.format === "pdf" && book.text_status === "scanned";
        const startMode = forcedLayout ? "layout" : book.format === "pdf" && latest?.mode === "layout" ? "layout" : "text";
        const start = latest?.location ?? { section: 0, block: 0, offset: 0 };
        start.section = Math.min(start.section, opened.sectionCount - 1);
        pendingRestore.current = start;
        locationRef.current = start;
        progressRef.current = latest?.progress ?? 0;
        setProgress(latest?.progress ?? 0);
        modeRef.current = startMode;
        setMode(startMode);
        setDoc(opened);
        setSectionIndex(Math.max(0, start.section));
        await supabase.from("books").update({ last_opened_at: new Date().toISOString() }).eq("id", book.id);
      } catch (error) {
        console.error(error);
        if (!cancelled) setLoadError((error as Error).message || t("reader.loadFailed"));
      }
    })();
    return () => {
      cancelled = true;
      opened?.destroy();
    };
    // Open once per book.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id]);

  // ---------------------------------------------------------------- sections
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    // Clear the previous section before the asynchronous load so stale content is never interactive.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSection(null);
    doc.getSection(sectionIndex).then((s) => !cancelled && setSection(s)).catch((e) => !cancelled && setLoadError((e as Error).message));
    // Prefetch the next section for smooth navigation.
    if (sectionIndex + 1 < doc.sectionCount) void doc.getSection(sectionIndex + 1).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [doc, sectionIndex]);

  // ---------------------------------------------------------------- position persistence
  const currentPage = useCallback((): number => {
    if (!doc || !book) return 0;
    if (doc.format === "pdf") return locationRef.current.section;
    return Math.floor((progressRef.current * Number(book.total_chars ?? 0)) / CHARS_PER_PAGE);
  }, [doc, book]);

  const saveRemote = useCallback(async () => {
    if (!book) return;
    lastRemoteSave.current = Date.now();
    const userId = await requireUserId().catch(() => null);
    if (!userId) return;
    await supabase.from("reading_positions").upsert({
      book_id: book.id,
      user_id: userId,
      location: locationRef.current as unknown as never,
      progress: Number(progressRef.current.toFixed(5)),
      mode: modeRef.current,
      device_id: getDeviceId(),
      updated_at: new Date().toISOString(),
    });
  }, [book, supabase]);

  const recordPosition = useCallback((location: ReaderLocation) => {
    if (!doc || !book) return;
    locationRef.current = location;
    const p = progressFor(doc.weights, location.section, location.offset);
    progressRef.current = p;
    setProgress(p);
    writeLocalPosition(book.id, { location, progress: p, mode: modeRef.current, updatedAt: new Date().toISOString() });

    const page = currentPage();
    if (!visitedPages.current.has(page)) {
      if (visitedPages.current.size > 0) pendingPages.current++;
      visitedPages.current.add(page);
    }

    if (remoteSaveTimer.current) clearTimeout(remoteSaveTimer.current);
    const wait = Math.max(0, SAVE_REMOTE_MS - (Date.now() - lastRemoteSave.current));
    remoteSaveTimer.current = setTimeout(() => void saveRemote(), wait);
  }, [doc, book, currentPage, saveRemote]);

  // Restore scroll once a section is rendered, otherwise start at the top.
  useLayoutEffect(() => {
    if (!section) return;
    const restore = pendingRestore.current;
    pendingRestore.current = null;
    if (restore && restore.section === section.index && modeRef.current === "text") {
      const el = contentRef.current?.querySelector(`[data-block="${restore.block}"]`);
      if (el && restore.block > 0) {
        el.scrollIntoView({ block: "start" });
        window.scrollBy(0, -HEADER_PX - 8);
      } else {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo(0, restore.offset * Math.max(0, max));
      }
    } else {
      window.scrollTo(0, 0);
    }
    recordPosition({ section: section.index, block: restore?.section === section.index ? restore.block : 0, offset: restore?.section === section.index ? restore.offset : 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  useEffect(() => {
    if (!section || mode !== "text") return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        const offset = max > 0 ? Math.min(1, window.scrollY / max) : 1;
        const probe = document.elementFromPoint(window.innerWidth / 2, HEADER_PX + 16);
        const blockEl = probe?.closest("[data-block]");
        const block = blockEl ? Number(blockEl.getAttribute("data-block")) : locationRef.current.block;
        recordPosition({ section: section.index, block, offset });
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [section, mode, recordPosition]);

  // ---------------------------------------------------------------- active reading time
  useEffect(() => {
    if (!book) return;
    const c = new ActiveTimeCounter(Date.now(), { visible: document.visibilityState === "visible", focused: document.hasFocus() });
    counter.current = c;
    const interact = () => c.interact(Date.now());
    const onVisibility = () => {
      c.setVisible(document.visibilityState === "visible", Date.now());
      if (document.visibilityState === "hidden") {
        void flush();
        void saveRemote();
      }
    };
    const onFocus = () => c.setFocused(true, Date.now());
    const onBlur = () => c.setFocused(false, Date.now());
    const events = ["scroll", "pointerdown", "pointermove", "keydown", "touchstart", "wheel"] as const;
    for (const e of events) window.addEventListener(e, interact, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);

    let inFlight = false;
    async function flush() {
      if (inFlight) return;
      const seconds = c.drainSeconds(Date.now());
      const pages = pendingPages.current;
      if (seconds <= 0 && pages <= 0) return;
      inFlight = true;
      pendingPages.current = 0;
      try {
        const { data, error } = await supabase.rpc("reading_heartbeat", {
          p_session_id: sessionId,
          p_book_id: book!.id,
          p_active_seconds: seconds,
          p_pages: pages,
          p_progress: Number(progressRef.current.toFixed(5)),
        });
        if (error) throw error;
        const result = data as { xp?: number } | null;
        if (result?.xp) queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      } catch {
        // Offline: the time is lost rather than over-counted later.
      } finally {
        inFlight = false;
      }
    }
    const interval = setInterval(() => void flush(), HEARTBEAT_MS);
    return () => {
      clearInterval(interval);
      void flush();
      for (const e of events) window.removeEventListener(e, interact);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [book, sessionId, supabase, saveRemote, queryClient]);

  // Final save when leaving the reader.
  useEffect(() => () => {
    if (remoteSaveTimer.current) clearTimeout(remoteSaveTimer.current);
    void saveRemote();
    queryClient.invalidateQueries({ queryKey: queryKeys.books });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  }, [saveRemote, queryClient]);

  useEffect(() => {
    const measure = () => setContentWidth(Math.min(contentRef.current?.clientWidth ?? 720, 1000));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [doc, mode]);

  // ---------------------------------------------------------------- navigation
  const goToSection = useCallback((index: number, location?: Partial<ReaderLocation>) => {
    if (!doc) return;
    const target = Math.min(Math.max(0, index), doc.sectionCount - 1);
    setRequest(null);
    setActive(null);
    setAnchor(null);
    setSelectionHit(null);
    pendingRestore.current = { section: target, block: location?.block ?? 0, offset: location?.offset ?? 0 };
    if (target === sectionIndex && section) {
      setSection({ ...section });
    } else {
      setSectionIndex(target);
    }
  }, [doc, sectionIndex, section]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || (e.target as HTMLElement)?.closest("input, textarea")) return;
      const forward = document.documentElement.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
      const backward = document.documentElement.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
      if (e.key === forward && (mode === "layout" || e.shiftKey)) goToSection(sectionIndex + 1);
      if (e.key === backward && (mode === "layout" || e.shiftKey)) goToSection(sectionIndex - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, mode, sectionIndex, goToSection]);

  function switchMode(next: "text" | "layout") {
    modeRef.current = next;
    setMode(next);
    setRequest(null);
    setActive(null);
    pendingRestore.current = { ...locationRef.current, section: sectionIndex };
    setSection(section ? { ...section } : null);
  }

  // ---------------------------------------------------------------- word interaction (text mode)
  const chapterLabel = useMemo(() => {
    if (!doc || !section) return undefined;
    const entry = [...doc.toc].reverse().find((e) => e.section <= section.index);
    if (doc.format === "pdf") return `${entry ? `${entry.title} · ` : ""}p. ${section.index + 1}`;
    return entry?.title ?? section.title;
  }, [doc, section]);

  function buildRequest(blockIndex: number, start: number, end: number): TranslationRequest | null {
    const block = section?.blocks[blockIndex];
    if (!block) return null;
    const ctx = extractSentence(block.text, start, end);
    const prevBlock = section!.blocks[blockIndex - 1];
    const before = ctx.before || (prevBlock ? prevBlock.text.slice(-220) : "");
    return {
      surface: block.text.slice(start, end),
      sentence: ctx.sentence,
      before,
      chapterLabel,
      location: { section: section!.index, block: blockIndex, offset: start },
    };
  }

  function onTextClick(event: React.MouseEvent) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;
    const span = (event.target as HTMLElement).closest<HTMLElement>(".w");
    if (!span) return;
    const b = Number(span.dataset.b);
    const s = Number(span.dataset.s);
    const e = Number(span.dataset.e);
    setSelectionHit(null);

    if (phraseMode) {
      if (!anchor || anchor.block !== b) {
        setAnchor({ block: b, start: s, end: e });
        setActive(null);
        return;
      }
      const start = Math.min(anchor.start, s);
      const end = Math.max(anchor.end, e);
      const req = buildRequest(b, start, end);
      setAnchor(null);
      if (req) {
        setActive({ block: b, start, end });
        setRequest(req);
      }
      return;
    }
    const req = buildRequest(b, s, e);
    if (req) {
      setActive({ block: b, start: s, end: e });
      setRequest({ ...req, vocabId: span.dataset.v });
    }
  }

  function onTextPointerUp() {
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !contentRef.current) return;
      const text = sel.toString().replace(/\s+/g, " ").trim();
      if (text.length < 2 || !/\p{L}/u.test(text)) return;
      const range = sel.getRangeAt(0);
      if (!contentRef.current.contains(range.commonAncestorContainer)) return;
      const startBlock = (range.startContainer.parentElement ?? (range.startContainer as HTMLElement)).closest<HTMLElement>("[data-block]");
      const endBlock = (range.endContainer.parentElement ?? (range.endContainer as HTMLElement)).closest<HTMLElement>("[data-block]");
      let req: TranslationRequest;
      if (startBlock && startBlock === endBlock) {
        const b = Number(startBlock.dataset.block);
        const pre = document.createRange();
        pre.setStart(startBlock, 0);
        pre.setEnd(range.startContainer, range.startOffset);
        const start = pre.toString().length;
        const end = start + range.toString().length;
        req = buildRequest(b, start, end) ?? { surface: text, sentence: text };
        req.surface = req.surface.trim() || text;
      } else {
        req = { surface: text.slice(0, 600), sentence: text.slice(0, 1200), chapterLabel, location: { section: sectionIndex } };
      }
      const rect = range.getBoundingClientRect();
      setSelectionHit({ request: req, top: rect.bottom + 8, left: rect.left + rect.width / 2 });
    }, 10);
  }

  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setSelectionHit(null);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  function onLayoutWord(hit: LayoutWordHit) {
    setSelectionHit(null);
    setRequest({ surface: hit.surface, sentence: hit.sentence, before: hit.before, chapterLabel, location: { section: sectionIndex } });
  }

  function onLayoutSelection(hit: LayoutWordHit | null) {
    if (!hit) return setSelectionHit(null);
    setSelectionHit({
      request: { surface: hit.surface, sentence: hit.sentence, before: hit.before, chapterLabel, location: { section: sectionIndex } },
      top: hit.rect.bottom + 8,
      left: hit.rect.left + hit.rect.width / 2,
    });
  }

  // ---------------------------------------------------------------- bookmarks
  async function addBookmark() {
    if (!book) return;
    const userId = await requireUserId();
    const block = section?.blocks[locationRef.current.block];
    const { error } = await supabase.from("bookmarks").insert({
      user_id: userId,
      book_id: book.id,
      location: locationRef.current as unknown as never,
      progress: Number(progressRef.current.toFixed(5)),
      label: chapterLabel?.slice(0, 200) ?? null,
      excerpt: block?.text.slice(0, 200) ?? null,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(t("reader.addBookmark"));
      void bookmarksQuery.refetch();
    }
  }

  async function removeBookmark(id: string) {
    await supabase.from("bookmarks").delete().eq("id", id);
    void bookmarksQuery.refetch();
  }

  function updatePrefs(patch: Partial<NonNullable<typeof prefs>>) {
    if (!prefs) return;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    updateSettings.mutate({
      reader_font_size: next.fontSize,
      reader_line_height: next.lineHeight,
      reader_theme: next.theme,
      reader_font_family: next.font,
    });
  }

  // ---------------------------------------------------------------- render
  const readerTheme = prefs?.theme === "auto" || !prefs ? (resolvedTheme === "dark" ? "dark" : "light") : prefs.theme;
  const isPdf = book?.format === "pdf";
  const scanned = book?.text_status === "scanned";
  const pdfDoc = (doc as (BookDocument & { pdf?: import("pdfjs-dist").PDFDocumentProxy }) | null)?.pdf;
  const atEnd = doc ? sectionIndex >= doc.sectionCount - 1 : false;
  const sectionLabel = doc
    ? isPdf ? t("reader.page", { n: sectionIndex + 1, total: doc.sectionCount }) : t("reader.section", { n: sectionIndex + 1, total: doc.sectionCount })
    : "";

  if (bookQuery.error || loadError) {
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorState message={loadError ?? t("reader.loadFailed")} onRetry={() => window.location.reload()} retryLabel={t("common.retry")} />
        <Button asChild variant="link" className="mt-4 w-full"><Link href="/library">{t("common.back")}</Link></Button>
      </div>
    );
  }

  return (
    <div className="reader-surface min-h-dvh" data-theme={readerTheme}>
      {/* Top bar */}
      <header className="fixed inset-x-0 top-0 z-40 border-b border-black/5 bg-[var(--reader-bg)]/92 pt-safe backdrop-blur dark:border-white/5">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-1 px-2">
          <Button asChild variant="ghost" size="icon" aria-label={t("common.back")}>
            <Link href="/library"><ArrowLeft className="rtl:rotate-180" /></Link>
          </Button>
          <div className="min-w-0 flex-1 px-1">
            <p className="truncate text-sm font-semibold" dir="auto">{book?.title ?? "…"}</p>
            <p className="truncate text-xs text-[var(--reader-muted)]" dir="auto">{chapterLabel ?? sectionLabel}</p>
          </div>
          {mode === "text" && (
            <Button
              variant={phraseMode ? "default" : "ghost"}
              size="icon"
              aria-pressed={phraseMode}
              aria-label={t("reader.phraseMode")}
              title={t("reader.phraseHint")}
              onClick={() => {
                setPhraseMode((v) => !v);
                setAnchor(null);
                if (!phraseMode) toast(t("reader.phraseHint"));
              }}
            >
              <TextSelect />
            </Button>
          )}
          {isPdf && !scanned && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={mode === "text" ? t("reader.layoutMode") : t("reader.textMode")}
              title={mode === "text" ? t("reader.layoutMode") : t("reader.textMode")}
              onClick={() => switchMode(mode === "text" ? "layout" : "text")}
            >
              {mode === "text" ? <FileImage /> : <FileText />}
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={t("reader.contents")} onClick={() => setDialog("toc")}><List /></Button>
          <Button variant="ghost" size="icon" aria-label={t("reader.bookmarks")} onClick={() => setDialog("bookmarks")}><Bookmark /></Button>
          <Button variant="ghost" size="icon" aria-label={t("reader.settings")} onClick={() => setDialog("settings")}><Settings2 /></Button>
        </div>
      </header>

      {/* Content */}
      <main className="mx-auto max-w-3xl px-5 pb-36 pt-[calc(4.5rem+env(safe-area-inset-top))]">
        <div ref={contentRef}>
          {!doc || !section || !prefs ? (
            <div className="flex flex-col items-center gap-3 py-24 text-[var(--reader-muted)]" role="status">
              <Spinner />
              <span className="text-sm">{t("reader.loading")}</span>
            </div>
          ) : mode === "layout" && pdfDoc ? (
            <div className="-mx-3 flex flex-col items-center">
              <PdfLayoutPage pdf={pdfDoc} pageNumber={sectionIndex + 1} width={contentWidth} zoom={zoom} onWord={onLayoutWord} onSelectionText={onLayoutSelection} />
            </div>
          ) : !section.hasText ? (
            <EmptyState
              icon={<FileText />}
              title={t("reader.noText")}
              action={isPdf ? <Button onClick={() => switchMode("layout")}>{t("reader.layoutMode")}</Button> : undefined}
            />
          ) : (
            <article
              lang="en"
              className={cn("reader-text select-text", prefs.font === "serif" ? "font-serif" : "font-sans", phraseMode && "cursor-crosshair")}
              style={{ fontSize: `${prefs.fontSize}px`, lineHeight: prefs.lineHeight }}
              onClick={onTextClick}
              onPointerUp={onTextPointerUp}
              data-testid="reader-text"
            >
              <TextSection blocks={section.blocks} matcher={matcher} matcherVersion={vocabIndex?.length ?? 0} active={request ? active : null} anchor={anchor} />
            </article>
          )}

          {doc && section && (
            <div className="mt-10 flex justify-center">
              {atEnd ? (
                <p className="text-sm text-[var(--reader-muted)]">{t("reader.endOfBook")}</p>
              ) : (
                <Button variant="outline" size="lg" onClick={() => goToSection(sectionIndex + 1)}>
                  {t("reader.next")} <ChevronRight className="rtl:rotate-180" />
                </Button>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Bottom bar */}
      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-black/5 bg-[var(--reader-bg)]/92 pb-safe backdrop-blur dark:border-white/5">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-2 px-2">
          <Button variant="ghost" size="icon" aria-label={t("reader.previous")} disabled={!doc || sectionIndex === 0} onClick={() => goToSection(sectionIndex - 1)}>
            <ChevronLeft className="rtl:rotate-180" />
          </Button>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="h-1 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="flex justify-between text-[11px] tabular-nums text-[var(--reader-muted)]">
              <span>{sectionLabel}</span>
              <span data-testid="reader-progress">{Math.round(progress * 100)}%</span>
            </div>
          </div>
          {isPdf && mode === "layout" && (
            <>
              <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}><Minus /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.2).toFixed(1)))}><Plus /></Button>
            </>
          )}
          <Button variant="ghost" size="icon" aria-label={t("reader.next")} disabled={!doc || atEnd} onClick={() => goToSection(sectionIndex + 1)}>
            <ChevronRight className="rtl:rotate-180" />
          </Button>
        </div>
      </footer>

      {/* Floating "Translate" for native selections */}
      {selectionHit && !request && (
        <Button
          size="sm"
          className="fixed z-50 -translate-x-1/2 shadow-lg"
          style={{ top: Math.min(selectionHit.top, window.innerHeight - 140), left: Math.min(Math.max(selectionHit.left, 70), window.innerWidth - 70) }}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setRequest(selectionHit.request);
            setSelectionHit(null);
            window.getSelection()?.removeAllRanges();
          }}
          data-testid="translate-selection"
        >
          <Languages /> {t("reader.translateSelection")}
        </Button>
      )}

      {request && (
        <TranslationPanel
          request={request}
          bookId={book?.id}
          savedVocabularyId={request.vocabId}
          savedSense={request.vocabId ? vocabIndex?.find((v) => v.id === request.vocabId)?.translation_he : undefined}
          onClose={() => {
            setRequest(null);
            setActive(null);
          }}
        />
      )}

      {/* Contents */}
      <Dialog open={dialog === "toc"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent side="right" closeLabel={t("common.close")}>
          <DialogHeader><DialogTitle>{t("reader.contents")}</DialogTitle></DialogHeader>
          {isPdf && doc && (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const value = Number(new FormData(e.currentTarget).get("page"));
                if (value >= 1) {
                  goToSection(value - 1);
                  setDialog(null);
                }
              }}
            >
              <div className="flex-1 space-y-1">
                <Label htmlFor="goto-page">{t("reader.goToPage")}</Label>
                <Input id="goto-page" name="page" type="number" min={1} max={doc.sectionCount} inputMode="numeric" defaultValue={sectionIndex + 1} />
              </div>
              <Button type="submit">{t("common.continue")}</Button>
            </form>
          )}
          <ul className="-mx-2 space-y-0.5">
            {(doc?.toc.length ? doc.toc : Array.from({ length: isPdf ? 0 : doc?.sectionCount ?? 0 }, (_, i) => ({ title: `${i + 1}`, section: i, level: 1 }))).map((entry, i) => (
              <li key={`${entry.section}-${i}`}>
                <button
                  type="button"
                  onClick={() => {
                    goToSection(entry.section);
                    setDialog(null);
                  }}
                  className={cn(
                    "w-full rounded-md px-2 py-2 text-start text-sm hover:bg-accent",
                    entry.section === sectionIndex && "bg-primary/10 font-semibold text-primary",
                  )}
                  style={{ paddingInlineStart: `${0.5 + (entry.level - 1) * 0.9}rem` }}
                  dir="auto"
                >
                  {entry.title}
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      {/* Bookmarks */}
      <Dialog open={dialog === "bookmarks"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent side="right" closeLabel={t("common.close")}>
          <DialogHeader><DialogTitle>{t("reader.bookmarks")}</DialogTitle></DialogHeader>
          <Button onClick={() => void addBookmark()} disabled={!section}><BookmarkPlus /> {t("reader.addBookmark")}</Button>
          {!bookmarksQuery.data?.length ? (
            <p className="text-sm text-muted-foreground">{t("reader.noBookmarks")}</p>
          ) : (
            <ul className="space-y-2">
              {bookmarksQuery.data.map((bm) => {
                const loc: ReaderLocation = parseLocation(bm.location) ?? { ...locateProgress(doc?.weights ?? [1], Number(bm.progress)), block: 0 };
                return (
                  <li key={bm.id} className="flex items-start gap-2 rounded-lg border p-2">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-start"
                      onClick={() => {
                        goToSection(loc.section, { block: loc.block, offset: loc.offset });
                        setDialog(null);
                      }}
                    >
                      <p className="text-sm font-medium" dir="auto">{bm.label ?? `${Math.round(Number(bm.progress) * 100)}%`}</p>
                      {bm.excerpt && <p className="line-clamp-2 text-xs text-muted-foreground" dir="auto">{bm.excerpt}</p>}
                    </button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("reader.removeBookmark")} onClick={() => void removeBookmark(bm.id)}><Trash2 /></Button>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      {/* Reading settings */}
      <Dialog open={dialog === "settings"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent side="bottom" closeLabel={t("common.close")}>
          <DialogHeader><DialogTitle>{t("reader.settings")}</DialogTitle></DialogHeader>
          {prefs && (
            <div className="space-y-5">
              {isPdf && !scanned && (
                <div className="space-y-2">
                  <SegmentedControl
                    className="w-full"
                    value={mode}
                    onChange={(v) => switchMode(v)}
                    options={[{ value: "text", label: t("reader.textMode") }, { value: "layout", label: t("reader.layoutMode") }]}
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="font-size">{t("reader.fontSize")}: {prefs.fontSize}px</Label>
                <input id="font-size" type="range" min={14} max={32} step={1} value={prefs.fontSize} onChange={(e) => updatePrefs({ fontSize: Number(e.target.value) })} className="w-full accent-[var(--primary)]" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="line-height">{t("reader.lineHeight")}: {prefs.lineHeight.toFixed(1)}</Label>
                <input id="line-height" type="range" min={1.3} max={2.4} step={0.1} value={prefs.lineHeight} onChange={(e) => updatePrefs({ lineHeight: Number(e.target.value) })} className="w-full accent-[var(--primary)]" />
              </div>
              <div className="space-y-2">
                <Label>{t("reader.theme")}</Label>
                <SegmentedControl
                  className="w-full"
                  value={prefs.theme}
                  onChange={(v) => updatePrefs({ theme: v })}
                  options={(["auto", "light", "sepia", "dark"] as const).map((v) => ({ value: v, label: t(`reader.themes.${v}`) }))}
                />
              </div>
              <div className="space-y-2">
                <Label>{t("reader.font")}</Label>
                <SegmentedControl
                  className="w-full"
                  value={prefs.font}
                  onChange={(v) => updatePrefs({ font: v })}
                  options={[{ value: "serif", label: <span className="font-serif">{t("reader.serif")}</span> }, { value: "sans", label: t("reader.sans") }]}
                />
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
