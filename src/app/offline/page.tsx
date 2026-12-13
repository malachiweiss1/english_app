import type { Metadata } from "next";
import Link from "next/link";
import { WifiOff } from "lucide-react";

export const metadata: Metadata = { title: "Offline" };

/** Static fallback served by the service worker when a page is not cached and the network is down. */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <WifiOff className="size-12 text-muted-foreground" aria-hidden="true" />
      <h1 className="text-2xl font-bold">You are offline</h1>
      <p className="max-w-sm text-muted-foreground">
        Pages you opened before and books you already downloaded can still be read. Reviews and AI features need a connection.
      </p>
      <p dir="rtl" lang="he" className="max-w-sm text-muted-foreground">אין חיבור לאינטרנט. ספרים שכבר נפתחו עדיין זמינים לקריאה.</p>
      <Link href="/" className="rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground">Try again</Link>
    </main>
  );
}
