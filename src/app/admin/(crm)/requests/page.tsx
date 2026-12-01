import crypto from "crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/store";
import { can, requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { applyRequest, previewRequest, REQUEST_LABEL, ADDON_CHOICES, PLAN_CHOICES, type RequestType } from "@/lib/requests";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";
import { Badge, PageHead, fmtDate, fmtDateTime } from "@/components/admin/ui";
import RequestDraft from "@/components/admin/ai/RequestDraft";
import { aiEnabled } from "@/lib/ai";

export const maxDuration = 60;
const PLAN_LABELS = Object.fromEntries(PLAN_CHOICES.map((p) => [p.key, p.label]));

const STATUS_TONE = { open: "amber", waiting_member: "blue", approved: "green", rejected: "gray" } as const;
const STATUS_LABEL: Record<string, string> = { open: "Open", waiting_member: "Waiting on member", approved: "Approved", rejected: "Rejected" };

function detailsText(type: string, details: Record<string, unknown> | null) {
  if (type !== "plan_change" || !details) return null;
  const plan = PLAN_CHOICES.find((p) => p.key === details.plan)?.label ?? String(details.plan ?? "");
  const addons = ((details.addons as string[]) ?? []).map((a) => ADDON_CHOICES.find((x) => x.id === a)?.label ?? a);
  return `New plan: ${plan}${addons.length ? ` + ${addons.join(", ")}` : " (no add-ons)"}`;
}

// Module level: each button has its own server action that calls this with a fixed op.
async function decideRequest(op: "ask" | "reject" | "tags" | "approve", fd: FormData) {
  const staff = await requireStaff("approve_requests");
  const id = String(fd.get("id")), note = String(fd.get("note") ?? "").trim().slice(0, 2000);
  // Set by the AI draft buttons, so the audit log shows the note started as an AI draft.
  const aiNote = note && fd.get("ai_draft") === "1" ? " (note started from an AI draft)" : "";
  const req = await db.get("member_requests", id);
  if (!req || !["open", "waiting_member"].includes(String(req.status))) redirect("/admin/requests?e=That+request+was+already+handled.");
  const member = (await db.get("members", String(req!.member_id)))!;
  const who = `${member.first_name} ${member.last_name ?? ""}`.trim();
  const label = REQUEST_LABEL[req!.type as RequestType];

  if (op === "reject" || op === "ask") {
    if (!note) redirect(`/admin/requests?e=${encodeURIComponent(op === "reject" ? "Say why it's rejected; the member sees this." : "Write the question for the member.")}`);
    await db.update("member_requests", id, { status: op === "reject" ? "rejected" : "waiting_member", decision_note: note, ...(op === "reject" ? { decided_by_name: staff.name, decided_at: new Date().toISOString() } : {}) });
    await audit(staff, { action: `request.${op === "reject" ? "reject" : "ask_member"}`, summary: `${op === "reject" ? "Rejected" : "Asked the member about"} ${who}'s request (${label}): ${note}${aiNote}`, target_type: "request", target_id: id, member_id: member.id });
    redirect(`/admin/requests?ok=${encodeURIComponent(op === "reject" ? "Request rejected." : "Question saved. The member sees it in the portal.")}`);
  }
  if (op === "tags") {
    await db.update("members", member.id, { hold_tags_out: 0 });
    redirect(`/admin/requests?ok=${encodeURIComponent(`Hold tags marked returned for ${who}.`)}`);
  }
  if (op !== "approve") return;
  let summary = "";
  try {
    const res = await applyRequest(req!, member, String(fd.get("idem")));
    summary = res.summary;
    await db.update("member_requests", id, { status: "approved", decided_by_name: staff.name, decided_at: new Date().toISOString(), decision_note: note || null, effective_date: res.effective, stripe_ref: res.stripeRef });
    await audit(staff, { action: `request.approve.${req!.type}`, summary: `${res.summary}${aiNote}`, target_type: "request", target_id: id, member_id: member.id, stripe_id: res.stripeRef });
  } catch (err) {
    redirect(`/admin/requests?e=${encodeURIComponent(`Couldn't approve: ${(err as Error).message}`)}`);
  }
  redirect(`/admin/requests?ok=${encodeURIComponent(summary)}`);
}


export default async function Requests({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string; show?: string }> }) {
  const me = await requireStaff("approve_requests");
  const sp = await searchParams;
  const all = await db.list("member_requests", { limit: 200 });
  const active = all.filter((r) => r.status === "open" || r.status === "waiting_member");
  const done = sp.show === "all" ? all.filter((r) => !active.includes(r)).slice(0, 30) : [];
  const memberIds = [...new Set([...active, ...done].map((r) => String(r.member_id)))];
  const members = Object.fromEntries((await Promise.all(memberIds.map((id) => db.get("members", id)))).filter(Boolean).map((m) => [m!.id, m!]));
  const previews = Object.fromEntries(await Promise.all(active.filter((r) => r.status === "open" && members[String(r.member_id)]).map(async (r) => [r.id, await previewRequest(r, members[String(r.member_id)])] as const)));

  async function ask(fd: FormData) { "use server"; await decideRequest("ask", fd); }
  async function reject(fd: FormData) { "use server"; await decideRequest("reject", fd); }
  async function tags(fd: FormData) { "use server"; await decideRequest("tags", fd); }
  async function approve(fd: FormData) { "use server"; await decideRequest("approve", fd); }
  async function stay() { "use server"; redirect("/admin/requests"); }
  const ai = aiEnabled();

  return (
    <>
      <PageHead title="Requests" sub="What members asked for in the portal or at the front desk. Nothing changes in Stripe until it's approved here." />
      {sp.ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{sp.ok}</p>}
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}
      <div className="mb-4 flex justify-end text-sm"><Link href={sp.show === "all" ? "/admin/requests" : "/admin/requests?show=all"} className="text-nf-blue underline">{sp.show === "all" ? "Hide decided requests" : "Show decided requests"}</Link></div>

      {!active.length && <p className="rounded-lg border border-gray-200 bg-white p-10 text-center text-gray-400">No open requests.</p>}
      <div className="nf-stagger space-y-4">
        {active.map((r) => {
          const m = members[String(r.member_id)];
          const p = previews[r.id];
          const who = m ? `${m.first_name} ${m.last_name ?? ""}` : "Unknown member";
          return (
            <section key={r.id} id={`r-${r.id}`} className="rounded-lg border border-gray-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold">{REQUEST_LABEL[r.type as RequestType]} · {m ? <Link href={`/admin/members/${m.id}`} className="text-nf-blue">{who}</Link> : who}</p>
                  <p className="text-xs text-gray-500">{fmtDateTime(r.created_at)} · {r.source === "staff" ? `logged by ${r.created_by_name ?? "staff"}` : "from the member portal"}</p>
                </div>
                <Badge tone={STATUS_TONE[r.status as keyof typeof STATUS_TONE]}>{STATUS_LABEL[String(r.status)]}</Badge>
              </div>
              <div className="mt-3 space-y-1 text-sm">
                {r.reason ? <p><span className="text-gray-500">Reason:</span> {String(r.reason)}</p> : null}
                {detailsText(String(r.type), r.details as Record<string, unknown>) && <p>{detailsText(String(r.type), r.details as Record<string, unknown>)}</p>}
                {r.note ? <p className="rounded bg-gray-50 p-2 italic">&ldquo;{String(r.note)}&rdquo;</p> : null}
                {r.status === "waiting_member" && <p className="rounded bg-sky-50 p-2 text-sky-900">Asked the member: {String(r.decision_note)}</p>}
              </div>
              {p && (
                <div className={`mt-3 rounded border p-3 text-sm ${p.ok ? "border-gray-200 bg-gray-50" : "border-amber-200 bg-amber-50"}`}>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-500">If approved</p>
                  {p.problems.map((x) => <p key={x} className="font-medium text-amber-900">⚠ {x}</p>)}
                  {p.lines.map((x) => <p key={x}>{x}</p>)}
                  {p.nextAmount != null && <p>Next invoice: ${p.nextAmount.toFixed(2)}</p>}
                  {p.amountToday ? <p className="font-medium">Charged today: ${p.amountToday.toFixed(2)}</p> : null}
                </div>
              )}
              <form action={stay} className="mt-3 flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="idem" value={crypto.randomUUID()} />
                {/* A text area that grows with the note, so staff can read the whole thing before sending. */}
                <textarea name="note" maxLength={2000} rows={3} aria-label="Note to the member" placeholder="Note to the member (needed to reject or ask)" className="nf-input nf-note w-full basis-full resize-y !py-2 text-sm leading-6" />
                <button formAction={ask} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">Ask the member</button>
                <button formAction={reject} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">Reject</button>
                {r.type === "cancel" && Number(m?.hold_tags_out ?? 0) > 0 && can(me, "edit_members") && <button formAction={tags} className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm">Tags returned</button>}
                {(r.status === "waiting_member" || p?.ok) && <ConfirmSubmit formAction={approve} label="Approve" tone="primary" confirm={`Approve: ${REQUEST_LABEL[r.type as RequestType].toLowerCase()} for ${who}`} />}
                {ai && m && <RequestDraft requestId={r.id} planLabels={PLAN_LABELS} />}
              </form>
            </section>
          );
        })}
      </div>

      {done.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 font-semibold">Decided</h2>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white text-sm">
            {done.map((r) => {
              const m = members[String(r.member_id)];
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Badge tone={STATUS_TONE[r.status as keyof typeof STATUS_TONE]}>{STATUS_LABEL[String(r.status)]}</Badge>
                  <span className="flex-1">{REQUEST_LABEL[r.type as RequestType]} · {m ? `${m.first_name} ${m.last_name ?? ""}` : ""}{r.effective_date ? ` · effective ${fmtDate(r.effective_date)}` : ""}</span>
                  <span className="text-xs text-gray-500">{String(r.decided_by_name ?? "")} · {fmtDateTime(r.decided_at)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
