import type { Metadata } from "next";
import { CatalogView } from "@/components/library/catalog-view";

export const metadata: Metadata = { title: "Discover books" };

export default function DiscoverPage() {
  return <CatalogView />;
}
