"use client";
import { useState, useTransition } from "react";
import { aiLogUse, aiMemberBrief, type AiResult } from "@/app/admin/(crm)/ai-actions";
import type { MemberBrief } from "@/lib/ai-features";
import type { Saved } from "@/lib/ai";

export function AiLabel({ model, at }: { model?: string; at?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 ring-1 ring-inset ring-violet-600/20" title="Written by AI from the data on this page. Check it before acting on it.">
      ✦ AI draft{model ? ` · ${model}` : ""}{at ? ` · ${new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })}` : ""}
    </span>
  );
}

const TONE = { ok: "border-emerald-200 bg-emerald-50/60", needs_attention: "border-amber-200 bg-amber-50/60", urgent: "border-red-200 bg-red-50/60" } as const;
const WORD = { ok: "All good", needs_attention: "Needs attention", urgent: "Urgent" } as const;

export function CopyButton({ text, label = "Copy", onCopied }: { text: string; label?: string; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs" onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch { window.prompt("Copy this:", text); }
      setDone(true); setTimeout(() => setDone(false), 2000); onCopied?.();
    }}>{done ? "Copied" : label}</button>
  );
}

/** The brief itself: situation, next steps, and a message staff can copy. */
export function AiBriefView({ memberId, email, initial }: { memberId: string; email?: string; initial: Saved<MemberBrief> }) {
  const [brief, setBrief] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const b = brief.value;
  const refresh = () => start(async () => {
    const r: AiResult<MemberBrief> = await aiMemberBrief(memberId, true);
    if (r.ok) { setBrief(r.data); setErr(null); } else setErr(r.error);
  });
  return (
    <div className={`rounded-lg border p-4 ${TONE[b.situation] ?? TONE.ok}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="font-semibold text-nf-navy">{WORD[b.situation] ?? "Summary"}</p>
        <AiLabel model={brief.model} at={brief.at} />
        <button type="button" onClick={refresh} disabled={pending} className="ml-auto text-xs text-nf-blue underline disabled:opacity-50">{pending ? "Rewriting…" : "Rewrite"}</button>
      </div>
      <p className="text-sm">{b.summary}</p>
      {b.next_steps.length > 0 && (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          {b.next_steps.map((s, i) => <li key={i}><b>{s.step}</b> <span className="text-gray-600">· {s.why}</span></li>)}
        </ol>
      )}
      {b.message.needed && (
        <details className="mt-3 rounded border border-gray-200 bg-white p-3 text-sm">
          <summary className="cursor-pointer font-medium">Drafted message to the member</summary>
          <p className="mt-2 text-xs text-gray-500">Subject: {b.message.subject}</p>
          <p className="mt-1 whitespace-pre-wrap">{b.message.body}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <CopyButton text={`${b.message.subject}\n\n${b.message.body}`} label="Copy message" onCopied={() => aiLogUse("member_message", memberId, memberId)} />
            {email && <a className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs" onClick={() => aiLogUse("member_message", memberId, memberId)} href={`mailto:${email}?subject=${encodeURIComponent(b.message.subject)}&body=${encodeURIComponent(b.message.body)}`}>Open in email</a>}
          </div>
          <p className="mt-2 text-xs text-gray-500">Replace [link] with the card-update or payment link before sending.</p>
        </details>
      )}
      {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
    </div>
  );
}

/** Inbox: nothing is sent to the AI until staff click. */
export function AiBriefButton({ memberId }: { memberId: string }) {
  const [state, setState] = useState<{ data?: Saved<MemberBrief>; error?: string } | null>(null);
  const [pending, start] = useTransition();
  if (state?.data) return <div className="mt-2 w-full"><AiBriefView memberId={memberId} initial={state.data} /></div>;
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" disabled={pending} onClick={() => start(async () => {
        const r = await aiMemberBrief(memberId);
        setState(r.ok ? { data: r.data } : { error: r.error });
      })} className="rounded border border-violet-300 bg-violet-50 px-2.5 py-1 text-xs text-violet-800 disabled:opacity-60">{pending ? "Thinking…" : "✦ AI brief"}</button>
      {state?.error && <span className="text-xs text-red-700">{state.error}</span>}
    </span>
  );
}
