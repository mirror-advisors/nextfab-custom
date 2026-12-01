"use client";
import { useRef, useState, useTransition } from "react";
import { aiRequestDraft } from "@/app/admin/(crm)/ai-actions";
import type { RequestDraft as Draft } from "@/lib/ai-features";
import { AiLabel } from "./AiBrief";

// Sits inside a request's decision form. Fills the "Note to the member" field with a
// draft staff can edit, and marks the form so the audit log says the note was AI-drafted.
export default function RequestDraft({ requestId, planLabels }: { requestId: string; planLabels: Record<string, string> }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [draft, setDraft] = useState<{ value: Draft; model: string; at: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const use = (text: string) => {
    const form = ref.current?.closest("form");
    const note = form?.querySelector<HTMLInputElement | HTMLTextAreaElement>('[name="note"]');
    const flag = form?.querySelector<HTMLInputElement>('input[name="ai_draft"]');
    if (note) {
      note.value = text;
      note.focus();
      note.setSelectionRange(text.length, text.length);
      // Flash the box so it's clear the note landed there.
      note.classList.remove("is-filled");
      void note.offsetWidth;
      note.classList.add("is-filled");
    }
    if (flag) flag.value = "1";
  };
  const load = (fresh = false) => start(async () => {
    const r = await aiRequestDraft(requestId, fresh);
    if (r.ok) { setDraft(r.data); setErr(null); } else setErr(r.error);
  });

  return (
    <span ref={ref} className="flex w-full flex-col gap-2">
      <input type="hidden" name="ai_draft" defaultValue="" />
      {!draft && (
        <span className="flex items-center gap-2">
          <button type="button" disabled={pending} onClick={() => load()} className="nf-press rounded border border-violet-300 bg-violet-50 px-2.5 py-1 text-xs text-violet-800 hover:border-violet-400 hover:bg-violet-100 disabled:opacity-60">{pending ? "Drafting…" : "✦ Draft a note"}</button>
          {err && <span className="text-xs text-red-700">{err}</span>}
        </span>
      )}
      {draft && (
        <span className="block rounded border border-violet-200 bg-violet-50/50 p-3 text-sm">
          <span className="mb-2 flex flex-wrap items-center gap-2">
            <AiLabel model={draft.model} at={draft.at} />
            <span className="text-xs text-gray-600">Pick a note; it goes into the box above for you to edit.</span>
            <button type="button" disabled={pending} onClick={() => load(true)} className="ml-auto text-xs text-nf-blue underline">{pending ? "Rewriting…" : "Rewrite"}</button>
          </span>
          <span className="flex flex-wrap gap-2">
            <button type="button" onClick={() => use(draft.value.approve_note)} className="nf-press rounded border border-gray-300 bg-white px-2.5 py-1 text-xs hover:border-violet-400 hover:bg-violet-50 hover:text-violet-900">Use approval note</button>
            <button type="button" onClick={() => use(draft.value.ask_note)} className="nf-press rounded border border-gray-300 bg-white px-2.5 py-1 text-xs hover:border-violet-400 hover:bg-violet-50 hover:text-violet-900">Use question</button>
            <button type="button" onClick={() => use(draft.value.reject_note)} className="nf-press rounded border border-gray-300 bg-white px-2.5 py-1 text-xs hover:border-violet-400 hover:bg-violet-50 hover:text-violet-900">Use rejection</button>
          </span>
          {draft.value.warning && <span className="mt-2 block rounded bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">⚠ For staff: {draft.value.warning}</span>}
          {draft.value.offer.plan !== "none" && draft.value.offer.pitch && (
            <span className="mt-2 block rounded bg-white p-2 text-xs ring-1 ring-violet-200">
              <b>Before they go, offer:</b> {planLabels[draft.value.offer.plan] ?? draft.value.offer.plan}. {draft.value.offer.pitch}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
