// This week vs last week, counted by code. The AI weekly summary only writes these up.
import { db } from "./store";
import { stripe } from "./integration";
import { failedInvoices } from "./admin-stripe";

const DAY = 86_400_000;
const inRange = (v: unknown, from: number, to: number) => {
  if (!v) return false;
  const t = new Date(String(v).length === 10 ? `${v}T12:00:00Z` : String(v)).getTime();
  return t >= from && t < to;
};
// Top 8 values, each clipped: lead sources and reasons are free text from public forms,
// so a spammer could otherwise make this list (and the AI prompt) huge.
const countBy = (rows: unknown[]) => {
  const m: Record<string, number> = {};
  for (const r of rows) { const k = String(r ?? "Not given").replace(/\s+/g, " ").trim().slice(0, 60) || "Not given"; m[k] = (m[k] ?? 0) + 1; }
  const sorted = Object.entries(m).sort((a, b) => b[1] - a[1]);
  const top = Object.fromEntries(sorted.slice(0, 8));
  const rest = sorted.slice(8).reduce((t, [, n]) => t + n, 0);
  return rest ? { ...top, "All others": rest } : top;
};
const pair = (a: number, b: number) => ({ this_week: a, last_week: b });

/** The 7 days ending now, and the 7 before. `week` labels the saved summary. */
export async function weeklyFacts(includeMoney: boolean) {
  const now = Date.now();
  const w1 = [now - 7 * DAY, now] as const, w0 = [now - 14 * DAY, now - 7 * DAY] as const;
  const [signups, members, requests, leads, access24] = await Promise.all([
    db.list("signups", { limit: 2000 }), db.list("members"), db.list("member_requests", { limit: 2000 }),
    db.list("leads", { limit: 2000 }), db.list("access24_requests", { limit: 500 }),
  ]);
  const both = <T,>(f: (from: number, to: number) => T) => [f(...w1), f(...w0)] as const;

  const [signed1, signed0] = both((a, b) => signups.filter((s) => inRange(s.created_at, a, b)).length);
  const [paid1, paid0] = both((a, b) => signups.filter((s) => inRange(s.paid_at, a, b)).length);
  const [joined1, joined0] = both((a, b) => members.filter((m) => inRange(m.membership_start_date, a, b)).length);
  const [ending1, ending0] = both((a, b) => members.filter((m) => inRange(m.cancel_effective_date, a, b)).length);
  const [cancelAsk1, cancelAsk0] = both((a, b) => requests.filter((r) => r.type === "cancel" && inRange(r.created_at, a, b)).length);
  const [leads1, leads0] = both((a, b) => leads.filter((l) => inRange(l.created_at, a, b)).length);
  const insuranceSoon = members.filter((m) => m.access24_status === "Approved" && inRange(m.coi_end_date, now, now + 30 * DAY)).length;
  const failed = await failedInvoices().catch(() => []);

  const facts: Record<string, unknown> = {
    period: { from: new Date(w1[0]).toISOString().slice(0, 10), to: new Date(w1[1]).toISOString().slice(0, 10) },
    sign_ups_signed: pair(signed1, signed0),
    sign_ups_paid: pair(paid1, paid0),
    new_members_started: pair(joined1, joined0),
    memberships_ending: pair(ending1, ending0),
    cancellation_requests: pair(cancelAsk1, cancelAsk0),
    cancellation_reasons_this_week: countBy(requests.filter((r) => r.type === "cancel" && inRange(r.created_at, ...w1)).map((r) => r.reason)),
    new_leads: pair(leads1, leads0),
    lead_sources_this_week: countBy(leads.filter((l) => inRange(l.created_at, ...w1)).map((l) => l.lead_source)),
    coupons_used_this_week: countBy(signups.filter((s) => s.coupon_code && inRange(s.paid_at, ...w1)).map((s) => String(s.coupon_code).toUpperCase())),
    right_now: {
      active_members: members.filter((m) => m.membership_status === "Active").length,
      signed_but_unpaid: signups.filter((s) => s.status === "pending_payment").length,
      open_member_requests: requests.filter((r) => r.status === "open" || r.status === "waiting_member").length,
      open_24_hour_requests: access24.filter((r) => ["Requested", "Safety Call Scheduled", "In Onboarding"].includes(String(r.status))).length,
      insurance_ending_within_30_days: insuranceSoon,
      failed_renewals_open: failed.length,
    },
  };

  if (includeMoney && stripe) {
    const sum = async (a: number, b: number) => {
      const created = { gte: Math.floor(a / 1000), lt: Math.floor(b / 1000) };
      const [paid, refunds] = await Promise.all([
        stripe!.invoices.list({ status: "paid", created, limit: 100 }).autoPagingToArray({ limit: 1000 }),
        stripe!.refunds.list({ created, limit: 100 }).autoPagingToArray({ limit: 1000 }),
      ]);
      return { collected: paid.reduce((t, i) => t + (i.amount_paid ?? 0), 0) / 100, refunded: refunds.reduce((t, r) => t + (r.amount ?? 0), 0) / 100 };
    };
    const [m1, m0] = await Promise.all([sum(...w1), sum(...w0)]);
    facts.money_usd = { collected: pair(m1.collected, m0.collected), refunded: pair(m1.refunded, m0.refunded), failed_renewals_open_amount: failed.reduce((t, i) => t + (i.amount_due ?? 0), 0) / 100 };
  }
  return facts;
}

/** Monday of the current week (New York), used to label the saved summary. */
export function weekLabel() {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
