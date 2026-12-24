import React from "react";
import type { Metadata } from "next";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import LiveNews from "@/components/live/LiveNews";
import { getLiveFeed } from "@/lib/live-resolver";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Live Hindi News · 24x7 Channels | TOTT",
  description:
    "Watch 50 Hindi live news channels on TOTT — national, regional and business news streams, embedded directly with no buffering.",
};

export default async function LiveNewsPage() {
  const feed = await getLiveFeed(0);

  return (
    <main className="min-h-screen pb-20 bg-[var(--background)]">
      <Header />
      <LiveNews initial={feed} variant="page" />
      <Footer />
    </main>
  );
}
