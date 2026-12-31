import type { Metadata } from "next";
import { ConversationView } from "@/components/practice/conversation-view";

export const metadata: Metadata = { title: "Voice conversation" };

export default function ConversationPage() {
  return <ConversationView />;
}
