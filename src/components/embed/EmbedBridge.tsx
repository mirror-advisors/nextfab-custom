"use client";
import { useEffect, useRef } from "react";
import { startEmbedBridge } from "@/lib/embed-client";

/** Wraps an embedded page and keeps the parent's iframe sized to it. */
export default function EmbedBridge({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => startEmbedBridge(ref.current!), []);
  // display:flow-root keeps children's margins inside, so the measured height is exact.
  return <div ref={ref} style={{ display: "flow-root" }}>{children}</div>;
}
