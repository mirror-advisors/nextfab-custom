import Link from "next/link";
import { niceDate } from "@/lib/portal-mock";
import { requireMember } from "@/lib/portal-member";
import { Alert, Panel, Pill, ProtoNote, toneFor } from "@/components/portal/ui";

export default async function HelpDesk({ searchParams }: { searchParams: Promise<{ created?: string; subject?: string }> }) {
  const me = await requireMember();
  const { created, subject } = await searchParams;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Help desk</h1>
        <Link href="/portal/help/new" className="nf-btn text-sm">+ New request</Link>
      </div>
      {created && (
        <Alert tone="blue" title={`Request ${created} sent`}>
          &ldquo;{subject}&rdquo; is with the front desk. You&apos;ll get replies here and by email. (Prototype: not sent to Zoho Desk.)
        </Alert>
      )}
      {!me.demo && (
        <ProtoNote>help-desk tickets will come from Zoho Desk, which isn&apos;t connected yet. New requests aren&apos;t sent anywhere.</ProtoNote>
      )}
      <Panel>
        {!me.tickets.length && <p className="text-sm text-[#5b6b73]">No help requests yet.</p>}
        <ul className="divide-y divide-[#eef2f4]">
          {me.tickets.map((t) => (
            <li key={t.id}>
              <Link href={`/portal/help/${t.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3.5 hover:text-nf-blue">
                <span className="w-20 text-xs text-[#5b6b73]">{t.id}</span>
                <span className="min-w-0 flex-1 font-medium">{t.subject}</span>
                <span className="text-xs text-[#5b6b73]">{t.category} · {niceDate(t.updated)}</span>
                <Pill tone={toneFor(t.status)}>{t.status}</Pill>
              </Link>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
