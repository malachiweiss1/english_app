import type { Metadata } from "next";
import { ReviewSession } from "@/components/vocabulary/review-session";

export const metadata: Metadata = { title: "Flashcards" };

export default function ReviewPage() {
  return <ReviewSession />;
}
