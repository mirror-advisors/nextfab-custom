import { redirect } from "next/navigation";
import Link from "next/link";
import { niceDate } from "@/lib/portal-mock";
import { requireMember } from "@/lib/portal-member";
import { GhostLink, Panel, Pill, toneFor } from "@/components/portal/ui";

export default async function Workshop() {
  const me = await requireMember();
  if (!me.workshop) redirect("/portal");
  const w = me.workshop;
  const tickets = me.tickets.filter((t) => t.category === "Workshop / lease");
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-[#5b6b73]">Leased workshop</p>
        <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">{w.name}</h1>
        <p className="text-sm text-[#5b6b73]">{w.lease}</p>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Workshop requests" action={<Link href="/portal/help/new?category=Workshop%20%2F%20lease" className="text-sm font-medium text-nf-blue">New →</Link>}>
          <ul className="divide-y divide-[#eef2f4]">
            {tickets.map((t) => (
              <li key={t.id}>
                <Link href={`/portal/help/${t.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:text-nf-blue">
                  <span>{t.subject}<span className="block text-xs text-[#5b6b73]">{niceDate(t.updated)}</span></span>
                  <Pill tone={toneFor(t.status)}>{t.status}</Pill>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Building notices">
          <ul className="space-y-2 text-sm">{w.notices.map((n) => <li key={n} className="rounded-md bg-[#eef7fb] px-3 py-2">{n}</li>)}</ul>
        </Panel>
        <Panel title="After-hours">
          <p className="text-sm text-[#33424a]">{me.access24.note}</p>
          <div className="mt-4"><GhostLink href="/portal/access">Access details</GhostLink></div>
        </Panel>
      </div>
    </div>
  );
}
