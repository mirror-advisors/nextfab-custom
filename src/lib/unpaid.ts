// Unpaid sign-ups: someone signed the agreement but didn't finish paying on Stripe.
//
//   Payment page open          first 30 minutes after a payment link is made (not in the inbox yet)
//   Unpaid · link still works  the Stripe payment page hasn't expired yet  (inbox: follow up)
//   Unpaid · link expired      Stripe's page expired (24 h); send a new one (inbox: follow up)
//   Never paid                 closed 7 days after the last payment link; kept for reports,
//                              reopened by sending a new payment link
//
// The 7-day close runs whenever staff open the inbox, dashboard or sign-ups list
// (at most every 10 minutes per server), so it needs no scheduled job.
import { db, type Row } from "./store";

export const PAYING_NOW_MIN = 30;
export const NEVER_PAID_AFTER_DAYS = 7;
const DAY = 86_400_000;

export type SignupStateKey = "paying_now" | "unpaid_link_ok" | "unpaid_link_expired" | "never_paid" | "paid" | "complete" | "error" | "submitted";
export type SignupState = { key: SignupStateKey; label: string; tone: "green" | "amber" | "red" | "blue" | "gray" };

const ts = (v: unknown) => (v ? new Date(String(v)).getTime() : NaN);
/** When the current payment link was made (updated whenever a new link is created). */
export const linkMadeAt = (s: Row) => ts(s.updated_at) || ts(s.created_at);
/** When Stripe's payment page stops working (Stripe's default is 24 hours). */
export const linkExpiresAt = (s: Row) => ts(s.checkout_expires_at) || linkMadeAt(s) + DAY;

export function signupState(s: Row, now = Date.now()): SignupState {
  switch (s.status) {
    case "paid": return { key: "paid", label: "Paid", tone: "green" };
    case "complete": return { key: "complete", label: "Complete (no payment)", tone: "green" };
    case "never_paid": return { key: "never_paid", label: "Never paid", tone: "gray" };
    case "error": return { key: "error", label: "Couldn't start payment", tone: "red" };
    case "pending_payment": {
      const linkOk = now < linkExpiresAt(s);
      if (linkOk && now - linkMadeAt(s) < PAYING_NOW_MIN * 60_000) return { key: "paying_now", label: "Payment page open", tone: "blue" };
      return linkOk ? { key: "unpaid_link_ok", label: "Unpaid · link still works", tone: "amber" } : { key: "unpaid_link_expired", label: "Unpaid · link expired", tone: "red" };
    }
    default: return { key: "submitted", label: "Submitted", tone: "gray" };
  }
}

/** "2 days ago", "5 hours ago": for staff-facing text. */
export function ago(v: unknown, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - ts(v)) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

let lastSweep = 0;
/**
 * Close sign-ups whose last payment link is over 7 days old as "never paid". Their member
 * record goes from "Pending Payment" to "Never paid" unless they paid on another sign-up.
 * Written without the staff audit trail on purpose: the system does this, not a person.
 */
export async function closeStaleSignups(force = false) {
  if (!force && Date.now() - lastSweep < 10 * 60_000) return 0;
  lastSweep = Date.now();
  const cutoff = Date.now() - NEVER_PAID_AFTER_DAYS * DAY;
  const stale = (await db.list("signups", { eq: { status: "pending_payment" }, limit: 2000 })).filter((s) => linkMadeAt(s) < cutoff);
  for (const s of stale) {
    await db.rawUpdate("signups", s.id, { status: "never_paid" });
    if (!s.member_id) continue;
    const m = await db.get("members", String(s.member_id));
    if (m?.membership_status !== "Pending Payment") continue;
    const others = await db.list("signups", { eq: { member_id: m.id } });
    if (others.some((o) => o.id !== s.id && ["paid", "complete", "pending_payment"].includes(String(o.status)))) continue;
    await db.rawUpdate("members", m.id, { membership_status: "Never paid" });
  }
  return stale.length;
}
