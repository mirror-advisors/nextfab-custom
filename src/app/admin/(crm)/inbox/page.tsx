import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { inboxItems, setInboxState, KIND_LABEL, type InboxKind } from "@/lib/inbox";
import { money } from "@/lib/pricing";
import { Badge, PageHead, fmtDateTime } from "@/components/admin/ui";
import { AiBriefButton } from "@/components/admin/ai/AiBrief";
import { aiEnabled } from "@/lib/ai";

export const maxDuration = 60;

const TONE: Record<InboxKind, "red" | "amber" | "blue" | "gray"> = {
  payment_failed: "red", signup_error: "red", unpaid_signup: "amber", refund_request: "amber", access24: "blue", member_request: "blue", group_approval: "amber", discount_check: "gray", orientation: "blue",
};

function age(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
}

export default async function Inbox({ searchParams }: { searchParams: Promise<{ tab?: string; show?: string }> }) {
  const me = await requireStaff("inbox");
  const { tab, show } = await searchParams;
  const all = await inboxItems();
  const visible = all.filter((i) => (show === "all" ? true : i.status === "open"));
  const kinds = Object.keys(KIND_LABEL) as InboxKind[];
  const ai = aiEnabled();
  const list = tab && kinds.includes(tab as InboxKind) ? visible.filter((i) => i.kind === tab) : visible;
  const back = `/admin/inbox${tab && /^[a-z_]+$/.test(tab) ? `?tab=${tab}` : ""}`;

  async function take(fd: FormData) { "use server"; await act("mine", fd); }
  async function snooze(fd: FormData) { "use server"; await act("snooze", fd); }
  async function close(fd: FormData) { "use server"; await act("done", fd); }
  async function reopen(fd: FormData) { "use server"; await act("reopen", fd); }
  async function act(op: "mine" | "snooze" | "done" | "reopen", fd: FormData) {
    "use server";
    const staff = await requireStaff("inbox");
    const key = String(fd.get("key"));
    // Refund requests are decided by a manager on the member's page, never closed or reopened here.
    if (key.startsWith("refund:")) redirect("/admin/inbox?e=refund");
    if (op === "mine") await setInboxState(key, { owner_staff_id: staff.id, owner_name: staff.name });
    if (op === "snooze") await setInboxState(key, { status: "snoozed", snoozed_until: new Date(Date.now() + 86400000).toISOString() });
    if (op === "done") await setInboxState(key, { status: "done" });
    if (op === "reopen") await setInboxState(key, { status: "open", snoozed_until: null });
    await audit(staff, { action: `inbox.${op}`, summary: `${op === "mine" ? "Took" : op === "done" ? "Closed" : op === "snooze" ? "Snoozed" : "Reopened"} inbox item ${key}`, target_type: "inbox", target_id: key });
    const to = String(fd.get("back") || "");
    redirect(/^\/admin\/inbox(\?tab=[a-z_]+)?$/.test(to) ? to : "/admin/inbox");
  }

  return (
    <>
      <PageHead title="Needs attention" sub="Everything waiting on staff, oldest first. Items clear by themselves once the problem is fixed." />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Link href="/admin/inbox" className={`rounded-full px-3 py-1 ${!tab ? "bg-nf-navy text-white" : "bg-white ring-1 ring-gray-200"}`}>All ({visible.length})</Link>
        {kinds.map((k) => {
          const n = visible.filter((i) => i.kind === k).length;
          return <Link key={k} href={`/admin/inbox?tab=${k}`} className={`rounded-full px-3 py-1 ${tab === k ? "bg-nf-navy text-white" : "bg-white ring-1 ring-gray-200"}`}>{KIND_LABEL[k]} ({n})</Link>;
        })}
        <Link href={show === "all" ? back : `${back}${tab ? "&" : "?"}show=all`} className="ml-auto text-nf-blue underline">{show === "all" ? "Hide snoozed and done" : "Show snoozed and done"}</Link>
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        {list.length === 0 && <p className="p-10 text-center text-gray-400">Nothing waiting. Nice.</p>}
        <ul className="nf-stagger divide-y divide-gray-100">
          {list.map((i) => (
            <li key={i.key} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ${i.status !== "open" ? "opacity-60" : ""}`}>
              <div className="w-36 shrink-0"><Badge tone={TONE[i.kind]}>{KIND_LABEL[i.kind]}</Badge></div>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {i.memberId ? <Link href={`/admin/members/${i.memberId}`} className="text-nf-blue">{i.memberName}</Link> : i.memberName}
                  <span className="font-normal text-gray-600"> · {i.title}</span>
                </p>
                <p className="truncate text-xs text-gray-500">{i.detail}</p>
                {ai && i.memberId && i.status === "open" && <div className="mt-1.5"><AiBriefButton memberId={i.memberId} /></div>}
              </div>
              {i.amount !== null && <span className="w-20 text-right font-medium">{money(i.amount)}</span>}
              <span className="w-16 text-right text-xs text-gray-500" title={fmtDateTime(i.since, true)}>{age(i.since)}</span>
              <span className="w-32 truncate text-xs text-gray-500">{i.owner ? `Owner: ${i.owner}` : "No owner"}{i.status !== "open" ? ` · ${i.status}` : ""}</span>
              <div className="flex items-center gap-2">
                <Link href={i.href} className="rounded bg-nf-navy px-3 py-1.5 text-sm text-white">Open</Link>
                <form action={take} className="flex gap-1">
                  <input type="hidden" name="key" value={i.key} />
                  <input type="hidden" name="back" value={back} />
                  {i.status === "open" ? (
                    <>
                      {i.owner !== me.name && <button formAction={take} className="rounded border border-gray-300 px-2 py-1.5 text-xs">Take it</button>}
                      <button formAction={snooze} className="rounded border border-gray-300 px-2 py-1.5 text-xs">Snooze 1 day</button>
                      {!["refund_request", "member_request", "group_approval"].includes(i.kind) && <button formAction={close} className="rounded border border-gray-300 px-2 py-1.5 text-xs">Done</button>}
                    </>
                  ) : (
                    <button formAction={reopen} className="rounded border border-gray-300 px-2 py-1.5 text-xs">Reopen</button>
                  )}
                </form>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
