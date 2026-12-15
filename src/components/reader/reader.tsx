"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  ArrowLeft, Bookmark, BookmarkPlus, CheckCheck, History, FileImage, FileText, Flag, Languages, List, Minus, Plus, Settings2, TextSelect, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import { getBookFile, openBookDocument } from "@/lib/books";
import { collectReadText } from "@/lib/books/passage";
import { CHARS_PER_WORD, wordsBetween } from "@/lib/books/words";
import { CHARS_PER_PAGE, fractionInSection, locateProgress, progressFor, type BookDocument, type Section } from "@/lib/books/types";
import { queryKeys, requireUserId, useSettings, useUpdateSettings, useVocabularyIndex } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { ActiveTimeCounter } from "@/lib/reader/active-time";
import { getDeviceId, parseLocation, pickLatestPosition, readLocalPosition, writeLocalPosition, type ReaderLocation, type StoredPosition } from "@/lib/reader/position";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { buildVocabularyMatcher } from "@/lib/text/lemma";
import { countWords } from "@/lib/text/tokenize";
import { addPassage, listPassages, passageAt, passageKeysBySection, removePassage, type Passage } from "@/lib/reader/translated-passages";
import { extractSentence } from "@/lib/text/sentence";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { ErrorState, SegmentedControl, Spinner } from "@/components/ui/misc";
import { PdfLayoutPage, type LayoutWordHit } from "./pdf-layout-page";
import { RecapDialog } from "./recap-dialog";
import { TextSection, type ActiveRange } from "./text-section";
import { TranslationPanel, type TranslationRequest } from "./translation-panel";

const HEARTBEAT_MS = 30_000;
const HEADER_PX = 56;
/** How long a press must last to mark "I read up to here". */
const LONG_PRESS_MS = 550;
const LONG_PRESS_SLOP_PX = 10;
/** Load the next/previous section when the reader is this close to an edge of the loaded content. */
const EDGE_PX = 1800;

