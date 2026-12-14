"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, BookPlus, CheckCircle2, Compass, MoreVertical, Pencil, Search, Trash2, Upload } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { deleteBook, uploadBook } from "@/lib/books";
import { queryKeys, requireUserId, useBooks, type BookWithProgress } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { cn, formatBytes } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, EmptyState, ErrorState, Progress, Skeleton, Spinner } from "@/components/ui/misc";
import { BookCover } from "./book-cover";
import { BookEditDialog } from "./book-edit-dialog";

type Stage = "processing" | "uploading" | "saving";

export function LibraryView() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: books, isLoading, error, refetch } = useBooks();
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<Stage | null>(null);
  const [editing, setEditing] = useState<BookWithProgress | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return books ?? [];
    return (books ?? []).filter((b) => b.title.toLowerCase().includes(q) || (b.author ?? "").toLowerCase().includes(q));
  }, [books, query]);

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      try {
        const userId = await requireUserId();
        const result = await uploadBook(file, userId, setStage);
        toast.success(t("library.uploaded", { title: result.title }));
        if (result.textStatus === "scanned") toast.warning(t("library.scanned"), { duration: 10000 });
        if (result.textStatus === "partial") toast.warning(t("library.partial"), { duration: 8000 });
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "too_large") toast.error(t("library.tooLarge"));
        else if (code === "unsupported") toast.error(t("library.unsupported"));
        else toast.error(t("library.uploadFailed", { message: (e as Error).message }));
      }
    }
    setStage(null);
    if (fileInput.current) fileInput.current.value = "";
    queryClient.invalidateQueries({ queryKey: queryKeys.books });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  }

  async function handleDelete(book: BookWithProgress) {
    if (!window.confirm(t("library.deleteConfirm", { title: book.title }))) return;
    try {
      await deleteBook(book);
      queryClient.invalidateQueries({ queryKey: queryKeys.books });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const busy = stage !== null;

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!busy) void handleFiles(e.dataTransfer.files);
      }}
    >
      <PageHeader
        title={t("library.title")}
        actions={
          <>
          <Button asChild variant="outline" data-testid="discover-books">
            <Link href="/library/discover"><Compass /><span className="hidden sm:inline">{t("catalog.browse")}</span></Link>
          </Button>
          <Button onClick={() => fileInput.current?.click()} disabled={busy} data-testid="upload-button">
            {busy ? <Spinner className="size-4" /> : <Upload />}
            <span className="hidden sm:inline">{busy ? t(`library.${stage}`) : t("library.upload")}</span>
          </Button>
          </>
        }
      />
      <input
        ref={fileInput}
        type="file"
        accept=".pdf,.epub,.txt,application/pdf,application/epub+zip,text/plain"
        multiple
        className="hidden"
        data-testid="upload-input"
        onChange={(e) => void handleFiles(e.target.files)}
      />

      {busy && (
        <div role="status" className="mb-4 flex items-center gap-3 rounded-lg border bg-accent/40 p-3 text-sm">
          <Spinner className="size-4 text-primary" />
          {t(`library.${stage}`)}
        </div>
      )}

      {(books?.length ?? 0) > 3 && (
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("library.search")} className="ps-9" type="search" aria-label={t("library.search")} />
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-[2/3]" />)}
        </div>
      ) : error ? (
        <ErrorState message={t("common.error")} onRetry={() => refetch()} retryLabel={t("common.retry")} />
      ) : !books?.length ? (
        <EmptyState
          icon={<BookPlus />}
          title={t("library.empty")}
          description={t("library.emptyHint")}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild><Link href="/library/discover"><Compass /> {t("catalog.browse")}</Link></Button>
              <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={busy}><Upload /> {t("library.upload")}</Button>
            </div>
          }
        />
      ) : !filtered.length ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t("library.noResults")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4" data-testid="book-list">
          {filtered.map((book) => {
            const progress = Number(book.reading_positions?.progress ?? 0);
            return (
              <li key={book.id} className="group relative flex flex-col">
                <Link href={`/read/${book.id}`} className="block rounded-md focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t("library.read")}: ${book.title}`}>
                  <BookCover title={book.title} author={book.author} coverPath={book.cover_path} className="transition-transform group-hover:-translate-y-0.5" />
                </Link>
                <div className="mt-2 flex items-start gap-1">
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug" dir="auto">{book.title}</p>
                    {book.author && <p className="truncate text-xs text-muted-foreground" dir="auto">{book.author}</p>}
                  </div>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={t("common.edit")}><MoreVertical /></Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content align="end" className="z-50 min-w-40 rounded-lg border bg-popover p-1 shadow-lg">
                        <DropdownMenu.Item onSelect={() => setEditing(book)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent">
                          <Pencil className="size-4" /> {t("common.edit")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelect={() => void handleDelete(book)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-destructive outline-none data-[highlighted]:bg-destructive/10">
                          <Trash2 className="size-4" /> {t("library.deleteBook")}
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <Progress value={progress * 100} className="h-1.5" indicatorClassName={cn(book.completed_at && "bg-success")} />
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{Math.round(progress * 100)}%</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <Badge variant="outline" className="uppercase">{book.format}</Badge>
                  {book.completed_at && <Badge variant="success"><CheckCircle2 className="size-3" /> {t("library.finished")}</Badge>}
                  {book.text_status !== "ok" && (
                    <Badge variant="warning" title={t(book.text_status === "scanned" ? "library.scanned" : "library.partial")}>
                      <AlertTriangle className="size-3" /> {book.text_status === "scanned" ? t("library.scannedBadge") : t("library.partialBadge")}
                    </Badge>
                  )}
                  <span className="sr-only">{formatBytes(book.file_size)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <BookEditDialog key={editing.id} book={editing} open onOpenChange={(o) => !o && setEditing(null)} />}
    </div>
  );
}
