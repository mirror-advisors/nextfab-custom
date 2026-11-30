// "Needs attention": one list of everything waiting on staff. Items are worked out
// live from the sign-ups, 24-hour requests and Stripe, so they disappear on their own
// once the problem is fixed. inbox_state remembers who owns an item and whether it
// was snoozed or marked done; it also holds manual items such as refund requests.
import { db, type Row } from "./store";
import { failedInvoices, memberByCustomer } from "./admin-stripe";
import { ago, closeStaleSignups, signupState, PAYING_NOW_MIN } from "./unpaid";

export type InboxKind = "payment_failed" | "unpaid_signup" | "signup_error" | "access24" | "refund_request" | "member_request" | "group_approval" | "discount_check" | "orientation";

export const KIND_LABEL: Record<InboxKind, string> = {
  payment_failed: "Payment failed",
  unpaid_signup: "Unpaid sign-up",
  signup_error: "Sign-up error",
  access24: "24-hour request",
  refund_request: "Refund approval",
  member_request: "Member request",
  group_approval: "Group approval",
  discount_check: "Discount proof",
  orientation: "Book orientation",
};

export type InboxItem = {
  key: string;
  kind: InboxKind;
  title: string;
  detail: string;
  memberId: string | null;
  memberName: string;
  amount: number | null;
  since: string; // ISO time the problem started
  href: string; // where the fix happens
  owner: string | null;
  status: "open" | "snoozed" | "done";
  payload?: Record<string, unknown>;
};

