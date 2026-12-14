import type { Metadata } from "next";
import { SentencePairsView } from "@/components/practice/sentence-pairs-view";

export const metadata: Metadata = { title: "Which sentence is correct?" };

export default function ChooseCorrectPage() {
  return <SentencePairsView />;
}
