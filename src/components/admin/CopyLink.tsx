"use client";
import { useState } from "react";

// Shows a link staff need to send to a member, with Copy and an email draft.
// (Sending email from the console comes with the email provider; until then staff paste it.)
export default function CopyLink({ url, email, subject }: { url: string; email: string; subject: string }) {
  const [copied, setCopied] = useState(false);
  const body = `Hi,\n\nHere's your secure NextFab link:\n${url}\n\nThanks,\nNextFab Member Services`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input readOnly aria-label="Link to send" value={url} className="nf-input !w-auto min-w-0 flex-1 !py-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="rounded bg-nf-navy px-3 py-1.5 text-sm text-white" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
        catch { window.prompt("Copy this link:", url); }
      }}>
        {copied ? "Copied" : "Copy"}
      </button>
      <a className="rounded border border-sky-300 bg-white px-3 py-1.5 text-sm" href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>Email draft</a>
    </div>
  );
}
