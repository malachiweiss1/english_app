import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { keepQuotedCorrections } = await import("@/lib/ai/chat");

const c = (original: string, corrected: string) => ({ original, corrected, explanation: "", category: "spelling" as const });

describe("chat corrections", () => {
  it("keeps only corrections that quote the learner's own words", () => {
    const message = "No, the book is vary nice!";
    expect(keepQuotedCorrections(message, [c("noVary", "No, very"), c("vary nice", "very nice"), c("Vary  nice", "very nice"), c("book", "book")]))
      .toEqual([c("vary nice", "very nice")]);
  });
});