type ReaderTheme = "auto" | "light" | "sepia" | "dark";
type ScrollWindow = { first: number; last: number; jump: number };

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
  /** The contiguous run of sections currently mounted in the long scroll. */
  const [win, setWin] = useState<ScrollWindow | null>(null);
  const [loaded, setLoaded] = useState<Record<number, Section>>({});
  /** The section at the top of the viewport (labels, contents highlight, bookmarks). */
  const [viewSection, setViewSection] = useState(0);
  /** The learner's explicit "read up to here" mark. Only this drives progress. */
  const [marker, setMarker] = useState<ReaderLocation | null>(null);
  /** range: the paragraph text it covers (text mode), so translated passages stay highlighted. */
  const [request, setRequest] = useState<(TranslationRequest & { vocabId?: string; range?: ActiveRange }) | null>(null);
  const [active, setActive] = useState<ActiveRange | null>(null);
  const [passages, setPassages] = useState<Passage[]>([]);
  const [passagesBook, setPassagesBook] = useState<string | null>(null);
  const passageKeys = useMemo(() => passageKeysBySection(passages), [passages]);
  const [anchor, setAnchor] = useState<ActiveRange | null>(null);
  const [phraseMode, setPhraseMode] = useState(false);
  const [selectionHit, setSelectionHit] = useState<{ request: TranslationRequest & { range?: ActiveRange }; top: number; left: number } | null>(null);
  const [dialog, setDialog] = useState<null | "toc" | "bookmarks" | "settings" | "recap">(null);
  /** On returning to a book, offer a recap of the pages before the mark. */
  const [recapOffer, setRecapOffer] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [contentWidth, setContentWidth] = useState(720);
  const [progress, setProgress] = useState(0);
  const [prefs, setPrefs] = useState<{ fontSize: number; lineHeight: number; theme: ReaderTheme; font: "serif" | "sans" } | null>(null);

  const pendingRestore = useRef<ReaderLocation | null>(null);
  const locationRef = useRef<ReaderLocation>({ section: 0, block: 0, offset: 0 });
  const progressRef = useRef(0);
  const modeRef = useRef<"text" | "layout">("text");
  const winRef = useRef<ScrollWindow | null>(null);
  const loadedRef = useRef<Record<number, Section>>({});
  const extending = useRef(false);
  /** The paragraph at the top of the view and its position in the document (not the viewport). */
  const scrollAnchor = useRef<{ el: Element; docTop: number } | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const sessionId = useMemo(() => crypto.randomUUID(), []);
  const counter = useRef<ActiveTimeCounter | null>(null);
  const maxPage = useRef<number | null>(null);
  const pendingPages = useRef(0);
  /** Furthest mark of this visit; only moving past it counts towards the daily words goal. */
  const reach = useRef<{ location: ReaderLocation; progress: number } | null>(null);
  const pendingWords = useRef(0);
  const flushRef = useRef<(() => Promise<void>) | null>(null);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const suppressClick = useRef(false);
  /** Time of the reader's own scroll adjustments, which must not cancel a long press. */
  const selfScrollAt = useRef(0);
  /** After a jump, keep the target on screen for a moment (iOS momentum or late layout can pull it away). */
  const pin = useRef<{ location: ReaderLocation; until: number } | null>(null);

  winRef.current = win;
  loadedRef.current = loaded;

  const pdfDoc = (doc as (BookDocument & { pdf?: import("pdfjs-dist").PDFDocumentProxy }) | null)?.pdf;
  // Every mounted section has its text (layout mode draws straight from the PDF).
  const indices = win ? Array.from({ length: win.last - win.first + 1 }, (_, i) => win.first + i) : [];
  // Translated passages of this book, kept on the device (render-phase load).
  if (book && passagesBook !== book.id && typeof window !== "undefined") {
    setPassagesBook(book.id);
    setPassages(listPassages(book.id));
  }
  const ready = !!(doc && win && prefs && (mode === "layout" ? pdfDoc : indices.every((i) => loaded[i])));

  // Initialise reader preferences from the synced settings (render-phase update, runs once).
  if (settings && !prefs) {
    setPrefs({
      fontSize: settings.reader_font_size,
      lineHeight: Number(settings.reader_line_height),
      theme: settings.reader_theme as ReaderTheme,
      font: settings.reader_font_family as "serif" | "sans",
    });
  }

  // ---------------------------------------------------------------- sections
  /** Loads a section's text (layout mode renders straight from the PDF and needs none). */
  const ensureSection = useCallback(async (d: BookDocument, index: number) => {
    if (modeRef.current === "layout" || loadedRef.current[index]) return;
    const section = await d.getSection(index);
    loadedRef.current = { ...loadedRef.current, [index]: section };
    setLoaded(loadedRef.current);
  }, []);

  const maxWindow = useCallback(() => {
    if (modeRef.current === "layout") return 6;
    return doc?.format === "pdf" ? 14 : 6;
  }, [doc]);

  /** Opens the long scroll at a location (initial open, contents, bookmarks, "go to my mark"). */
  const jumpTo = useCallback(async (location: ReaderLocation, d: BookDocument | null = doc) => {
    if (!d) return;
    const target = Math.min(Math.max(0, location.section), d.sectionCount - 1);
    setRequest(null);
    setActive(null);
    setAnchor(null);
    setSelectionHit(null);
    extending.current = true;
    try {
      await ensureSection(d, target);
    } catch (error) {
      setLoadError((error as Error).message);
      return;
    } finally {
      extending.current = false;
    }
    pendingRestore.current = { ...location, section: target };
    setViewSection(target);
    // Already on the page: just scroll there instead of rebuilding the scroll around it.
    setWin((w) => w && target >= w.first && target <= w.last
      ? { ...w, jump: w.jump + 1 }
      : { first: target, last: target, jump: (w?.jump ?? 0) + 1 });
  }, [doc, ensureSection]);

  /** Grows the window towards whichever edge of the loaded content the reader is near. */
  const checkEdges = useCallback(async () => {
    const w = winRef.current;
    if (!doc || !w || extending.current || pendingRestore.current) return;
    const below = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
    const contentTop = (contentRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
    const above = window.scrollY - contentTop;
    const max = maxWindow();
    let next: ScrollWindow | null = null;
    let load: number | null = null;
    if (below < EDGE_PX && w.last < doc.sectionCount - 1) {
      load = w.last + 1;
      next = { first: Math.max(w.first, load - max + 1), last: load, jump: w.jump };
    } else if (above < EDGE_PX && w.first > 0) {
      load = w.first - 1;
      next = { first: load, last: Math.min(w.last, load + max - 1), jump: w.jump };
    }
    if (!next || load === null) return;
    extending.current = true;
    try {
      await ensureSection(doc, load);
      if (winRef.current?.jump === w.jump) setWin(next);
    } catch {
      // A broken section stops the scroll there; the rest of the book stays reachable via contents.
    } finally {
      extending.current = false;
    }
  }, [doc, ensureSection, maxWindow]);

  /** Remembers the element at the top of the viewport so content changes above it never move the text. */
  const updateScrollAnchor = useCallback(() => {
    const root = contentRef.current;
    if (!root) return;
    const sections = root.querySelectorAll<HTMLElement>("[data-section]");
    const sectionEl = Array.from(sections).find((el) => el.getBoundingClientRect().bottom > HEADER_PX) ?? sections[sections.length - 1];
    if (!sectionEl) return;
    // First paragraph whose bottom is below the header (binary search: sections can be long).
    const blocks = sectionEl.querySelectorAll("[data-block]");
    let lo = 0;
    let hi = blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid].getBoundingClientRect().bottom > HEADER_PX) hi = mid;
      else lo = mid + 1;
    }
    const el = blocks[lo] ?? sectionEl;
    scrollAnchor.current = { el, docTop: el.getBoundingClientRect().top + window.scrollY };
    setViewSection(Number(sectionEl.dataset.section));
  }, []);

  /** The element a location points at: the marked word, its paragraph, or the section/page. */
  const targetOf = useCallback((location: ReaderLocation) => {
    const sectionEl = contentRef.current?.querySelector<HTMLElement>(`[data-section="${location.section}"]`);
    if (!sectionEl) return null;
    if (modeRef.current === "text") {
      const word = location.char !== undefined ? sectionEl.querySelector<HTMLElement>(`[data-block="${location.block}"] [data-s="${location.char}"]`) : null;
      if (word) return { el: word, kind: "word" as const };
      const block = location.block > 0 ? sectionEl.querySelector<HTMLElement>(`[data-block="${location.block}"]`) : null;
      if (block) return { el: block, kind: "block" as const };
    }
    return { el: sectionEl, kind: "section" as const };
  }, []);

  const scrollToLocation = useCallback((location: ReaderLocation): boolean => {
    const target = targetOf(location);
    if (!target) return false;
    // Stop any momentum scroll first, or iOS Safari carries on from the old position after the jump.
    const html = document.documentElement;
    html.style.overflow = "hidden";
    const { el, kind } = target;
    const rect = el.getBoundingClientRect();
    let y = rect.top + window.scrollY - HEADER_PX - 8;
    if (kind === "word") y = rect.top + window.scrollY - window.innerHeight / 2 + rect.height / 2;
    else if (kind === "section" && modeRef.current === "layout") y += Math.max(0, location.offset * el.offsetHeight - window.innerHeight / 3);
    selfScrollAt.current = performance.now();
    window.scrollTo(0, Math.max(0, y));
    html.style.overflow = "";
    return true;
  }, [targetOf]);

  /** True while a recent jump is being held on screen (and re-applies it if something moved it). */
  const holdPin = useCallback((): boolean => {
    const p = pin.current;
    if (!p) return false;
    if (Date.now() > p.until) {
      pin.current = null;
      return false;
    }
    const target = targetOf(p.location);
    if (!target) return false;
    const rect = target.el.getBoundingClientRect();
    const visible = target.kind === "word"
      ? rect.top >= HEADER_PX && rect.bottom <= window.innerHeight - 56
      : rect.bottom > HEADER_PX && rect.top < window.innerHeight - 56;
    if (!visible) scrollToLocation(p.location);
    return true;
  }, [targetOf, scrollToLocation]);

  // Any input of the reader's own ends the hold immediately.
  useEffect(() => {
    const release = () => {
      pin.current = null;
    };
    const events = ["touchstart", "wheel", "keydown"] as const;
    for (const e of events) window.addEventListener(e, release, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, release);
    };
  }, []);

  const keepScrollAnchor = useCallback(() => {
    const a = scrollAnchor.current;
    if (!a || !a.el.isConnected) return;
    // Compare document positions, so scrolling since the anchor was measured (iOS reports scroll
    // events late during momentum) is never mistaken for a layout shift and "corrected" back.
    const docTop = a.el.getBoundingClientRect().top + window.scrollY;
    const delta = docTop - a.docTop;
    if (Math.abs(delta) < 1) return;
    a.docTop = docTop;
    selfScrollAt.current = performance.now();
    window.scrollBy(0, delta);
  }, []);

  // The reader restores its own position (the mark); the browser's scroll restoration would fight it.
  useEffect(() => {
    const previous = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = previous;
    };
  }, []);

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
        start.section = Math.min(Math.max(0, start.section), opened.sectionCount - 1);
        locationRef.current = start;
        progressRef.current = latest?.progress ?? 0;
        setProgress(latest?.progress ?? 0);
        setMarker(latest ? start : null);
        setRecapOffer(Boolean(latest && (latest.progress ?? 0) > 0));
        modeRef.current = startMode;
        setMode(startMode);
        setDoc(opened);
        await jumpTo(start, opened);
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

  // After every window change: restore a jump target, or keep the text under the reader's eyes still.
  useLayoutEffect(() => {
    if (!win) return;
    const restore = pendingRestore.current;
    if (restore) {
      // Content not rendered yet (settings still loading): try again on the next render.
      if (!scrollToLocation(restore)) return;
      pendingRestore.current = null;
      pin.current = { location: restore, until: Date.now() + 1500 };
      updateScrollAnchor();
    } else if (!holdPin()) {
      keepScrollAnchor();
    } else {
      updateScrollAnchor();
    }
    const frame = requestAnimationFrame(() => void checkEdges());
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win, ready, mode]);

  // Content above the viewport can change height (pages rendering, fonts): keep the anchor still.
  useEffect(() => {
    const root = contentRef.current;
    if (!root || !doc) return;
    const observer = new ResizeObserver(() => {
      if (holdPin()) updateScrollAnchor();
      else keepScrollAnchor();
      void checkEdges();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [doc, keepScrollAnchor, checkEdges, holdPin, updateScrollAnchor]);

  useEffect(() => {
    if (!doc) return;
    let frame = 0;
    const onScroll = () => {
      // Only the reader's own scrolling cancels a long press, not content loading above.
      if (performance.now() - selfScrollAt.current > 150) cancelPress();
      holdPin();
      updateScrollAnchor();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void checkEdges());
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [doc, checkEdges, updateScrollAnchor, holdPin]);

  // ---------------------------------------------------------------- position persistence
  const pageOf = useCallback((location: ReaderLocation, p: number): number => {
    if (!doc || !book) return 0;
    if (doc.format === "pdf") return location.section;
    return Math.floor((p * Number(book.total_chars ?? 0)) / CHARS_PER_PAGE);
  }, [doc, book]);

  const saveRemote = useCallback(async () => {
    if (!book) return;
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

  /** Saves the "read up to here" mark: the only thing that moves the reading position and progress. */
  const saveMark = useCallback((location: ReaderLocation) => {
    if (!doc || !book) return;
    if (maxPage.current === null) maxPage.current = pageOf(locationRef.current, progressRef.current);
    if (reach.current === null) reach.current = { location: locationRef.current, progress: progressRef.current };
    const p = progressFor(doc.weights, location.section, location.offset);
    // Words the mark moved past: counted exactly from the loaded text, else estimated from progress.
    const from = reach.current;
    const exact = wordsBetween(from.location, location, (s) => loadedRef.current[s]?.blocks);
    const words = exact ?? (p > from.progress ? Math.round(((p - from.progress) * Number(book.total_chars ?? 0)) / CHARS_PER_WORD) : 0);
    if (words > 0) {
      pendingWords.current += words;
      reach.current = { location, progress: p };
      void flushRef.current?.();
    }
    locationRef.current = location;
    progressRef.current = p;
    setProgress(p);
    setMarker(location);
    writeLocalPosition(book.id, { location, progress: p, mode: modeRef.current, updatedAt: new Date().toISOString() });
    // Pages count towards the daily goal only when the mark moves forward.
    const page = pageOf(location, p);
    if (page > maxPage.current) {
      pendingPages.current += page - maxPage.current;
      maxPage.current = page;
    }
    void saveRemote();
  }, [doc, book, pageOf, saveRemote]);

  // ---------------------------------------------------------------- active reading time
  useEffect(() => {
    if (!book) return;
    const c = new ActiveTimeCounter(Date.now(), { visible: document.visibilityState === "visible", focused: document.hasFocus() });
    counter.current = c;
    const interact = () => c.interact(Date.now());
    const onVisibility = () => {
      c.setVisible(document.visibilityState === "visible", Date.now());
      if (document.visibilityState === "hidden") void flush();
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
      const words = pendingWords.current;
      if (seconds <= 0 && pages <= 0 && words <= 0) return;
      inFlight = true;
      pendingPages.current = 0;
      pendingWords.current = 0;
      try {
        if (words > 0) {
          const { error } = await supabase.rpc("record_words_read", { p_book_id: book!.id, p_words: words });
          if (error) throw error;
          queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
        }
        if (seconds <= 0 && pages <= 0) return;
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
    flushRef.current = flush;
    const interval = setInterval(() => void flush(), HEARTBEAT_MS);
    return () => {
      flushRef.current = null;
      clearInterval(interval);
      void flush();
      for (const e of events) window.removeEventListener(e, interact);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [book, sessionId, supabase, queryClient]);

  useEffect(() => {
    if (!recapOffer) return;
    const timer = setTimeout(() => setRecapOffer(false), 20_000);
    return () => clearTimeout(timer);
  }, [recapOffer]);

  function openRecap() {
    setRecapOffer(false);
    setDialog("recap");
  }

  // Refresh lists when leaving the reader.
  useEffect(() => () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.books });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  }, [queryClient]);

  useEffect(() => {
    const measure = () => setContentWidth(Math.min(contentRef.current?.clientWidth ?? 720, 1000));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [doc, mode]);

  /** Where the reader is looking now (for bookmarks and mode switches). */
  function viewLocation(): ReaderLocation {
    const el = scrollAnchor.current?.el;
    const sectionEl = el?.closest<HTMLElement>("[data-section]");
    const section = sectionEl ? Number(sectionEl.dataset.section) : viewSection;
    const block = el?.hasAttribute("data-block") ? Number(el.getAttribute("data-block")) : 0;
    const blocks = loaded[section]?.blocks;
    return { section, block, offset: blocks ? fractionInSection(blocks, block) : 0 };
  }

  function switchMode(next: "text" | "layout") {
    const at = viewLocation();
    modeRef.current = next;
    setMode(next);
    setDialog(null);
    void jumpTo({ section: at.section, block: next === "text" ? at.block : 0, offset: at.offset });
  }

  // ---------------------------------------------------------------- long press: "I read up to here"
  function cancelPress() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }

  function markAt(target: Element, clientY: number) {
    const sectionEl = target.closest<HTMLElement>("[data-section]");
    if (!sectionEl) return;
    const sectionIndex = Number(sectionEl.dataset.section);
    let location: ReaderLocation;
    if (modeRef.current === "layout") {
      const rect = sectionEl.getBoundingClientRect();
      location = { section: sectionIndex, block: 0, offset: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)) };
    } else {
      const span = target.closest<HTMLElement>(".w");
      const blocks = loaded[sectionIndex]?.blocks;
      if (!span || !blocks) return;
      const block = Number(span.dataset.b);
      const char = Number(span.dataset.s);
      location = { section: sectionIndex, block, char, offset: fractionInSection(blocks, block, Number(span.dataset.e)) };
    }
    suppressClick.current = true;
    window.getSelection()?.removeAllRanges();
    setRequest(null);
    setActive(null);
    setAnchor(null);
    setSelectionHit(null);
    navigator.vibrate?.(15);
    setRecapOffer(false);
    saveMark(location);
    toast.success(t("reader.markedHere"), { id: "reader-mark", duration: 1800 });
  }

  function onPressStart(event: React.PointerEvent) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    cancelPress();
    const target = event.target as Element;
    const { clientX: x, clientY: y } = event;
    press.current = { x, y, timer: setTimeout(() => { press.current = null; markAt(target, y); }, LONG_PRESS_MS) };
  }

  function onPressMove(event: React.PointerEvent) {
    const p = press.current;
    if (p && Math.hypot(event.clientX - p.x, event.clientY - p.y) > LONG_PRESS_SLOP_PX) cancelPress();
  }

  function onPressEnd() {
    cancelPress();
    // The click that follows a long press must not also open the translation.
    if (suppressClick.current) setTimeout(() => { suppressClick.current = false; }, 400);
  }

  function onClickCapture(event: React.MouseEvent) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.stopPropagation();
    event.preventDefault();
  }

  function markEnd() {
    if (!doc) return;
    const last = doc.sectionCount - 1;
    const blocks = loaded[last]?.blocks ?? [];
    saveMark({ section: last, block: Math.max(0, blocks.length - 1), offset: 1 });
    toast.success(t("reader.finished"));
  }

  // ---------------------------------------------------------------- word interaction (text mode)
  const chapterLabelFor = useCallback((index: number) => {
    if (!doc) return undefined;
    const entry = [...doc.toc].reverse().find((e) => e.section <= index);
    if (doc.format === "pdf") return `${entry ? `${entry.title} · ` : ""}p. ${index + 1}`;
    return entry?.title ?? loaded[index]?.title;
  }, [doc, loaded]);
  const chapterLabel = chapterLabelFor(viewSection);

  function buildRequest(sectionIndex: number, blockIndex: number, start: number, end: number): TranslationRequest | null {
    const section = loaded[sectionIndex];
    const block = section?.blocks[blockIndex];
    if (!block) return null;
    const ctx = extractSentence(block.text, start, end);
    const prevBlock = section.blocks[blockIndex - 1];
    const before = ctx.before || (prevBlock ? prevBlock.text.slice(-220) : "");
    return {
      surface: block.text.slice(start, end),
      sentence: ctx.sentence,
      before,
      chapterLabel: chapterLabelFor(sectionIndex),
      location: { section: sectionIndex, block: blockIndex, offset: start },
    };
  }

  function onTextClick(event: React.MouseEvent) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;
    const span = (event.target as HTMLElement).closest<HTMLElement>(".w");
    const sectionEl = span?.closest<HTMLElement>("[data-section]");
    if (!span || !sectionEl) return;
    const sec = Number(sectionEl.dataset.section);
    const b = Number(span.dataset.b);
    const s = Number(span.dataset.s);
    const e = Number(span.dataset.e);
    setSelectionHit(null);

    if (phraseMode) {
      if (!anchor || anchor.block !== b || anchor.section !== sec) {
        setAnchor({ section: sec, block: b, start: s, end: e });
        setActive(null);
        return;
      }
      const start = Math.min(anchor.start, s);
      const end = Math.max(anchor.end, e);
      const req = buildRequest(sec, b, start, end);
      setAnchor(null);
      if (req) {
        const range = { section: sec, block: b, start, end };
        setActive(range);
        setRequest({ ...req, range });
      }
      return;
    }
    // A tap inside a translated passage reopens the whole passage (from memory, no AI call).
    const passage = passageAt(passages, sec, b, s);
    if (passage) {
      const req = buildRequest(sec, b, passage.start, passage.end);
      if (req) {
        setActive(passage);
        setRequest({ ...req, range: passage });
        return;
      }
    }
    const req = buildRequest(sec, b, s, e);
    if (req) {
      setActive({ section: sec, block: b, start: s, end: e });
      setRequest({ ...req, vocabId: span.dataset.v });
    }
  }

  function onTextPointerUp() {
    onPressEnd();
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !contentRef.current) return;
      const text = sel.toString().replace(/\s+/g, " ").trim();
      if (text.length < 2 || !/\p{L}/u.test(text)) return;
      const range = sel.getRangeAt(0);
      if (!contentRef.current.contains(range.commonAncestorContainer)) return;
      const startBlock = (range.startContainer.parentElement ?? (range.startContainer as HTMLElement)).closest<HTMLElement>("[data-block]");
      const endBlock = (range.endContainer.parentElement ?? (range.endContainer as HTMLElement)).closest<HTMLElement>("[data-block]");
      const sec = Number(startBlock?.closest<HTMLElement>("[data-section]")?.dataset.section ?? viewSection);
      let req: TranslationRequest & { range?: ActiveRange };
      if (startBlock && startBlock === endBlock) {
        const b = Number(startBlock.dataset.block);
        const pre = document.createRange();
        pre.setStart(startBlock, 0);
        pre.setEnd(range.startContainer, range.startOffset);
        const start = pre.toString().length;
        const end = start + range.toString().length;
        const built = buildRequest(sec, b, start, end);
        req = built ?? { surface: text, sentence: text };
        req.surface = req.surface.trim() || text;
        if (built) {
          // Trim the range to the selected words so the highlight matches them exactly.
          const raw = loaded[sec]?.blocks[b]?.text.slice(start, end) ?? "";
          const lead = raw.length - raw.trimStart().length;
          req.range = { section: sec, block: b, start: start + lead, end: start + lead + raw.trim().length };
        }
      } else {
        req = { surface: text.slice(0, 600), sentence: text.slice(0, 1200), chapterLabel: chapterLabelFor(sec), location: { section: sec } };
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

  function onLayoutWord(page: number, hit: LayoutWordHit) {
    setSelectionHit(null);
    setRequest({ surface: hit.surface, sentence: hit.sentence, before: hit.before, chapterLabel: chapterLabelFor(page), location: { section: page } });
  }

  function onLayoutSelection(page: number, hit: LayoutWordHit | null) {
    if (!hit) return setSelectionHit(null);
    setSelectionHit({
      request: { surface: hit.surface, sentence: hit.sentence, before: hit.before, chapterLabel: chapterLabelFor(page), location: { section: page } },
      top: hit.rect.bottom + 8,
      left: hit.rect.left + hit.rect.width / 2,
    });
  }

  function goTo(location: ReaderLocation) {
    setDialog(null);
    void jumpTo(location);
  }

  // ---------------------------------------------------------------- bookmarks
  async function addBookmark() {
    if (!book || !doc) return;
    const userId = await requireUserId();
    const at = viewLocation();
    const block = loaded[at.section]?.blocks[at.block];
    const { error } = await supabase.from("bookmarks").insert({
      user_id: userId,
      book_id: book.id,
      location: at as unknown as never,
      progress: Number(progressFor(doc.weights, at.section, at.offset).toFixed(5)),
      label: chapterLabelFor(at.section)?.slice(0, 200) ?? null,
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
  const atEnd = doc && win ? win.last >= doc.sectionCount - 1 : false;
  const sectionLabel = doc
    ? isPdf ? t("reader.page", { n: viewSection + 1, total: doc.sectionCount }) : t("reader.section", { n: viewSection + 1, total: doc.sectionCount })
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
          <Button variant="ghost" size="icon" aria-label={t("reader.recap")} title={t("reader.recap")} disabled={!marker} onClick={openRecap}><History /></Button>
          <Button variant="ghost" size="icon" aria-label={t("reader.contents")} onClick={() => setDialog("toc")}><List /></Button>
          <Button variant="ghost" size="icon" aria-label={t("reader.bookmarks")} onClick={() => setDialog("bookmarks")}><Bookmark /></Button>
          <Button variant="ghost" size="icon" aria-label={t("reader.settings")} onClick={() => setDialog("settings")}><Settings2 /></Button>
        </div>
      </header>

      {/* Content: the whole book as one long scroll, loaded a few sections at a time */}
      <main className="reader-scroll mx-auto max-w-3xl px-5 pb-36 pt-[calc(4.5rem+env(safe-area-inset-top))]">
        <div
          ref={contentRef}
          onPointerDown={onPressStart}
          onPointerMove={onPressMove}
          onPointerUp={onPressEnd}
          onPointerCancel={cancelPress}
          onPointerLeave={cancelPress}
          onClickCapture={onClickCapture}
          onContextMenu={(e) => {
            if (press.current || suppressClick.current) e.preventDefault();
          }}
        >
          {!ready ? (
            <div className="flex flex-col items-center gap-3 py-24 text-[var(--reader-muted)]" role="status">
              <Spinner />
              <span className="text-sm">{t("reader.loading")}</span>
            </div>
          ) : mode === "layout" && pdfDoc ? (
            <div className="reader-layout -mx-3 flex flex-col items-center gap-4">
              {win.first > 0 && <EdgeSpinner />}
              {indices.map((i) => (
                <section key={i} data-section={i} className="relative">
                  <PdfLayoutPage
                    pdf={pdfDoc}
                    pageNumber={i + 1}
                    width={contentWidth}
                    zoom={zoom}
                    onWord={(hit) => onLayoutWord(i, hit)}
                    onSelectionText={(hit) => onLayoutSelection(i, hit)}
                    markFraction={marker?.section === i ? marker.offset : undefined}
                  />
                </section>
              ))}
            </div>
          ) : (
            <article
              lang="en"
              className={cn("reader-text select-text", prefs.font === "serif" ? "font-serif" : "font-sans", phraseMode && "cursor-crosshair")}
              style={{ fontSize: `${prefs.fontSize}px`, lineHeight: prefs.lineHeight }}
              onClick={onTextClick}
              onPointerUp={onTextPointerUp}
              data-testid="reader-text"
            >
              {win.first > 0 && <EdgeSpinner />}
              {indices.map((i) => {
                const section = loaded[i];
                return (
                  <section key={i} data-section={i} className={cn(i > win.first && "mt-10 border-t border-black/10 pt-8 dark:border-white/10")}>
                    {isPdf && <p className="mb-3 text-center text-xs tabular-nums text-[var(--reader-muted)]" aria-hidden>{i + 1}</p>}
                    {section.hasText ? (
                      <TextSection
                        blocks={section.blocks}
                        matcher={matcher}
                        matcherVersion={vocabIndex?.length ?? 0}
                        active={request && active?.section === i ? active : null}
                        anchor={anchor?.section === i ? anchor : null}
                        marked={marker?.section === i && marker.char !== undefined ? { block: marker.block, char: marker.char } : null}
                        passages={passageKeys.get(i)}
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-[var(--reader-muted)]">
                        <FileText className="size-5" />
                        <p>{t("reader.noText")}</p>
                        {isPdf && <Button size="sm" variant="outline" onClick={() => switchMode("layout")}>{t("reader.layoutMode")}</Button>}
                      </div>
                    )}
                  </section>
                );
              })}
            </article>
          )}

          {ready && (
            <div className="mt-10 flex flex-col items-center gap-3 text-center">
              {atEnd ? (
                <>
                  <p className="text-sm text-[var(--reader-muted)]">{t("reader.endOfBook")}</p>
                  {progress < 0.999 && (
                    <Button variant="outline" onClick={markEnd}><CheckCheck /> {t("reader.finishBook")}</Button>
                  )}
                </>
              ) : (
                <EdgeSpinner />
              )}
            </div>
          )}
        </div>
      </main>

      {/* Bottom bar */}
      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-black/5 bg-[var(--reader-bg)]/92 pb-safe backdrop-blur dark:border-white/5">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-2 px-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="h-1 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="flex justify-between gap-2 text-[11px] tabular-nums text-[var(--reader-muted)]">
              <span className="truncate">{marker ? sectionLabel : t("reader.markHint")}</span>
              <span data-testid="reader-progress">{Math.round(progress * 100)}%</span>
            </div>
          </div>
          {isPdf && mode === "layout" && (
            <>
              <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}><Minus /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.2).toFixed(1)))}><Plus /></Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("reader.goToMark")}
            title={t("reader.goToMark")}
            disabled={!marker}
            onClick={() => marker && goTo(marker)}
          >
            <Flag className="text-yellow-500" />
          </Button>
        </div>
      </footer>

      {recapOffer && marker && !request && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 mx-auto flex w-[calc(100%-1.5rem)] max-w-xl items-center gap-2 rounded-xl border bg-popover p-2 ps-3 text-sm text-popover-foreground shadow-lg animate-in fade-in-0 slide-in-from-bottom-2" role="status">
          <History className="size-4 shrink-0 text-primary" />
          <span className="flex-1">{t("reader.recapPrompt")}</span>
          <Button size="sm" onClick={openRecap} data-testid="recap-offer">{t("reader.recapTitle")}</Button>
          <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={() => setRecapOffer(false)}><X /></Button>
        </div>
      )}

      {book && doc && marker && (
        <RecapDialog
          open={dialog === "recap"}
          onOpenChange={(o) => !o && setDialog(null)}
          bookId={book.id}
          markKey={`${marker.section}:${marker.block}:${marker.char ?? marker.offset.toFixed(4)}`}
          getPassage={() => collectReadText(doc, marker, 8000)}
        />
      )}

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
          highlighted={!!request.range && !!passageAt(passages, request.range.section, request.range.block, request.range.start)}
          onTranslated={() => {
            // Phrases and sentences stay highlighted, like saved words.
            const r = request.range;
            if (book && r && countWords(request.surface) > 1 && !passages.some((p) => p.section === r.section && p.block === r.block && p.start === r.start && p.end === r.end)) {
              setPassages(addPassage(book.id, r));
            }
          }}
          onRemoveHighlight={() => {
            if (book && request.range) setPassages(removePassage(book.id, request.range));
          }}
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
                if (value >= 1) goTo({ section: Math.min(value, doc.sectionCount) - 1, block: 0, offset: 0 });
              }}
            >
              <div className="flex-1 space-y-1">
                <Label htmlFor="goto-page">{t("reader.goToPage")}</Label>
                <Input id="goto-page" name="page" type="number" min={1} max={doc.sectionCount} inputMode="numeric" defaultValue={viewSection + 1} />
              </div>
              <Button type="submit">{t("common.continue")}</Button>
            </form>
          )}
          <ul className="-mx-2 space-y-0.5">
            {(doc?.toc.length ? doc.toc : Array.from({ length: isPdf ? 0 : doc?.sectionCount ?? 0 }, (_, i) => ({ title: `${i + 1}`, section: i, level: 1 }))).map((entry, i) => (
              <li key={`${entry.section}-${i}`}>
                <button
                  type="button"
                  onClick={() => goTo({ section: entry.section, block: 0, offset: 0 })}
                  className={cn(
                    "w-full rounded-md px-2 py-2 text-start text-sm hover:bg-accent",
                    entry.section === viewSection && "bg-primary/10 font-semibold text-primary",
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
          <Button onClick={() => void addBookmark()} disabled={!ready}><BookmarkPlus /> {t("reader.addBookmark")}</Button>
          {!bookmarksQuery.data?.length ? (
            <p className="text-sm text-muted-foreground">{t("reader.noBookmarks")}</p>
          ) : (
            <ul className="space-y-2">
              {bookmarksQuery.data.map((bm) => {
                const loc: ReaderLocation = parseLocation(bm.location) ?? { ...locateProgress(doc?.weights ?? [1], Number(bm.progress)), block: 0 };
                return (
                  <li key={bm.id} className="flex items-start gap-2 rounded-lg border p-2">
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => goTo({ section: loc.section, block: loc.block, offset: loc.offset })}>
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

function EdgeSpinner() {
  return (
    <div className="flex justify-center py-6 text-[var(--reader-muted)]" aria-hidden>
      <Spinner />
    </div>
  );
}