const UNPAID_AFTER_MIN = PAYING_NOW_MIN;
const name = (r: Row | null | undefined) => (r ? `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim() || String(r.email ?? "") : "Unknown");

export async function inboxItems(): Promise<InboxItem[]> {
  await closeStaleSignups().catch((err) => console.error("[unpaid] couldn't close stale sign-ups", err));
  const [signups, access24, state, invoices, requests, pendingGroup, activeMembers] = await Promise.all([
    db.list("signups", { limit: 300 }),
    db.list("access24_requests", { eq: { status: "Requested" } }),
    db.list("inbox_state", { limit: 500 }),
    failedInvoices().catch(() => []),
    db.list("member_requests", { eq: { status: "open" } }),
    db.list("members", { eq: { membership_status: "Pending Approval" } }),
    db.list("members", { eq: { membership_status: "Active" } }),
  ]);
  // Look up every member, customer and group in one parallel round instead of one at a time
  // (each lookup is a network trip to the database).
  const cusOf = (inv: (typeof invoices)[number]) => (typeof inv.customer === "string" ? inv.customer : inv.customer?.id);
  const memberIds = [...new Set([...access24, ...requests].map((r) => String(r.member_id)))];
  const groupIds = [...new Set(pendingGroup.map((m) => m.group_id).filter(Boolean).map(String))];
  const [byCustomer, byId, groups] = await Promise.all([
    Promise.all(invoices.map((inv) => memberByCustomer(cusOf(inv)))),
    Promise.all(memberIds.map((id) => db.get("members", id))).then((rows) => new Map(memberIds.map((id, i) => [id, rows[i]]))),
    Promise.all(groupIds.map((id) => db.get("groups", id))).then((rows) => new Map(groupIds.map((id, i) => [id, rows[i]]))),
  ]);
  const items: Omit<InboxItem, "owner" | "status">[] = [];
  const cutoff = Date.now() - UNPAID_AFTER_MIN * 60_000;

  for (const s of signups) {
    if (s.integration_status === "Error") {
      items.push({
        key: `signup-error:${s.id}`, kind: "signup_error", title: "Sign-up couldn't start payment",
        detail: String(s.integration_error ?? "Integration error"), memberId: (s.member_id as string) ?? null,
        memberName: name(s), amount: Number(s.total ?? 0), since: String(s.updated_at ?? s.created_at), href: `/admin/signups/${s.id}`,
      });
    } else if (s.status === "pending_payment" && new Date(String(s.updated_at ?? s.created_at)).getTime() < cutoff) {
      items.push({
        key: `signup-unpaid:${s.id}`, kind: "unpaid_signup", title: "Didn't finish paying",
        detail: `Signed ${ago(s.created_at)} · ${signupState(s).key === "unpaid_link_expired" ? "payment link expired, send a new one" : "payment link still works"} · ${String(s.type).replace("-", " ")} sign-up${s.coupon_code ? ` · coupon ${s.coupon_code}` : ""}`,
        memberId: (s.member_id as string) ?? null, memberName: name(s), amount: Number(s.total ?? 0),
        since: String(s.updated_at ?? s.created_at), href: `/admin/signups/${s.id}`,
      });
    }
    // Discounted memberships are charged the lower price at once; someone should check the proof.
    if (s.discount_type && ["paid", "complete"].includes(String(s.status))) {
      items.push({
        key: `discount:${s.id}`, kind: "discount_check", title: "Discounted membership: check the proof",
        detail: `${String(s.discount_type)}${s.discount_proof_path ? " · proof uploaded" : s.discount_proof_link ? " · proof is a link" : " · no proof on file"}`,
        memberId: (s.member_id as string) ?? null, memberName: name(s), amount: null,
        since: String(s.paid_at ?? s.updated_at ?? s.created_at), href: `/admin/signups/${s.id}`,
      });
    }
  }

  for (const [i, inv] of invoices.entries()) {
    const m = byCustomer[i];
    items.push({
      key: `invoice:${inv.id}`, kind: "payment_failed", title: "Renewal payment failed",
      detail: `${inv.attempt_count} attempt${inv.attempt_count === 1 ? "" : "s"}${inv.last_finalization_error?.message ? ` · ${inv.last_finalization_error.message}` : ""}`,
      memberId: m?.id ?? null, memberName: m ? name(m) : inv.customer_email ?? "Unknown customer",
      amount: (inv.amount_due ?? 0) / 100, since: new Date((inv.created ?? 0) * 1000).toISOString(),
      href: m ? `/admin/members/${m.id}` : "/admin/payments",
    });
  }

  for (const r of access24) {
    const m = byId.get(String(r.member_id)) ?? null;
    items.push({
      key: `access24:${r.id}`, kind: "access24", title: "New 24-hour access request", detail: "Needs a safety call",
      memberId: m?.id ?? null, memberName: name(m), amount: null, since: String(r.created_at), href: `/admin/access24/${r.id}`,
    });
  }

  // New members need a New Member Orientation (tour + safety basics; badge pickup) before
  // using the shop. Replaces Zoho's front-desk onboarding task. Clears itself once staff
  // enter the orientation date on the member's record. Only members who joined in the last
  // 60 days, so older members with no date on file don't flood the list.
  const recent = Date.now() - 60 * 86_400_000;
  for (const m of activeMembers) {
    if (m.orientation_date) continue;
    const joined = String(m.membership_start_date ?? m.created_at ?? "");
    if (!joined || new Date(joined.length === 10 ? `${joined}T12:00:00Z` : joined).getTime() < recent) continue;
    items.push({
      key: `orientation:${m.id}`, kind: "orientation", title: "New member: book their orientation",
      detail: `${String(m.membership_type ?? "Member")} · joined ${joined.slice(0, 10)} · clears when the orientation date is set on their record`,
      memberId: m.id, memberName: name(m), amount: null, since: String(m.created_at ?? joined), href: `/admin/members/${m.id}`,
    });
  }

  for (const m of pendingGroup) {
    const g = m.group_id ? groups.get(String(m.group_id)) ?? null : null;
    items.push({
      key: `group:${m.id}`, kind: "group_approval", title: "Joined a group: confirm they belong", detail: g ? String(g.name) : "Group",
      memberId: m.id, memberName: name(m), amount: null, since: String(m.updated_at ?? m.created_at), href: `/admin/members/${m.id}`,
    });
  }

  for (const r of requests) {
    const m = byId.get(String(r.member_id)) ?? null;
    const LABEL: Record<string, string> = { cancel: "Wants to cancel", plan_change: "Wants to change plan", group_remove: "Leaving their group", other: "Has a request" };
    items.push({
      key: `request:${r.id}`, kind: "member_request", title: LABEL[String(r.type)] ?? "Has a request",
      detail: [r.reason, r.note].filter(Boolean).join(" · ") || `From the ${r.source === "staff" ? "front desk" : "member portal"}`,
      memberId: m?.id ?? null, memberName: name(m), amount: null, since: String(r.created_at), href: `/admin/requests#r-${r.id}`,
    });
  }

  for (const st of state) {
    if (st.kind !== "refund_request") continue;
    const p = (st.payload ?? {}) as Record<string, unknown>;
    items.push({
      key: String(st.item_key), kind: "refund_request", title: `Refund over ${String(p.requested_by_name ?? "staff")}'s limit`,
      detail: `${String(p.reason ?? "")}${p.note ? ` · ${p.note}` : ""}`, memberId: (p.member_id as string) ?? null,
      memberName: String(p.member_name ?? "Unknown"), amount: Number(p.amount ?? 0), since: String(st.created_at),
      href: `/admin/members/${p.member_id}`, payload: p,
    });
  }

  const byKey = new Map(state.map((s) => [String(s.item_key), s]));
  const now = Date.now();
  return items
    .map((it) => {
      const st = byKey.get(it.key);
      let status = (st?.status as InboxItem["status"]) ?? "open";
      if (status === "snoozed" && st?.snoozed_until && new Date(String(st.snoozed_until)).getTime() < now) status = "open";
      return { ...it, owner: (st?.owner_name as string) ?? null, status };
    })
    .sort((a, b) => a.since.localeCompare(b.since));
}

// Short-lived count for the sidebar badge, so every page load doesn't call Stripe.
let countCache: { at: number; n: number } | null = null;
export async function openCount(): Promise<number> {
  if (countCache && Date.now() - countCache.at < 60_000) return countCache.n;
  const n = (await inboxItems().catch(() => [])).filter((i) => i.status === "open").length;
  countCache = { at: Date.now(), n };
  return n;
}
export const resetInboxCount = () => { countCache = null; };

export async function setInboxState(key: string, patch: Record<string, unknown>) {
  const row = await db.findOne("inbox_state", { item_key: key });
  if (row) await db.update("inbox_state", row.id, patch);
  else await db.insert("inbox_state", { item_key: key, ...patch });
  resetInboxCount();
}
