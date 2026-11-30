import { redirect } from "next/navigation";
import { currentPersona, niceDate } from "@/lib/portal-mock";
import { GhostLink, Panel, Pill, ProtoNote, toneFor } from "@/components/portal/ui";

export default async function Group() {
  const me = await currentPersona();
  if (!me.isGroupContact || !me.roster) redirect("/portal");
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-[#5b6b73]">Group</p>
        <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">{me.groupName}</h1>
      </div>
      <Panel title={`Members (${me.roster.length})`} action={<a href="/join/membership-sign-up?type=group" className="nf-btn text-sm">Invite link</a>}>
        <ul className="divide-y divide-[#eef2f4]">
          {me.roster.map((r) => (
            <li key={r.name} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <span className="font-medium">{r.name}</span>
              <span className="flex items-center gap-3 text-[#5b6b73]">Joined {niceDate(r.joined)} <Pill tone={toneFor(r.status)}>{r.status}</Pill></span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <GhostLink href="/portal/help/new?category=Billing&subject=Remove%20a%20group%20member">Remove a member</GhostLink>
          <GhostLink href="/portal/help/new?category=Billing&subject=Group%20invoice%20question">Group invoices</GhostLink>
        </div>
      </Panel>
      <ProtoNote>the invite link opens the group sign-up form with the group ID pre-filled. Removing a member is a request to Member Services, not a direct change.</ProtoNote>
    </div>
  );
}
