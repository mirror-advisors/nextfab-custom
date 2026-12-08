import { redirect } from "next/navigation";
import { niceDate } from "@/lib/portal-mock";
import { groupRoster, requireMember } from "@/lib/portal-member";
import { requestRemoveFromGroupAction } from "@/app/portal/actions";
import { requestError } from "@/lib/portal-errors";
import { Alert, GhostLink, Panel, Pill, toneFor } from "@/components/portal/ui";
import { signupUrl } from "@/lib/main-site";

export default async function Group({ searchParams }: { searchParams: Promise<{ requested?: string; error?: string }> }) {
  const me = await requireMember();
  if (!me.isGroupContact) redirect("/portal");
  const { requested, error } = await searchParams;
  const roster = await groupRoster(me);
  const others = roster.filter((r) => r.id !== me.memberId);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-[#5b6b73]">Group</p>
        <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">{me.groupName}</h1>
      </div>
      {requested && <Alert tone="blue" title="Request sent">Member Services will confirm the removal and reply on your home page.</Alert>}
      {requestError(error) && <Alert tone="red" title="Request not sent">{requestError(error)}</Alert>}
      <Panel title={`Members (${roster.length})`} action={<a href={signupUrl({ type: "group", group: me.groupId ?? undefined })} className="nf-btn text-sm">Invite link</a>}>
        <ul className="divide-y divide-[#eef2f4]">
          {roster.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <span className="font-medium">{r.name}</span>
              <span className="flex items-center gap-3 text-[#5b6b73]">Joined {niceDate(r.joined)} <Pill tone={toneFor(r.status)}>{r.status}</Pill></span>
            </li>
          ))}
        </ul>
        <div className="mt-4"><GhostLink href="/portal/help/new?category=Billing&subject=Group%20invoice%20question">Group invoices</GhostLink></div>
      </Panel>
      {others.length > 0 && (
        <Panel title="Remove someone from the group">
          <form action={requestRemoveFromGroupAction} className="space-y-3">
            <select name="who" required aria-label="Group member" className="nf-input" defaultValue="">
              <option value="" disabled>Choose a member…</option>
              {others.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <textarea name="note" rows={2} maxLength={1500} className="nf-input" placeholder="When should their access end? (optional)" />
            <button className="nf-btn text-sm">Ask Member Services to remove them</button>
            <p className="text-xs text-[#5b6b73]">This is a request: Member Services confirms it before anything changes.</p>
          </form>
        </Panel>
      )}
    </div>
  );
}
