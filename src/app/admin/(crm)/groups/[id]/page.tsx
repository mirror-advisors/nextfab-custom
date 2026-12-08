import crypto from "crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/store";
import { can, requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { stripe } from "@/lib/integration";
import { signupUrl } from "@/lib/main-site";
import { applyRequest, createRequest } from "@/lib/requests";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";
import CopyLink from "@/components/admin/CopyLink";
import ZohoSyncCard from "@/components/admin/ZohoSyncCard";
import { Badge, Card, PageHead, Table, fmtDate, statusTone } from "@/components/admin/ui";

async function subStatus(customerId: unknown) {
  if (!stripe || typeof customerId !== "string" || !customerId.startsWith("cus_")) return "No Stripe customer";
  const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 3 }).catch(() => null);
  if (!subs) return "Couldn't load";
  const s = subs?.data.find((x) => ["active", "trialing", "past_due", "incomplete"].includes(x.status)) ?? subs?.data[0];
  return s ? s.status.replace("_", " ") : "No subscription";
}

export default async function GroupDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; e?: string }> }) {
  const me = await requireStaff("view_members");
  const { id } = await params;
  const sp = await searchParams;
  const g = await db.get("groups", id);
  if (!g) notFound();
  const roster = (await db.list("members", { eq: { group_id: id } })).sort((a, b) => String(a.last_name).localeCompare(String(b.last_name)));
  const statuses = await Promise.all(roster.map((m) => subStatus(m.stripe_customer_id)));
  const contact = roster.find((m) => m.id === g.contact_member_id) ?? null;
  const invite = signupUrl({ type: "group", group: g.id });
  const back = `/admin/groups/${id}`;
  const active = roster.filter((m) => m.membership_status === "Active").length;

  async function setContact(fd: FormData) {
    "use server";
    await requireStaff("edit_members");
    await db.update("groups", id, { contact_member_id: String(fd.get("contact") || "") || null });
    redirect(`${back}?ok=Group+contact+saved.`);
  }

  async function remove(fd: FormData) {
    "use server";
    const staff = await requireStaff("approve_requests");
    const memberId = String(fd.get("member"));
    const member = await db.get("members", memberId);
    if (!member || member.group_id !== id) redirect(`${back}?e=That+member+isn%27t+in+this+group.`);
    let summary = "";
    try {
      const req = await createRequest({ memberId, type: "group_remove", note: String(fd.get("note") ?? "") || null, source: "staff", staffName: staff.name });
      const res = await applyRequest(req, member!, String(fd.get("idem")));
      await db.update("member_requests", req.id, { status: "approved", decided_by_name: staff.name, decided_at: new Date().toISOString(), effective_date: res.effective, stripe_ref: res.stripeRef });
      await audit(staff, { action: "request.approve.group_remove", summary: res.summary, target_type: "group", target_id: id, member_id: memberId, stripe_id: res.stripeRef });
      summary = res.summary;
    } catch (err) {
      redirect(`${back}?e=${encodeURIComponent((err as Error).message)}`);
    }
    redirect(`${back}?ok=${encodeURIComponent(summary)}`);
  }

  return (
    <>
      <PageHead
        title={String(g.name)}
        sub={`Group ID ${g.group_code}${g.is_subtenant ? " · Subtenant: no card, no Stripe billing" : " · Members save a card on a zero-cost group membership"}`}
        action={<Link href="/admin/groups" className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">All groups</Link>}
      />
      {sp.ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{sp.ok}</p>}
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card title="Seats">
          <p className="text-3xl font-semibold text-nf-navy">{active}{g.seats ? <span className="text-lg text-gray-400"> / {String(g.seats)}</span> : null}</p>
          <p className="text-sm text-gray-500">active members{g.seats && active > Number(g.seats) ? <span className="ml-1 font-medium text-red-700">· over the seat count</span> : null}</p>
        </Card>
        <Card title="Group contact">
          {can(me, "edit_members") ? (
            <form action={setContact} className="flex gap-2">
              <select name="contact" aria-label="Group contact" defaultValue={String(g.contact_member_id ?? "")} className="nf-input !py-1.5 text-sm">
                <option value="">Not set</option>
                {roster.map((m) => <option key={m.id} value={m.id}>{String(m.first_name)} {String(m.last_name ?? "")}</option>)}
              </select>
              <button className="rounded border border-gray-300 bg-white px-3 text-sm">Save</button>
            </form>
          ) : <p>{contact ? `${contact.first_name} ${contact.last_name ?? ""}` : "Not set"}</p>}
          <p className="mt-2 text-xs text-gray-500">The person who sees the roster in the member portal. Who this should be is still to confirm with Ross.</p>
        </Card>
        <ZohoSyncCard table="groups" id={id} path={back} canEdit={can(me, "edit_members")} />
        <Card title="Invite a member">
          <p className="text-sm text-gray-600">Sign-up link with this group already chosen.</p>
          <CopyLink url={invite} email={String(contact?.email ?? "")} subject={`Join ${g.name} at NextFab`} />
        </Card>
      </div>

      <Table head={["Member", "Status", "Joined", "Stripe", ""]} empty={!roster.length}>
        {roster.map((m, i) => (
          <tr key={m.id} className="hover:bg-gray-50">
            <td className="px-4 py-3"><Link href={`/admin/members/${m.id}`} className="font-medium text-nf-blue">{String(m.first_name)} {String(m.last_name ?? "")}</Link>{m.id === g.contact_member_id && <span className="ml-2 text-xs text-gray-500">contact</span>}</td>
            <td className="px-4 py-3"><Badge tone={statusTone(m.membership_status)}>{String(m.membership_status ?? "")}</Badge></td>
            <td className="px-4 py-3 text-gray-500">{fmtDate(m.membership_start_date)}</td>
            <td className="px-4 py-3 text-gray-600">{g.is_subtenant ? "Not billed" : statuses[i]}</td>
            <td className="px-4 py-3 text-right">
              {can(me, "approve_requests") && (
                <form action={remove}>
                  <input type="hidden" name="member" value={m.id} />
                  <input type="hidden" name="idem" value={crypto.randomUUID()} />
                  <ConfirmSubmit label="Remove from group" confirm={`Remove ${m.first_name} and end their group membership`} />
                </form>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}
