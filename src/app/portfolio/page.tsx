import type { Metadata } from "next";
import { PortfolioApp } from "@/features/portfolio/portfolio-app";

export const metadata: Metadata = {
  title: "Portfolio",
  // Private account data: keep it out of search engines.
  robots: { index: false, follow: false },
};

export default function PortfolioPage() {
  return <PortfolioApp />;
}
