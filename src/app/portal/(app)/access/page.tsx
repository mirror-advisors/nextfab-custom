import { niceDate } from "@/lib/portal-mock";
import { requireMember } from "@/lib/portal-member";
import { GhostLink, Panel, Pill, ProtoNote, toneFor } from "@/components/portal/ui";

const STEPS = ["Member 2+ months", "Apply", "Safety call", "Insurance certificate", "Approved"];

export default async function Access() {
  const me = await requireMember();
  const a = me.access24;
  const reached = { "Not eligible yet": 0, Eligible: 1, Applied: 2, Approved: 5 }[a.status];
  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Access</h1>
      <Panel title="24-hour access" action={<Pill tone={toneFor(a.status)}>{a.status}</Pill>}>
        <ol className="mb-5 grid grid-cols-5 gap-1">
          {STEPS.map((s, i) => (
            <li key={s} className="text-center">
              <div className={`mx-auto mb-1.5 h-1.5 rounded-full ${i < reached ? "bg-nf-blue" : "bg-[#dbe5ea]"}`} />
              <span className={`text-[11px] leading-tight ${i < reached ? "text-nf-navy" : "text-[#8a989f]"}`}>{s}</span>
            </li>
          ))}
        </ol>
        <p className="text-sm text-[#33424a]">{a.note}</p>
        {a.eligibleFrom && a.status !== "Approved" && <p className="mt-1 text-sm text-[#5b6b73]">Eligible from {niceDate(a.eligibleFrom)}.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {a.status === "Eligible" && <a href="/join/24-hour-access" className="nf-btn text-sm">Apply for 24-hour access</a>}
          {a.status === "Approved" && <span className="nf-btn text-sm">Safety buddy finder</span>}
          <GhostLink href="/portal/help/new?category=Door%20%2F%20access">Report a door or fob problem</GhostLink>
        </div>
        <div className="mt-4"><ProtoNote>Apply and Safety buddy finder link into Ross&apos;s existing Zoho 24-hour flow and portal; the member portal doesn&apos;t rebuild them.</ProtoNote></div>
      </Panel>
      <Panel title="Door access">
        <p className="text-sm text-[#33424a]">Your fob is managed by MM3 from your Zoho record. If it stops working, open a Door / access request and IT will re-sync it.</p>
      </Panel>
    </div>
  );
}
