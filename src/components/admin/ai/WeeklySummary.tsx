"use client";
import { useState, useTransition } from "react";
import { aiLogUse, aiWeekly } from "@/app/admin/(crm)/ai-actions";
import type { WeeklySummary as Summary } from "@/lib/ai-features";
import { AiLabel, CopyButton } from "./AiBrief";

const asText = (s: Summary) =>
  [s.headline, "", ...s.highlights.map((x) => `• ${x}`), ...(s.watch.length ? ["", "Watch:", ...s.watch.map((x) => `• ${x}`)] : []), ...(s.actions.length ? ["", "Suggested:", ...s.actions.map((x) => `• ${x}`)] : [])].join("\n");

// The numbers are counted by code (src/lib/weekly.ts); the AI only writes them up.
export default function WeeklySummary() {
  const [data, setData] = useState<{ value: Summary; model: string; at: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const load = (fresh = false) => start(async () => {
    const r = await aiWeekly(fresh);
    if (r.ok) { setData(r.data); setErr(null); } else setErr(r.error);
  });
  return (
    <section className="mb-6 rounded-lg border border-violet-200 bg-white p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-nf-navy">This week, in plain words</h2>
        {data && <AiLabel model={data.model} at={data.at} />}
        <span className="ml-auto flex gap-2">
          {data && <CopyButton text={asText(data.value)} label="Copy for Ross" onCopied={() => aiLogUse("weekly_summary", "weekly")} />}
          <button type="button" disabled={pending} onClick={() => load(Boolean(data))} className="rounded border border-violet-300 bg-violet-50 px-2.5 py-1 text-xs text-violet-800 disabled:opacity-60">
            {pending ? "Writing…" : data ? "Rewrite" : "✦ Write this week's summary"}
          </button>
        </span>
      </div>
      {!data && !err && <p className="mt-1 text-sm text-gray-500">The last 7 days against the 7 before: sign-ups, new members, cancellations and why, leads, payments and what needs attention.</p>}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      {data && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="font-medium">{data.value.headline}</p>
          <ul className="list-disc space-y-1 pl-5">{data.value.highlights.map((x) => <li key={x}>{x}</li>)}</ul>
          {data.value.watch.length > 0 && <div><p className="text-xs font-semibold uppercase tracking-wider text-amber-800">Watch</p><ul className="list-disc space-y-1 pl-5">{data.value.watch.map((x) => <li key={x}>{x}</li>)}</ul></div>}
          {data.value.actions.length > 0 && <div><p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Suggested</p><ul className="list-disc space-y-1 pl-5">{data.value.actions.map((x) => <li key={x}>{x}</li>)}</ul></div>}
        </div>
      )}
    </section>
  );
}
