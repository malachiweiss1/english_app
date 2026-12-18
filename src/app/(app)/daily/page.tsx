import type { Metadata } from "next";
import { DailyReading } from "@/components/daily/daily-reading";

export const metadata: Metadata = { title: "Today’s reading" };

export default function DailyPage() {
  return <DailyReading />;
}
