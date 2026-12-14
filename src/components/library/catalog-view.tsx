"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, BookOpen, Check, Download, Search } from "lucide-react";
import { uploadBook } from "@/lib/books";
import { queryKeys, requireUserId, useBooks } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Skeleton, Spinner } from "@/components/ui/misc";

interface CatalogBook {
  id: number;
  title: string;
  authors: string[];
  cover: string | null;
  downloads: number;
}

interface CatalogPage {
  books: CatalogBook[];
  total: number;
  hasMore: boolean;
}

/** Gutenberg "bookshelf" topics (searched in subjects and bookshelves). */
const TOPICS = ["", "adventure", "detective", "love", "children", "science fiction", "short stories", "humor"] as const;

const normTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function CatalogView() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const books = useBooks();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState<(typeof TOPICS)[number]>("");
  const [adding, setAdding] = useState<number | null>(null);

  // Search as the user types, without a request per key press.
  useEffect(() => {
    const id = setTimeout(() => setQuery(input.trim()), 450);
    return () => clearTimeout(id);
  }, [input]);

  const catalog = useInfiniteQuery({
    queryKey: ["catalog", query, topic],
    initialPageParam: 1,
    staleTime: 10 * 60_000,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ q: query, page: String(pageParam) });
      if (topic) params.set("topic", topic);
      const res = await fetch(`/api/catalog/search?${params}`);
      if (!res.ok) throw new Error("catalog_unavailable");
      return (await res.json()) as CatalogPage;
    },
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length + 1 : undefined),
  });

  const mine = new Map((books.data ?? []).map((b) => [normTitle(b.title), b.id]));
  const results = catalog.data?.pages.flatMap((p) => p.books) ?? [];

  async function add(book: CatalogBook) {
    if (adding !== null) return;
    setAdding(book.id);
    try {
      const res = await fetch(`/api/catalog/download?id=${book.id}`);
      if (!res.ok) {
        const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
        throw new Error(code === "too_large" ? t("catalog.tooLarge") : t("catalog.downloadFailed"));
      }
      const blob = await res.blob();
      const file = new File([blob], `${book.title.slice(0, 80)}.epub`, { type: "application/epub+zip" });
      const userId = await requireUserId();
      const result = await uploadBook(file, userId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.books });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      toast.success(t("library.uploaded", { title: result.title }), {
        action: { label: t("catalog.readNow"), onClick: () => router.push(`/read/${result.id}`) },
      });
    } catch (e) {
      toast.error((e as Error).message || t("catalog.downloadFailed"));
    } finally {
      setAdding(null);
    }
  }

  return (
    <div>
      <PageHeader
        title={t("catalog.title")}
        subtitle={t("catalog.subtitle")}
        back={
          <Button asChild variant="ghost" size="icon" aria-label={t("common.back")}>
            <Link href="/library"><ArrowLeft className="rtl:rotate-180" /></Link>
          </Button>
        }
      />

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t("catalog.search")}
          aria-label={t("catalog.search")}
          className="ps-9"
          type="search"
          dir="auto"
          data-testid="catalog-search"
        />
      </div>

      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label={t("catalog.topics")}>
        {TOPICS.map((k) => (
          <button
            key={k || "popular"}
            type="button"
            role="radio"
            aria-checked={topic === k}
            onClick={() => setTopic(k)}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors",
              topic === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
            )}
          >
            {t(`catalog.topic.${k ? k.replace(" ", "_") : "popular"}`)}
          </button>
        ))}
      </div>

      {catalog.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}
        </div>
      ) : catalog.error ? (
        <ErrorState message={t("catalog.unavailable")} onRetry={() => catalog.refetch()} retryLabel={t("common.retry")} />
      ) : !results.length ? (
        <EmptyState icon={<Search />} title={t("catalog.noResults")} />
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2" data-testid="catalog-results">
            {results.map((book) => {
              const ownedId = mine.get(normTitle(book.title));
              return (
                <li key={book.id} className="flex gap-3 rounded-xl border bg-card p-3" data-testid="catalog-book">
                  <div className="flex h-24 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                    {book.cover ? (
                      // eslint-disable-next-line @next/next/no-img-element -- remote public-domain covers, no optimisation needed
                      <img src={book.cover} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
                    ) : (
                      <BookOpen className="size-6 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug" dir="ltr" lang="en">{book.title}</p>
                    {book.authors.length > 0 && <p className="truncate text-xs text-muted-foreground" dir="ltr">{book.authors.join(", ")}</p>}
                    <div className="mt-auto flex justify-end pt-2">
                      {ownedId ? (
                        <Button asChild size="sm" variant="secondary">
                          <Link href={`/read/${ownedId}`}><Check /> {t("catalog.inLibrary")}</Link>
                        </Button>
                      ) : (
                        <Button size="sm" onClick={() => void add(book)} disabled={adding !== null} data-testid="catalog-add">
                          {adding === book.id ? <Spinner className="size-4" /> : <Download />}
                          {adding === book.id ? t("catalog.adding") : t("catalog.add")}
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {catalog.hasNextPage && (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" onClick={() => void catalog.fetchNextPage()} disabled={catalog.isFetchingNextPage}>
                {catalog.isFetchingNextPage && <Spinner className="size-4" />}
                {t("catalog.more")}
              </Button>
            </div>
          )}
        </>
      )}
      <p className="mt-6 text-center text-xs text-muted-foreground">{t("catalog.credit")}</p>
    </div>
  );
}
