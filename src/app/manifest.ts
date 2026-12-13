import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "English Journey",
    short_name: "English Journey",
    description: "Read real books, learn the words, and practise English with spaced repetition and AI exercises.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0b0b14",
    theme_color: "#4f46e5",
    categories: ["education", "books"],
    lang: "en",
    dir: "auto",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Library", url: "/library" },
      { name: "Flashcards", url: "/vocabulary/review" },
      { name: "Practice", url: "/practice" },
    ],
  };
}
