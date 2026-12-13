import type { Metadata } from "next";
import { ChatView } from "@/components/practice/chat-view";

export const metadata: Metadata = { title: "Conversation" };

export default function ChatPage() {
  return <ChatView />;
}
