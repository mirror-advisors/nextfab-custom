import Link from "next/link";
import crypto from "crypto";
import { notFound, redirect } from "next/navigation";
import { db, fileUrl, DuplicateError } from "@/lib/store";
import { memberSections } from "@/lib/schemas";
import { sortedGroups } from "@/lib/courses";
import { money } from "@/lib/pricing";
import { can, requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { setInboxState } from "@/lib/inbox";
import { cardUpdateLink, customerBilling, refundInvoice, retryInvoice, stripeDashboardUrl, freshPaymentLink, invoiceRefundState, safeMemberLink } from "@/lib/admin-stripe";
import { PENDING_GROUP } from "@/lib/integration";
import RecordForm, { formValues } from "@/components/admin/RecordForm";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";
import RefundForm from "@/components/admin/RefundForm";
import LogRequestForm from "@/components/admin/LogRequestForm";
import { createRequest, CANCEL_REASONS, PLAN_CHOICES, ADDON_CHOICES, REQUEST_LABEL, type RequestType } from "@/lib/requests";
import CopyLink from "@/components/admin/CopyLink";
import { Badge, Card, DL, PageHead, fmtDate, fmtDateTime, statusTone } from "@/components/admin/ui";
import ZohoSyncCard from "@/components/admin/ZohoSyncCard";
import { MemberBriefPanel, PhotoCheck } from "@/components/admin/ai/Panels";
import { memberFacts, closedDiscountChecks } from "@/lib/ai-features";
import { ago, signupState } from "@/lib/unpaid";
import { addSubscription, billingCatalog, cancelScheduled, describeSubscription, endSubscription, keepSubscription, subscriptionRows } from "@/lib/admin-subscriptions";
import AddSubscriptionForm from "@/components/admin/AddSubscriptionForm";

// AI panels stream in after the page; give them time to answer.
export const maxDuration = 60;


// Module-level so server actions only close over plain values (Next can't serialize closures over functions).
function failTo(back: string, msg: string): never {
  redirect(`${back}?e=${encodeURIComponent(msg)}`);
}

type SP = { e?: string; saved?: string; converted?: string; ok?: string; link?: string; linkFor?: string };

export default async function MemberDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  // Sign-in check, the member and the group list don't depend on each other: fetch together.
  const [me, m, groupList] = await Promise.all([requireStaff("view_members"), db.get("members", id), sortedGroups()]);
  if (!m) notFound();
  const fullName = `${m.first_name} ${m.last_name ?? ""}`.trim();
  const customerId = String(m.stripe_customer_id ?? "");
  const sections = memberSections(groupList);
  const canBill = can(me, "manage_billing");
  const [signups, history, juniors, photo, access24, log, group, billing, refundRequests, requests, subRows, catalog] = await Promise.all([
    db.list("signups", { eq: { member_id: id } }),
    db.list("lead_status_history", { eq: { member_id: id }, order: "created_at", ascending: true }),
    db.list("junior_members", { eq: { parent_member_id: id } }),
    fileUrl(m.photo_path),
    db.list("access24_requests", { eq: { member_id: id } }),
    db.list("audit_log", { eq: { member_id: id }, limit: 40 }),
    m.group_id ? db.get("groups", String(m.group_id)) : null,
    customerBilling(customerId).catch((err) => ({ error: (err as Error).message })),
    db.list("inbox_state", { eq: { kind: "refund_request", status: "open" } }),
    db.list("member_requests", { eq: { member_id: id } }),
    subscriptionRows(customerId).catch((err) => ({ error: (err as Error).message })),
    canBill && customerId.startsWith("cus_") ? billingCatalog().catch(() => []) : [],
  ]);
  const bill = billing && !("error" in billing) ? billing : null;
  const billErr = billing && "error" in billing ? billing.error : null;
  const unpaid = signups.find((s) => s.status === "pending_payment" || s.integration_status === "Error");
  const neverPaid = !unpaid ? signups.find((s) => s.status === "never_paid") : undefined;
  const myRefundRequests = refundRequests.filter((r) => (r.payload as Record<string, unknown>)?.member_id === id);
  const back = `/admin/members/${id}`;

  // ---------- actions (each re-checks the role, writes the audit log) ----------
  async function save(fd: FormData) {
    "use server";
    const staff = await requireStaff("edit_members");
    const v = formValues(fd, sections);
    if (!v.first_name || !v.email) redirect(`${back}?e=First+Name+and+Email+are+required`);
    // Status and approvals go through their own approval screens; only managers can set them by hand.
    if (!can(staff, "manage_staff")) {
      const cur = (await db.get("members", id))!;
      for (const k of ["membership_status", "access24_status", "access24_response_date", "cancel_effective_date", "cancel_reason"]) delete v[k];
      // Front desk can record more hold tags going out, but not clear them (that unblocks a cancellation).
      if (Number(v.hold_tags_out ?? 0) < Number(cur.hold_tags_out ?? 0)) delete v.hold_tags_out;
    }
    try {
      await db.update("members", id, v);
    } catch (err) {
      if (err instanceof DuplicateError) redirect(`${back}?e=Another+member+already+uses+that+email`);
      throw err;
    }
    // The data layer writes the audit entry (changed fields, before and after).
    redirect(`${back}?saved=1`);
  }

  async function logRequest(fd: FormData) {
    "use server";
    const staff = await requireStaff("create_records");
    const type = String(fd.get("type")) as RequestType;
    const details = type === "plan_change" ? { plan: String(fd.get("plan") ?? ""), addons: fd.getAll("addons").map(String) } : null;
    try {
      await createRequest({ memberId: id, type, reason: String(fd.get("reason") ?? "") || null, note: String(fd.get("note") ?? "").trim() || null, details, source: "staff", staffName: staff.name });
    } catch (err) {
      failTo(back, (err as Error).message);
    }
    redirect(`${back}?ok=${encodeURIComponent("Request logged. It's in the Requests queue for approval.")}`);
  }

  async function approveGroup() {
    "use server";
    const staff = await requireStaff("approve_requests");
    const cur = await db.get("members", id);
    if (cur?.membership_status !== PENDING_GROUP) failTo(back, "This member isn't waiting for group approval.");
    await db.update("members", id, { membership_status: "Active" });
    await audit(staff, { action: "member.approve_group", summary: `Approved ${fullName}'s group membership`, target_type: "member", target_id: id, member_id: id });
    redirect(`${back}?ok=${encodeURIComponent("Group membership approved. The member is Active.")}`);
  }

  async function sendCardLink() {
    "use server";
    const staff = await requireStaff("send_links");
    let url = "";
    try { url = await cardUpdateLink(customerId); } catch (err) { failTo(back, (err as Error).message); }
    await audit(staff, { action: "link.card_update", summary: "Created a card-update link", target_type: "member", target_id: id, member_id: id, stripe_id: customerId });
    redirect(`${back}?link=${encodeURIComponent(url)}&linkFor=card`);
  }

  async function sendPaymentLink(fd: FormData) {
    "use server";
    const staff = await requireStaff("send_links");
    const signupId = String(fd.get("signup"));
    let url = "";
    try { url = await freshPaymentLink(signupId); } catch (err) { failTo(back, (err as Error).message); }
    await audit(staff, { action: "link.payment", summary: "Created a new payment link for an unpaid sign-up", target_type: "signup", target_id: signupId, member_id: id });
    redirect(`${back}?link=${encodeURIComponent(url)}&linkFor=payment`);
  }

  async function retry(fd: FormData) {
    "use server";
    const staff = await requireStaff("view_payments");
    const inv = String(fd.get("invoice"));
    try {
      const res = await retryInvoice(inv, String(fd.get("idem")), customerId);
      await audit(staff, { action: "invoice.retry", summary: `Retried invoice: ${res.status === "paid" ? "paid" : res.status}`, target_type: "invoice", target_id: inv, member_id: id, amount: res.amount_paid / 100, stripe_id: inv });
    } catch (err) {
      await audit(staff, { action: "invoice.retry_failed", summary: `Retry failed: ${(err as Error).message}`, target_type: "invoice", target_id: inv, member_id: id, stripe_id: inv });
      failTo(back, `Retry failed: ${(err as Error).message}`);
    }
    redirect(`${back}?ok=${encodeURIComponent("Payment retried and taken.")}`);
  }

  async function refund(fd: FormData) {
    "use server";
    const staff = await requireStaff("refund");
    const inv = String(fd.get("invoice"));
    const amount = Math.round(Number(fd.get("amount")) * 100) / 100;
    const reason = String(fd.get("reason") || "other");
    const note = String(fd.get("note") ?? "").trim();
    const idem = String(fd.get("idem"));
    if (!(amount > 0)) failTo(back, "Enter a refund amount.");
    if (reason === "other" && !note) failTo(back, "Add a note when the reason is Other.");
    let already = 0;
    try { already = (await invoiceRefundState(inv, customerId)).refunded; } catch (err) { failTo(back, (err as Error).message); }
    // Over this person's limit (counting earlier refunds on the same payment) → a manager approves it.
    if (staff.role !== "manager" && already + amount > staff.refund_limit) {
      await setInboxState(`refund:${inv}:${idem}`, {
        kind: "refund_request", status: "open",
        payload: { invoice: inv, amount, reason, note, member_id: id, member_name: fullName, requested_by: staff.id, requested_by_name: staff.name },
      });
      await audit(staff, { action: "refund.requested", summary: `Asked a manager to refund ${money(amount)} (${already ? `${money(already)} already refunded, ` : ""}limit ${money(staff.refund_limit)})`, target_type: "invoice", target_id: inv, member_id: id, amount, stripe_id: inv });
      redirect(`${back}?ok=${encodeURIComponent(`${money(amount)} is over your limit, so a manager has been asked to approve it.`)}`);
    }
    try {
      const r = await refundInvoice(inv, amount, reason, note, idem, customerId);
      await audit(staff, { action: "refund", summary: `Refunded ${money(amount)} (${reason})${note ? `: ${note}` : ""}`, target_type: "invoice", target_id: inv, member_id: id, amount, stripe_id: r.id });
    } catch (err) {
      failTo(back, `Refund failed: ${(err as Error).message}`);
    }
    redirect(`${back}?ok=${encodeURIComponent(`Refunded ${money(amount)}.`)}`);
  }

  // ---------- subscriptions (what staff otherwise do in the Stripe dashboard) ----------
  async function addSub(fd: FormData) {
    "use server";
    const staff = await requireStaff("manage_billing");
    const price = String(fd.get("price") ?? "");
    let res;
    try {
      res = await addSubscription({
        customerId, memberId: id, staffName: staff.name,
        productId: String(fd.get("product") ?? ""),
        priceId: price === "custom" ? null : price || null,
        customAmount: price === "custom" ? Number(fd.get("custom_amount")) : null,
        customInterval: fd.get("custom_interval") === "year" ? "year" : "month",
        quantity: Number(fd.get("quantity") ?? 1),
        start: (["now", "next", "date"].includes(String(fd.get("start"))) ? String(fd.get("start")) : "now") as "now" | "next" | "date",
        day: String(fd.get("day") ?? ""),
        idem: String(fd.get("idem")),
      });
    } catch (err) {
      failTo(back, (err as Error).message);
    }
    await audit(staff, { action: res.startsAt ? "subscription.schedule" : "subscription.add", summary: res.summary, target_type: "subscription", target_id: res.id, member_id: id, amount: res.amount, stripe_id: res.id });
    redirect(`${back}?ok=${encodeURIComponent(`${res.summary}. Zoho will show it ${res.startsAt ? "once it starts" : "in a minute"}.`)}`);
  }

  async function endSub(when: "now" | "period_end", fd: FormData) {
    "use server";
    const staff = await requireStaff("manage_billing");
    const sub = String(fd.get("sub"));
    let label = "";
    let ends: string | null = null;
    try {
      label = await describeSubscription(customerId, sub);
      ({ ends } = await endSubscription(customerId, sub, when));
    } catch (err) {
      failTo(back, (err as Error).message);
    }
    const summary = when === "now" ? `Ended ${label} now` : `Set ${label} to end ${fmtDate(ends)}`;
    await audit(staff, { action: when === "now" ? "subscription.cancel" : "subscription.cancel_at_period_end", summary, target_type: "subscription", target_id: sub, member_id: id, stripe_id: sub });
    redirect(`${back}?ok=${encodeURIComponent(`${summary}.`)}`);
  }

  async function keepSub(fd: FormData) {
    "use server";
    const staff = await requireStaff("manage_billing");
    const sub = String(fd.get("sub"));
    let label = "";
    try {
      label = await describeSubscription(customerId, sub);
      await keepSubscription(customerId, sub);
    } catch (err) {
      failTo(back, (err as Error).message);
    }
    await audit(staff, { action: "subscription.keep", summary: `Took back the cancellation of ${label}: it keeps renewing`, target_type: "subscription", target_id: sub, member_id: id, stripe_id: sub });
    redirect(`${back}?ok=${encodeURIComponent(`${label} keeps renewing.`)}`);
  }

  async function cancelSched(fd: FormData) {
    "use server";
    const staff = await requireStaff("manage_billing");
    const sched = String(fd.get("sub"));
    const label = String(fd.get("label") ?? "subscription");
    try { await cancelScheduled(customerId, sched); } catch (err) { failTo(back, (err as Error).message); }
    await audit(staff, { action: "subscription.unschedule", summary: `Called off the scheduled ${label}`, target_type: "subscription", target_id: sched, member_id: id, stripe_id: sched });
    redirect(`${back}?ok=${encodeURIComponent(`Scheduled ${label} called off. Nothing was charged.`)}`);
  }

  async function approveRefund(fd: FormData) { "use server"; await decideRefund("approve", fd); }
  async function rejectRefund(fd: FormData) { "use server"; await decideRefund("reject", fd); }
  async function decideRefund(op: "approve" | "reject", fd: FormData) {
    "use server";
    const staff = await requireStaff("manage_staff"); // managers only
    const key = String(fd.get("key"));
    const row = await db.findOne("inbox_state", { item_key: key });
    if (!row || row.status !== "open") failTo(back, "That request was already handled.");
    const p = row!.payload as Record<string, unknown>;
    if (p.member_id !== id) failTo(back, "That request is for a different member.");
    if (op === "reject") {
      await setInboxState(key, { status: "done", note: `Rejected by ${staff.name}` });
      await audit(staff, { action: "refund.rejected", summary: `Rejected ${p.requested_by_name}'s refund request for ${money(Number(p.amount))}`, target_type: "invoice", target_id: String(p.invoice), member_id: id, amount: Number(p.amount) });
      redirect(`${back}?ok=Refund+request+rejected.`);
    }
    try {
      const r = await refundInvoice(String(p.invoice), Number(p.amount), String(p.reason), String(p.note ?? ""), key, customerId);
      await setInboxState(key, { status: "done", note: `Approved by ${staff.name}` });
      await audit(staff, { action: "refund", summary: `Approved and refunded ${money(Number(p.amount))} requested by ${p.requested_by_name} (${p.reason})`, target_type: "invoice", target_id: String(p.invoice), member_id: id, amount: Number(p.amount), stripe_id: r.id });
    } catch (err) {
      failTo(back, `Refund failed: ${(err as Error).message}`);
    }
    redirect(`${back}?ok=Refund+approved+and+sent.`);
  }

  // ---------- view ----------
  const idem = () => crypto.randomUUID();
  const subs = Array.isArray(subRows) ? subRows : [];
  const subsErr = !Array.isArray(subRows) ? subRows.error : null;
  const renewing = subs.filter((r) => r.kind === "subscription" && r.status === "active" && !r.endsAt && r.date).map((r) => r.date!);
  const nextBilling = renewing.length ? renewing.reduce((a, b) => (b < a ? b : a)) : null;
  const subLabel = (r: (typeof subs)[number]) => r.items.map((i) => i.label).join(" + ");
  const endSubNow = endSub.bind(null, "now");
  const endSubLater = endSub.bind(null, "period_end");
  const timeline = [
    ...signups.map((s) => ({ at: String(s.created_at), text: `Signed ${String(s.type).replace("-", " ")} agreement · ${money(Number(s.total ?? 0))}${s.coupon_code ? ` with ${s.coupon_code}` : ""} · ${String(s.status).replace("_", " ")}`, who: "Member" })),
    ...log.map((a) => ({ at: String(a.created_at), text: String(a.summary), who: String(a.staff_name ?? "Staff") })),
    ...(bill?.invoices ?? []).map((i) => ({ at: i.date, text: `Invoice ${money(i.amount)} · ${i.status}${i.refunded ? ` · ${money(i.refunded)} refunded` : ""}`, who: "Stripe" })),
    ...access24.map((r) => ({ at: String(r.created_at), text: `24-hour access request · ${r.status}`, who: "Member" })),
    ...history.map((h) => ({ at: String(h.created_at), text: `Lead status: ${h.status}`, who: String(h.changed_by ?? "") })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25);

  return (
    <>
      <PageHead
        title={fullName}
        sub={`${String(m.email ?? "")}${m.phone ? ` · ${m.phone}` : ""}${m.badge_number ? ` · Badge ${m.badge_number}` : ""}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(m.membership_status)}>{String(m.membership_status ?? "—")}</Badge>
            {can(me, "send_links") && customerId.startsWith("cus_") && <form action={sendCardLink}><button className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">Card-update link</button></form>}
            {customerId.startsWith("cus_") && <a href={stripeDashboardUrl(`customers/${customerId}`)} target="_blank" className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">Open in Stripe ↗</a>}
          </div>
        }
      />

      {sp.saved && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">Saved.</p>}
      {sp.ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{sp.ok}</p>}
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}
      {sp.converted && <p className="mb-4 rounded bg-sky-50 p-3 text-sky-800">Lead converted. Lead history has been carried over.</p>}
      {safeMemberLink(sp.link) && (
        <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sky-900">
          <p className="font-medium">{sp.linkFor === "card" ? "Card-update link ready" : "New payment link ready"}: send it to {String(m.email)}</p>
          <CopyLink url={safeMemberLink(sp.link)!} email={String(m.email ?? "")} subject={sp.linkFor === "card" ? "Update your NextFab payment card" : "Finish your NextFab membership payment"} />
          <p className="mt-1 text-xs">{sp.linkFor === "card" ? "The link is valid for a short time. Stripe retries the open invoice once the card is updated." : "The member's earlier payment link no longer works."}</p>
        </div>
      )}

      {/* Problems first, each with the button that fixes it */}
      <div className="mb-6 space-y-3">
        {m.membership_status === PENDING_GROUP && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <p className="flex-1"><b>Waiting for group approval.</b> Check with {group ? String(group.name) : "the group"} that this person belongs before approving.</p>
            {can(me, "approve_requests") && <form action={approveGroup}><ConfirmSubmit label="Approve group membership" tone="primary" confirm={`Make ${fullName} Active`} /></form>}
          </div>
        )}
        {bill?.failed && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-red-900">
            <p className="flex-1"><b>Last payment failed</b> · {money(bill.failed.amount)} on {fmtDate(bill.failed.date)} · {bill.failed.attempts} attempt{bill.failed.attempts === 1 ? "" : "s"}</p>
            {can(me, "send_links") && <form action={sendCardLink}><button className="rounded border border-red-300 bg-white px-3 py-1.5 text-sm">Card-update link</button></form>}
            {can(me, "view_payments") && (
              <form action={retry}>
                <input type="hidden" name="invoice" value={bill.failed.id} />
                <input type="hidden" name="idem" value={idem()} />
                <ConfirmSubmit label="Retry now" confirm={`Charge ${money(bill.failed.amount)} to ${bill.card ? `${bill.card.brand} ${bill.card.last4}` : "the card on file"}`} />
              </form>
            )}
          </div>
        )}
        {unpaid && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <p className="flex-1"><b>{unpaid.status === "pending_payment" ? "Didn't finish paying" : "Payment couldn't start"}</b> · signed {ago(unpaid.created_at)} · {String(unpaid.type).replace("-", " ")} sign-up · {money(Number(unpaid.total ?? 0))} due{unpaid.status === "pending_payment" ? ` · ${signupState(unpaid).key === "unpaid_link_expired" ? "payment link expired" : "payment link still works"}` : ""}{unpaid.integration_error ? ` · ${unpaid.integration_error}` : ""}</p>
            <Link href={`/admin/signups/${unpaid.id}`} className="rounded border border-amber-300 bg-white px-3 py-1.5 text-sm">Open sign-up</Link>
            {can(me, "send_links") && <form action={sendPaymentLink}><input type="hidden" name="signup" value={unpaid.id} /><button className="rounded bg-nf-navy px-3 py-1.5 text-sm text-white">New payment link</button></form>}
          </div>
        )}
        {neverPaid && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-gray-700">
            <p className="flex-1"><b>Never paid</b> · signed {fmtDate(neverPaid.created_at)} · {String(neverPaid.type).replace("-", " ")} sign-up · {money(Number(neverPaid.total ?? 0))}. Closed after a week without payment; kept for the records.</p>
            <Link href={`/admin/signups/${neverPaid.id}`} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">Open sign-up</Link>
            {can(me, "send_links") && <form action={sendPaymentLink}><input type="hidden" name="signup" value={neverPaid.id} /><button className="rounded bg-nf-navy px-3 py-1.5 text-sm text-white">Reopen with a new payment link</button></form>}
          </div>
        )}
        {bill && !bill.card && bill.subscription && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900"><b>No card on file.</b> Send a card-update link before the next invoice.</div>}
        {myRefundRequests.map((r) => {
          const p = r.payload as Record<string, unknown>;
          return (
            <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
              <p className="flex-1"><b>Refund waiting for a manager</b> · {money(Number(p.amount))} · {String(p.reason)}{p.note ? `: ${p.note}` : ""} · asked by {String(p.requested_by_name)}</p>
              {can(me, "manage_staff") && (
                <form action={rejectRefund} className="flex gap-2">
                  <input type="hidden" name="key" value={String(r.item_key)} />
                  <button formAction={rejectRefund} className="rounded border border-amber-300 bg-white px-3 py-1.5 text-sm">Reject</button>
                  <ConfirmSubmit formAction={approveRefund} label="Approve" confirm={`Refund ${money(Number(p.amount))} to ${fullName}`} />
                </form>
              )}
            </div>
          );
        })}
      </div>

      <div className="mb-6">
        <MemberBriefPanel memberId={id} email={String(m.email ?? "")} facts={memberFacts({ m, bill, requests, signups, access24, log, group, refundRequests, closedChecks: await closedDiscountChecks(signups) })} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_1fr_320px] [&>*]:min-w-0">
        <Card title="CRM record">
          <DL items={[
            ["Status", <Badge key="s" tone={statusTone(m.membership_status)}>{String(m.membership_status ?? "—")}</Badge>],
            ["Membership", m.membership_type as string],
            ["Member since", fmtDate(m.membership_start_date)],
            ["Group", group ? `${group.name}${group.is_subtenant ? " (subtenant)" : ""}` : null],
            ["24-hour access", m.access24_status as string],
            ["MMID / badge", [m.mmid, m.badge_number].filter(Boolean).join(" · ")],
            ["Hold tags out", Number(m.hold_tags_out ?? 0) > 0 ? <span key="h" className="font-medium text-amber-700">{String(m.hold_tags_out)}</span> : "None"],
            ["Cancellation", m.cancel_effective_date ? `Ends ${fmtDate(m.cancel_effective_date)}${m.cancel_reason ? ` · ${m.cancel_reason}` : ""}` : null],
            ["Lead source", m.lead_source as string],
            ["Owner", m.member_owner as string],
          ]} />
        </Card>

        <ZohoSyncCard table="members" id={id} path={`/admin/members/${id}`} canEdit={can(me, "edit_members")} />

        <Card title="Stripe billing">
          {!customerId.startsWith("cus_") ? (
            <p className="text-gray-400">No Stripe customer yet{unpaid ? ": the sign-up never reached payment." : "."}</p>
          ) : billErr ? (
            <p className="text-red-700">Couldn&apos;t load Stripe: {billErr}</p>
          ) : bill ? (
            <div className="space-y-3 text-sm">
              {bill.subscription ? (
                <>
                  <div className="flex items-center justify-between"><span className="text-gray-500">Subscription</span><Badge tone={bill.subscription.status === "active" ? "green" : bill.subscription.status === "past_due" ? "red" : "gray"}>{bill.subscription.status.replace("_", " ")}</Badge></div>
                  <ul className="space-y-1">{bill.subscription.items.map((it) => <li key={it.label} className="flex justify-between"><span>{it.label}</span><span>{money(it.amount)} / {it.interval}</span></li>)}</ul>
                  {bill.subscription.discounts.map((d) => <p key={d.name} className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">Discount: {d.code ?? d.name}</p>)}
                  {bill.subscription.cancelAt && <p className="rounded bg-amber-50 px-2 py-1 text-amber-800">Ends {fmtDate(bill.subscription.cancelAt)}</p>}
                </>
              ) : <p className="text-gray-400">No subscription.</p>}
              <div className="flex justify-between border-t pt-2"><span className="text-gray-500">Card</span><span>{bill.card ? `${bill.card.brand} •••• ${bill.card.last4} · ${bill.card.exp}` : "None"}</span></div>
              {bill.next && <div className="flex justify-between"><span className="text-gray-500">Next invoice</span><span>{money(bill.next.amount)} on {fmtDate(bill.next.date)}</span></div>}
            </div>
          ) : null}
        </Card>

        <div className="space-y-6">
          <Card title="Member photo">
            {photo && !String(m.photo_path).endsWith(".pdf") ? <img src={photo} alt={`Member photo of ${fullName}`} className="max-h-48 rounded" /> : <p className="text-gray-400">{photo ? <a href={photo} className="text-nf-blue underline">PDF</a> : "No photo"}</p>}
            <PhotoCheck kind="member" id={id} path={m.photo_path} />
          </Card>
        </div>
      </div>

      {customerId.startsWith("cus_") && (
        <section className="mt-6 rounded-lg border border-gray-200 bg-white">
          <h2 className="border-b px-5 py-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Subscriptions</h2>
          {subsErr && <p className="px-5 py-3 text-sm text-red-700">Couldn&apos;t load subscriptions: {subsErr}</p>}
          <ul className="divide-y divide-gray-100">
            {subs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  {r.items.map((i) => <p key={i.label}><span className="font-medium">{i.label}</span> <span className="text-gray-500">· {money(i.amount)} / {i.interval}</span></p>)}
                  <p className="text-xs text-gray-500">
                    {r.kind === "scheduled" ? `Starts ${fmtDate(r.date)}` : r.endsAt ? `Ends ${fmtDate(r.endsAt)}` : r.date ? `Renews ${fmtDate(r.date)}` : ""}
                    {r.membership && " · membership"}
                    {r.addedBy && ` · added by ${r.addedBy}`}
                  </p>
                </div>
                <Badge tone={r.kind === "scheduled" ? "amber" : r.status === "active" ? (r.endsAt ? "amber" : "green") : r.status === "past_due" || r.status === "unpaid" ? "red" : "gray"}>{r.kind === "scheduled" ? "scheduled" : r.endsAt ? "ending" : r.status.replace("_", " ")}</Badge>
                <a href={stripeDashboardUrl(r.kind === "scheduled" ? `subscription_schedules/${r.id}` : `subscriptions/${r.id}`)} target="_blank" className="text-xs text-nf-blue underline">Stripe ↗</a>
                {canBill && (
                  <form className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="sub" value={r.id} />
                    <input type="hidden" name="label" value={subLabel(r)} />
                    {r.kind === "scheduled" ? (
                      <ConfirmSubmit formAction={cancelSched} label="Call off" confirm={`Call off ${subLabel(r)} (nothing has been charged)`} />
                    ) : r.endsAt ? (
                      <ConfirmSubmit formAction={keepSub} tone="primary" label="Keep renewing" confirm={`Keep ${subLabel(r)} renewing`} />
                    ) : (
                      <>
                        {r.date && <ConfirmSubmit formAction={endSubLater} label="End at period end" confirm={`End ${subLabel(r)} on ${fmtDate(r.date)}${r.membership ? ". If it's their only membership, they become Cancelled then" : ""}`} />}
                        <ConfirmSubmit formAction={endSubNow} label="End now" confirm={`End ${subLabel(r)} today, with no refund for the rest of the period${r.membership ? ". If it's their only membership, they become Cancelled" : ""}`} />
                      </>
                    )}
                  </form>
                )}
              </li>
            ))}
            {!subs.length && !subsErr && <li className="px-5 py-3 text-sm text-gray-400">No subscriptions.</li>}
          </ul>
          {canBill && (
            <details className="border-t px-5 py-3" open={false}>
              <summary className="cursor-pointer text-sm text-nf-blue">Add a subscription…</summary>
              <div className="mt-3 max-w-lg">
                <AddSubscriptionForm action={addSub} catalog={catalog} idem={idem()} hasCard={Boolean(bill?.card)} nextBilling={nextBilling} memberName={fullName} />
              </div>
            </details>
          )}
        </section>
      )}

      {bill && bill.invoices.length > 0 && (
        <section className="mt-6 rounded-lg border border-gray-200 bg-white">
          <h2 className="border-b px-5 py-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Invoices</h2>
          <ul className="divide-y divide-gray-100">
            {bill.invoices.map((i) => {
              const left = Math.round((i.paid - i.refunded) * 100) / 100;
              return (
                <li key={i.id} className="px-5 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="w-28 text-gray-500">{fmtDate(i.date)}</span>
                    <span className="min-w-0 flex-1 truncate">{i.description || i.number}</span>
                    <span className="w-20 text-right font-medium">{money(i.amount)}</span>
                    <span className="w-36"><Badge tone={i.status === "paid" ? "green" : i.status === "open" ? (i.attempts ? "red" : "amber") : "gray"}>{i.status}{i.attempts && i.status === "open" ? ` · ${i.attempts} tries` : ""}</Badge>{i.refunded > 0 && <span className="ml-1 text-xs text-gray-500">−{money(i.refunded)}</span>}</span>
                    {i.pdf && <a href={i.pdf} target="_blank" className="text-nf-blue underline">PDF</a>}
                  </div>
                  {can(me, "refund") && i.status === "paid" && left > 0 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-nf-blue">Refund…</summary>
                      <RefundForm action={refund} invoice={i.id} idem={idem()} left={left} memberName={fullName} limit={me.role === "manager" ? null : me.refund_limit} />
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr] [&>*]:min-w-0">
        <Card title="Timeline">
          <ol className="space-y-2 text-sm">
            {timeline.map((t, n) => (
              <li key={n} className="flex gap-3"><span className="w-32 shrink-0 text-xs text-gray-400">{fmtDateTime(t.at)}</span><span className="flex-1">{t.text}</span><span className="text-xs text-gray-400">{t.who}</span></li>
            ))}
            {!timeline.length && <li className="text-gray-400">Nothing yet.</li>}
          </ol>
        </Card>
        <div className="space-y-6">
          <Card title="Requests">
            <ul className="mb-3 space-y-2 text-sm">
              {requests.map((r) => (
                <li key={r.id} className="flex justify-between gap-2">
                  <Link className="text-nf-blue" href={`/admin/requests#r-${r.id}`}>{REQUEST_LABEL[r.type as RequestType]} · {fmtDate(r.created_at)}</Link>
                  <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "gray" : "amber"}>{String(r.status).replace("_", " ")}</Badge>
                </li>
              ))}
              {!requests.length && <li className="text-gray-400">None</li>}
            </ul>
            {can(me, "create_records") && (
              <details>
                <summary className="cursor-pointer text-sm text-nf-blue">Log a request from the member…</summary>
                <div className="mt-3"><LogRequestForm action={logRequest} reasons={CANCEL_REASONS} plans={PLAN_CHOICES} addons={ADDON_CHOICES} inGroup={Boolean(m.group_id)} /></div>
              </details>
            )}
          </Card>
          <Card title="Sign-ups">
            <ul className="space-y-2 text-sm">
              {signups.map((s) => <li key={s.id} className="flex justify-between gap-2"><Link className="text-nf-blue" href={`/admin/signups/${s.id}`}>{fmtDate(s.created_at)} · {String(s.type)}</Link><span>{money(Number(s.total ?? 0))} <Badge tone={statusTone(s.status)}>{String(s.status).replace("_", " ")}</Badge></span></li>)}
              {!signups.length && <li className="text-gray-400">None</li>}
            </ul>
          </Card>
          <Card title="24-hour access requests">
            <ul className="space-y-2 text-sm">
              {access24.map((r) => <li key={r.id} className="flex justify-between gap-2"><Link className="text-nf-blue" href={`/admin/access24/${r.id}`}>{fmtDate(r.created_at)}</Link><Badge tone={statusTone(r.status)}>{String(r.status)}</Badge></li>)}
              {!access24.length && <li className="text-gray-400">None</li>}
            </ul>
          </Card>
          {juniors.length > 0 && (
            <Card title="Junior members">
              <ul className="text-sm">{juniors.map((j) => <li key={j.id}>{String(j.first_name)} {String(j.last_name)} · {fmtDate(j.dob)} <Badge tone={statusTone(j.status)}>{String(j.status)}</Badge></li>)}</ul>
            </Card>
          )}
        </div>
      </div>

      <details className="mt-6 rounded-lg border border-gray-200 bg-white p-5" open={Boolean(sp.e && !sp.ok)}>
        <summary className="cursor-pointer font-semibold">Edit member details</summary>
        <div className="mt-4">
          {can(me, "edit_members")
            ? <RecordForm sections={sections} values={m} action={save} submitLabel="Save Member" />
            : <p className="text-gray-500">Your role can view but not edit member details.</p>}
        </div>
      </details>
    </>
  );
}
