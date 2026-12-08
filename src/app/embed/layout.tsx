import type { Metadata } from "next";
import EmbedBridge from "@/components/embed/EmbedBridge";

// Pages shown inside an iframe on NextFab's WordPress site (see public/embed.js).
// No site header, hero or footer: the WordPress page already has its own.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* Blend into the host page. No overflow:hidden here: a plain iframe without embed.js
          keeps a fixed height and must still scroll. */}
      <style>{`html,body{background:transparent}html{scroll-behavior:auto}`}</style>
      <EmbedBridge>{children}</EmbedBridge>
    </>
  );
}
