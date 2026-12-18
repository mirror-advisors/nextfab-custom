"use client";
import { useState } from "react";

/** A small "Copy link" button for tables (CopyLink shows the whole link with an email draft). */
export default function CopyButton({ text, label = "Copy link", title }: { text: string; label?: string; title?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" title={title ?? text} className="text-sm text-nf-blue underline"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
        catch { /* clipboard blocked: the link is in the tooltip */ }
      }}>
      {copied ? "Copied" : label}
    </button>
  );
}
