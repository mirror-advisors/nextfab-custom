import type { Metadata } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import { Suspense } from "react";
import RouteProgress from "@/components/motion/RouteProgress";
import "./globals.css";

// Barlow is the closest open-licence match to NextFab's FF DIN.
const din = Barlow({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700"], variable: "--font-din" });
const display = Barlow_Condensed({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-display-face" });

export const metadata: Metadata = {
  title: "Makerspace Philadelphia, PA | Community Workshop | NextFab",
  description: "NextFab is a collaborative makerspace for professional makers in Philadelphia.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The inline script below adds "nf-js" to <html> before React loads; that difference is expected.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Marks that JavaScript runs, so scroll-reveal content is only hidden when it can be revealed. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('nf-js')" }} />
      </head>
      <body className={`${din.variable} ${display.variable} antialiased`}>
        <Suspense fallback={null}><RouteProgress /></Suspense>
        {children}
      </body>
    </html>
  );
}
