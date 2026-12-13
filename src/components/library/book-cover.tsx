"use client";

import { useSignedUrl } from "@/lib/data/hooks";
import { cn } from "@/lib/utils";

const GRADIENTS = [
  "from-indigo-500 to-violet-600", "from-emerald-500 to-teal-600", "from-amber-500 to-orange-600",
  "from-rose-500 to-pink-600", "from-sky-500 to-blue-600", "from-fuchsia-500 to-purple-600",
];

function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function BookCover({ title, author, coverPath, className }: { title: string; author?: string | null; coverPath?: string | null; className?: string }) {
  const { data: url } = useSignedUrl(coverPath);
  if (coverPath && url) {
    return (
      // Signed private URLs cannot go through next/image optimisation.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" className={cn("aspect-[2/3] w-full rounded-md object-cover shadow-md", className)} loading="lazy" />
    );
  }
  return (
    <div
      aria-hidden
      className={cn(
        "flex aspect-[2/3] w-full flex-col justify-between overflow-hidden rounded-md bg-gradient-to-br p-2 text-white shadow-md",
        GRADIENTS[hash(title) % GRADIENTS.length],
        className,
      )}
    >
      <span className="line-clamp-4 font-serif text-[0.8rem] font-bold leading-tight" dir="auto">{title}</span>
      {author && <span className="line-clamp-2 text-[0.65rem] opacity-85" dir="auto">{author}</span>}
    </div>
  );
}
