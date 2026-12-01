// Dashboard "today" brief: the few decisions that matter, each with the button that
// fixes it and chips linking to the records behind it. Built from Needs attention plus
// 24-hour members whose insurance is about to run out.
import Link from "next/link";
import { Suspense } from "react";
import { aiEnabled, AiError, clip } from "@/lib/ai";
import { dailyBrief, type BriefSource } from "@/lib/ai-features";
import { inboxItems, KIND_LABEL, type InboxKind } from "@/lib/inbox";
import { db } from "@/lib/store";
import { money } from "@/lib/pricing";
import { AiLabel } from "./AiBrief";

const ACTION: Record<string, string> = {
  payment_failed: "Fix payment", unpaid_signup: "Open sign-up", signup_error: "Retry sign-up", access24: "Open request",
  refund_request: "Review refund", member_request: "Open request", group_approval: "Approve group", discount_check: "Check proof", orientation: "Book orientation", insurance: "Open member",
};

function greeting(name: string) {
  const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" }));
  return `${h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening"}, ${name.split(" ")[0]}.`;
}
const days = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000));

async function Brief({ name }: { name: string }) {
  try {
    const [items, members] = await Promise.all([inboxItems(), db.list("members", { eq: { access24_status: "Approved" } })]);
    const soon = Date.now() + 30 * 86_400_000;
    const sources: (BriefSource & { facts: Record<string, unknown> })[] = [
      ...items.filter((i) => i.status === "open").slice(0, 60).map((i) => ({
        key: i.key, label: clip(i.memberName, 40) ?? "Member", href: i.href, kind: i.kind,
        facts: { type: KIND_LABEL[i.kind as InboxKind], member: clip(i.memberName, 60), what: i.title, detail: clip(i.detail, 200), amount: i.amount != null ? money(i.amount) : null, amount_usd: i.amount, waiting_days: days(i.since), owner: i.owner },
      })),
      ...members.filter((m) => m.coi_end_date && new Date(`${m.coi_end_date}T12:00:00Z`).getTime() < soon).map((m) => ({
        key: `insurance:${m.id}`, label: clip(`${m.first_name} ${m.last_name ?? ""}`, 40) ?? "Member", href: `/admin/members/${m.id}`, kind: "insurance",
        facts: { type: "24-hour member's insurance ending", member: clip(`${m.first_name} ${m.last_name ?? ""}`, 60), insurance_ends: String(m.coi_end_date) },
      })),
    ];
    if (!sources.length) return <Shell name={name} line="Nothing is waiting on staff right now." />;
    // The code groups and counts; the AI only ranks and words. Each group lists its oldest items.
    const groups = new Map<string, typeof sources>();
    for (const s of sources) groups.set(s.kind, [...(groups.get(s.kind) ?? []), s]);
    const r = await dailyBrief([...groups.values()].flatMap((g) => {
      const sorted = [...g].sort((a, b) => Number(b.facts.waiting_days ?? 0) - Number(a.facts.waiting_days ?? 0));
      const total = g.reduce((t, s) => t + Number(s.facts.amount_usd ?? 0), 0);
      return sorted.slice(0, 4).map((s, i) => ({ ...s, facts: { ...s.facts, group: { type: s.facts.type, exact_count: g.length, total_amount: total ? money(total) : null, position_in_group: i + 1 } } }));
    }));
    const byKey = new Map(sources.map((s) => [s.key, s]));
    const decisions = r.value.decisions.map((d) => ({ ...d, refs: d.sources.map((k) => byKey.get(k)).filter((s): s is BriefSource & { facts: Record<string, unknown> } => Boolean(s)) })).filter((d) => d.refs.length);
    return (
      <Shell name={name} line={r.value.headline} meta={<><AiLabel model={r.model} at={r.at} /><span className="text-xs text-gray-500">from {sources.length} open item{sources.length === 1 ? "" : "s"}</span></>}>
        <ul className="divide-y divide-gray-100">
          {decisions.map((d, n) => (
            <li key={n} className="flex gap-3 py-3">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${d.urgency === "now" ? "bg-red-500" : "bg-amber-400"}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{d.title}</p>
                <p className="text-sm text-gray-600">{d.why}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Link href={d.refs[0].href} className="mr-1 text-sm font-medium text-nf-blue">{ACTION[d.refs[0].kind] ?? "Open"} →</Link>
                  {d.refs.map((s) => <Link key={s.key} href={s.href} className="rounded border border-gray-200 bg-white px-1.5 py-0.5 text-xs text-gray-600 hover:border-nf-sky">{s.label}</Link>)}
                  {/* The AI cites at most 4; the rest of the group is in Needs attention. */}
                  {(() => {
                    const more = (groups.get(d.refs[0].kind)?.length ?? 0) - d.refs.filter((s) => s.kind === d.refs[0].kind).length;
                    return more > 0 ? <Link href="/admin/inbox" className="text-xs text-gray-500 underline hover:text-nf-blue">+{more} more</Link> : null;
                  })()}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Shell>
    );
  } catch (err) {
    return <Shell name={name} line={`The AI brief isn't available right now${err instanceof AiError ? `: ${err.message}` : "."} Needs attention has the full list.`} />;
  }
}

function Shell({ name, line, meta, children }: { name: string; line: string; meta?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="mb-6 rounded-lg border border-violet-200 bg-white p-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
        <div className="flex-1">
          <h2 className="text-lg font-semibold text-nf-navy">{greeting(name)}</h2>
          <p className="text-gray-700">{line}</p>
        </div>
        {meta && <div className="flex flex-wrap items-center gap-2">{meta}</div>}
      </div>
      {children}
      <p className="mt-2 text-xs text-gray-500">The AI suggests and cites where it looked. You decide; nothing here changes anything on its own. <Link href="/admin/inbox" className="text-nf-blue underline">See everything in Needs attention</Link></p>
    </section>
  );
}

export default function DailyBrief({ name }: { name: string }) {
  if (!aiEnabled()) return null;
  return (
    <Suspense fallback={<div className="mb-6 animate-pulse rounded-lg border border-violet-100 bg-violet-50/40 p-5 text-sm text-violet-700">✦ Reading what&apos;s waiting on staff today…</div>}>
      <Brief name={name} />
    </Suspense>
  );
}
