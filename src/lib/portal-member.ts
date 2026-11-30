// The signed-in member, in the shape the portal pages render (the same shape as the demo
// personas in portal-mock.ts). Server-only.
//
// Identity comes only from the session cookie (portal-auth.ts). Billing is read from
// Stripe with the member's own customer ID. Help-desk tickets (Zoho Desk) and building
// notices aren't connected yet, so real members see none.
import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { db, type Row } from "./store";
import { stripe, siteUrl } from "./integration";
import { customerBilling, ensurePortalConfig } from "./admin-stripe";
import { sessionMember } from "./portal-auth";
import { currentPersona, demoEnabled, type Billing, type Persona } from "./portal-mock";
import { applyDemoState, readDemoState } from "./portal-demo";

const str = (v: unknown) => (v == null ? "" : String(v));
const today = () => new Date().toISOString().slice(0, 10);

function addMonths(date: string, n: number) {
  const d = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

function access24(m: Row): Persona["access24"] {
  const s = str(m.access24_status);
  const start = str(m.membership_start_date);
  const eligibleFrom = start ? addMonths(start, 2) : "";
  if (s === "Approved") return { status: "Approved", eligibleFrom, note: "24-hour access is active. Use the safety buddy finder before after-hours work." };
  if (s === "Requested" || s === "In Onboarding") return { status: "Applied", eligibleFrom, note: "Your application is in progress. Member Services will contact you about the safety call and insurance certificate." };
  if (eligibleFrom && eligibleFrom <= today() && m.membership_status === "Active")
    return { status: "Eligible", eligibleFrom, note: "You've been a member for two months. Apply to start safety onboarding." };
  return { status: "Not eligible yet", eligibleFrom, note: "24-hour access opens after two months of active membership." };
}

function toPersona(m: Row, group: Row | null): Persona {
  const kind: Persona["kind"] = group ? (group.is_subtenant ? "subtenant" : "group") : "individual";
  const tags = Number(m.hold_tags_out ?? 0);
  const address = [m.address_line1, m.address_line2, [m.city, m.state].filter(Boolean).join(", "), m.postal_code].filter(Boolean).join(", ");
  return {
    id: "maria", // persona id is only meaningful in demo mode
    label: "",
    first: str(m.preferred_name || m.first_name),
    last: str(m.last_name),
    email: str(m.email),
    phone: str(m.phone),
    address,
    emergency: [[m.ec_first_name, m.ec_last_name].filter(Boolean).join(" "), m.ec_phone].filter(Boolean).join(" · "),
    memberNumber: str(m.mmid) || "pending",
    status: str(m.membership_status || "Unpaid") as Persona["status"],
    type: str(m.membership_type || (kind === "subtenant" ? "Subtenant" : kind === "group" ? "Group" : "Membership")),
    startDate: str(m.membership_start_date || m.created_at),
    kind,
    groupName: group ? str(group.name) : undefined,
    isGroupContact: Boolean(group && group.contact_member_id === m.id),
    storage: tags > 0 ? [{ label: `${tags} hold tag${tags > 1 ? "s" : ""} out (storage)`, held: true }] : [],
    access24: access24(m),
    tickets: [],
    workshop: kind === "subtenant" && group ? { name: str(group.name), lease: "Leased workshop", notices: [] } : undefined,
    demo: false,
  };
}

export type PortalMember = Persona & { memberId: string | null; groupId: string | null; stripeCustomerId: string | null };

/** The signed-in member (or demo persona), or null. Cached per request. */
export const currentMember = cache(async (): Promise<PortalMember | null> => {
  const m = await sessionMember();
  if (m) {
    const group = m.group_id ? await db.get("groups", String(m.group_id)) : null;
    const cus = str(m.stripe_customer_id);
    return { ...toPersona(m, group), memberId: m.id, groupId: group?.id ?? null, stripeCustomerId: cus.startsWith("cus_") ? cus : null };
  }
  if (demoEnabled() && (await cookies()).has("nf_portal_demo")) {
    const p = await currentPersona();
    return { ...applyDemoState(p, await readDemoState(p.id)), memberId: null, groupId: null, stripeCustomerId: null };
  }
  return null;
});

/** Use at the top of every portal page and server action. */
export async function requireMember(): Promise<PortalMember> {
  const me = await currentMember();
  if (!me) redirect("/portal/login");
  return me;
}

// ---------- billing ----------
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function invoiceStatus(status: string, attempts: number) {
  if (status === "open" && attempts > 0) return "Failed";
  if (status === "uncollectible") return "Failed";
  return cap(status || "open");
}

/** The member's plan, card and invoices from Stripe. Null if they have no Stripe billing. */
export const memberBilling = cache(async (me: PortalMember): Promise<Billing | null> => {
  if (me.demo) return me.billing ?? null;
  if (!me.stripeCustomerId) return null;
  const b = await customerBilling(me.stripeCustomerId).catch((err) => {
    console.error("[portal] billing lookup failed", err);
    return null;
  });
  if (!b) return null;
  const items = b.subscription?.items ?? [];
  const planItem = items.find((i) => i.label.startsWith("Membership")) ?? items[0];
  const per = (i: { interval: string }) => (i.interval === "one-time" ? "one-time" : i.interval);
  const d = b.subscription?.discounts[0];
  return {
    plan: planItem
      ? { label: planItem.label.replace(/^Membership:\s*/, "") + " membership", amount: planItem.amount, per: per(planItem) }
      : { label: me.type, amount: 0, per: "month" },
    addons: items.filter((i) => i !== planItem).map((i) => ({ label: i.label.replace(/^Add-on:\s*/, ""), amount: i.amount, per: per(i) })),
    coupon: d ? { code: d.code ?? d.name, text: d.name, ends: "Applied by Stripe on each eligible invoice" } : undefined,
    nextCharge: b.next ? { date: b.next.date, amount: b.next.amount } : null,
    card: b.card ?? undefined,
    alert: b.failed ? "failed" : !b.card ? "no-card" : undefined,
    endsOn: b.subscription?.cancelAt ?? null,
    invoices: b.invoices
      .filter((i) => i.status !== "draft")
      .map((i) => ({
        id: i.id, date: i.date, amount: i.amount, status: invoiceStatus(i.status, i.attempts),
        description: i.description, pdf: i.pdf, hostedUrl: i.hostedUrl,
      })),
  };
});

// ---------- Stripe Customer Portal ----------
// Uses the console's locked-down configuration: members can update their card and see
// invoices there, nothing else. Cancelling and plan changes go through staff (member requests),
// and email can't change because it is the member's sign-in.
/** A one-time link into Stripe's hosted Customer Portal for this member. */
export async function billingPortalUrl(me: PortalMember): Promise<string> {
  if (me.demo) return "/portal/billing/stripe";
  if (!stripe || !me.stripeCustomerId) throw new Error("No Stripe billing on this account.");
  const session = await stripe.billingPortal.sessions.create({
    customer: me.stripeCustomerId,
    configuration: await ensurePortalConfig(),
    return_url: `${siteUrl()}/portal/billing`,
  });
  return session.url;
}

// ---------- group roster (group contacts only) ----------
export async function groupRoster(me: PortalMember): Promise<{ id: string; name: string; status: string; joined: string }[]> {
  if (me.demo) return (me.roster ?? []).map((r) => ({ id: r.name, ...r }));
  if (!me.isGroupContact || !me.groupId) return [];
  const rows = await db.list("members", { eq: { group_id: me.groupId }, order: "created_at", ascending: true });
  return rows.map((r) => ({
    id: r.id,
    name: `${str(r.preferred_name || r.first_name)} ${str(r.last_name)}`.trim(),
    status: str(r.membership_status || "Unpaid"),
    joined: str(r.membership_start_date || r.created_at),
  }));
}

// ---------- account requests ----------
// Staff handle these in the console (/admin/requests). The portal reads and creates them
// with the same code, always for the member in the session.
export type RequestType = "cancel" | "plan_change" | "group_remove" | "other";
export type RequestStatus = "open" | "waiting_member" | "approved" | "rejected";
export type MemberRequest = {
  id: string; type: RequestType; status: RequestStatus; reason: string | null; note: string | null;
  details: { plan?: string; addons?: string[] } | null; reply: string | null;
  effective_date: string | null; created_at: string; decided_at: string | null;
};

/** The member's requests to staff, newest first. Null if they couldn't be loaded. */
export const memberRequests = cache(async (me: PortalMember): Promise<MemberRequest[] | null> => {
  if (me.demo) return (await readDemoState(me.id)).requests;
  if (!me.memberId) return [];
  try {
    const rows = await db.list("member_requests", { eq: { member_id: me.memberId }, order: "created_at" });
    return rows.map((r) => ({
      id: r.id, type: r.type as RequestType, status: r.status as RequestStatus,
      reason: (r.reason as string) ?? null, note: (r.note as string) ?? null,
      details: (r.details as MemberRequest["details"]) ?? null, reply: (r.decision_note as string) ?? null,
      effective_date: (r.effective_date as string) ?? null, created_at: r.created_at, decided_at: (r.decided_at as string) ?? null,
    }));
  } catch (err) {
    console.error("[portal] couldn't load requests", err);
    return null;
  }
});
