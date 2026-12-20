import { Suspense } from "react";
import type { Metadata } from "next";
import { DailyReading } from "@/components/daily/daily-reading";
import { Skeleton } from "@/components/ui/misc";

export const metadata: Metadata = { title: "Today’s reading" };

export default function DailyPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <DailyReading />
    </Suspense>
  );
}
