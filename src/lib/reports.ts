// Reports for the staff console. Each report returns plain rows so the page can
// draw it and /admin/reports/export can download the same rows as CSV.
import Stripe from "stripe";
import { db } from "./store";
import { stripe, catalogNames } from "./integration";
import { listCoupons } from "./admin-stripe";

export type Report = { id: string; title: string; note?: string; columns: string[]; rows: (string | number)[][]; money?: boolean };

const monthKey = (d: unknown) => (d ? String(d).slice(0, 7) : "");
function lastMonths(n: number) {
  const out: string[] = [];
  const d = new Date();
  d.setUTCDate(1);
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    out.push(x.toISOString().slice(0, 7));
  }
  return out;
}
const label = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const daysAgo = (n: number) => Math.floor(Date.now() / 1000) - n * 86400;

export async function membershipByPlan(): Promise<Report> {
  const members = await db.list("members");
  const counts = new Map<string, number>();
  for (const m of members) if (m.membership_status === "Active") counts.set(String(m.membership_type || "Not set"), (counts.get(String(m.membership_type || "Not set")) ?? 0) + 1);
  return {
    id: "membership", title: "Active members by plan", columns: ["Plan", "Active members"],
    rows: [...counts].sort((a, b) => b[1] - a[1]),
  };
}

export async function joinsAndCancellations(): Promise<Report> {
  const members = await db.list("members");
  const months = lastMonths(6);
  const rows = months.map((ym) => {
    const joins = members.filter((m) => monthKey(m.membership_start_date) === ym).length;
    const cancels = members.filter((m) => monthKey(m.cancel_effective_date) === ym || (!m.cancel_effective_date && m.membership_status === "Cancelled" && monthKey(m.updated_at) === ym)).length;
    return [label(ym), joins, cancels, joins - cancels];
  });
  return { id: "joins", title: "Joins and cancellations, last 6 months", columns: ["Month", "Joined", "Cancelled", "Net"], rows };
}

export async function revenue(): Promise<Report> {
  if (!stripe) return { id: "revenue", title: "Monthly recurring revenue", columns: ["Item", "Subscriptions", "MRR ($)"], rows: [], note: "Stripe isn't connected." };
  const names = catalogNames();
  const subs: Stripe.Subscription[] = await stripe.subscriptions.list({ status: "active", limit: 100 }).autoPagingToArray({ limit: 1000 });
  const by = new Map<string, { n: number; mrr: number }>();
  for (const s of subs) for (const it of s.items.data) {
    const p = it.price;
    if (!p.recurring) continue;
    const perMonth = ((p.unit_amount ?? 0) * (it.quantity ?? 1)) / 100 / (p.recurring.interval === "year" ? 12 * p.recurring.interval_count : p.recurring.interval === "month" ? p.recurring.interval_count : 1);
    const key = (p.lookup_key && names[p.lookup_key.slice(3)]) || p.nickname || "Other";
    const cur = by.get(key) ?? { n: 0, mrr: 0 };
    by.set(key, { n: cur.n + 1, mrr: cur.mrr + perMonth });
  }
  const rows = [...by].sort((a, b) => b[1].mrr - a[1].mrr).map(([k, v]) => [k, v.n, Math.round(v.mrr * 100) / 100]);
  const total = rows.reduce((a, r) => a + Number(r[2]), 0);
  rows.push(["Total", subs.length, Math.round(total * 100) / 100]);
  return { id: "revenue", title: "Monthly recurring revenue (list prices)", note: "Six-month prices are counted per month. Coupons aren't taken off.", columns: ["Item", "Subscriptions", "MRR ($)"], rows, money: true };
}

export async function oneTimeAndRefunds(): Promise<Report> {
  const signups = await db.list("signups", { eq: { type: "maker-series" } });
  const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const maker = signups.filter((s) => s.status === "paid" && String(s.paid_at ?? "") >= since).reduce((a, s) => a + Number(s.total ?? 0), 0);
  let refunds = 0, refundCount = 0;
  if (stripe) {
    const list = await stripe.refunds.list({ created: { gte: daysAgo(90) }, limit: 100 }).autoPagingToArray({ limit: 1000 });
    refunds = list.filter((r) => r.status === "succeeded").reduce((a, r) => a + r.amount / 100, 0);
    refundCount = list.length;
  }
  return {
    id: "onetime", title: "One-time revenue and refunds, last 90 days", columns: ["Item", "Count", "Amount ($)"], money: true,
    rows: [["Maker Series courses paid", signups.filter((s) => s.status === "paid" && String(s.paid_at ?? "") >= since).length, Math.round(maker * 100) / 100], ["Refunds", refundCount, -Math.round(refunds * 100) / 100]],
  };
}

export async function signupFunnel(): Promise<Report> {
  const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const s = (await db.list("signups", { limit: 1000 })).filter((x) => String(x.created_at) >= since);
  const members = new Map((await db.list("members")).map((m) => [m.id, m]));
  const signed = s.length;
  const reachedPayment = s.filter((x) => x.stripe_session_id || ["pending_payment", "paid", "complete"].includes(String(x.status))).length;
  const paid = s.filter((x) => ["paid", "complete"].includes(String(x.status))).length;
  const active = s.filter((x) => ["paid", "complete"].includes(String(x.status)) && members.get(String(x.member_id))?.membership_status === "Active").length;
  const neverPaid = s.filter((x) => x.status === "never_paid").length;
  const pct = (n: number) => (signed ? `${Math.round((n / signed) * 100)}%` : "—");
  return {
    id: "funnel", title: "Sign-up funnel, last 90 days", note: "Starts at a signed agreement; the form doesn't record people who left before signing.",
    columns: ["Step", "People", "Of signed"],
    rows: [["Signed the agreement", signed, pct(signed)], ["Reached payment", reachedPayment, pct(reachedPayment)], ["Paid", paid, pct(paid)], ["Active member now", active, pct(active)], ["Never paid (closed after 7 days)", neverPaid, pct(neverPaid)]],
  };
}

export async function paymentHealth(): Promise<Report> {
  if (!stripe) return { id: "payments", title: "Payment health", columns: ["Outcome", "Invoices", "Amount ($)"], rows: [], note: "Stripe isn't connected." };
  const [inv, charges] = await Promise.all([
    stripe.invoices.list({ created: { gte: daysAgo(90) }, limit: 100, expand: ["data.payments"] }).autoPagingToArray({ limit: 2000 }),
    stripe.charges.list({ created: { gte: daysAgo(100) }, limit: 100 }).autoPagingToArray({ limit: 5000 }),
  ]);
  // Stripe leaves attempt_count at 1 after a manual retry, so "recovered" = a paid invoice whose payment had a failed charge first.
  const failedPi = new Set(charges.filter((c) => c.status === "failed").map((c) => (typeof c.payment_intent === "string" ? c.payment_intent : c.payment_intent?.id)).filter(Boolean));
  const piOf = (i: Stripe.Invoice) => {
    const p = (i as unknown as { payments?: { data?: Stripe.InvoicePayment[] } }).payments?.data?.find((x) => x.payment?.payment_intent)?.payment?.payment_intent;
    return typeof p === "string" ? p : p?.id;
  };
  const hadFailure = (i: Stripe.Invoice) => (i.attempt_count ?? 0) > 1 || failedPi.has(piOf(i) ?? "");
  const firstTry = inv.filter((i) => i.status === "paid" && i.amount_paid > 0 && !hadFailure(i));
  const recovered = inv.filter((i) => i.status === "paid" && hadFailure(i));
  const failing = inv.filter((i) => i.status === "open" && (i.attempt_count ?? 0) > 0);
  const lost = inv.filter((i) => i.status === "uncollectible" || (i.status === "void" && (i.attempt_count ?? 0) > 0));
  const sum = (xs: Stripe.Invoice[], f: (i: Stripe.Invoice) => number) => Math.round(xs.reduce((a, i) => a + f(i), 0)) / 100;
  return {
    id: "payments", title: "Payment health, last 90 days", columns: ["Outcome", "Invoices", "Amount ($)"], money: true,
    rows: [
      ["Paid first time", firstTry.length, sum(firstTry, (i) => i.amount_paid)],
      ["Recovered after a failed try", recovered.length, sum(recovered, (i) => i.amount_paid)],
      ["Still failing", failing.length, sum(failing, (i) => i.amount_due)],
      ["Lost (written off)", lost.length, sum(lost, (i) => i.amount_due)],
    ],
  };
}

export async function couponUse(): Promise<Report> {
  const coupons = await listCoupons().catch(() => []);
  return {
    id: "coupons", title: "Coupon use", columns: ["Code", "Discount", "Lasts", "Uses", "Status"],
    rows: coupons.filter((c) => c.uses > 0 || c.valid).sort((a, b) => b.uses - a.uses)
      .map((c) => [c.promos[0]?.code ?? c.id, c.off, c.duration, c.uses, !c.valid ? "Ended" : c.promos[0] && !c.promos[0].active ? "Paused" : "Active"]),
  };
}

export async function leadsBySource(): Promise<Report> {
  const leads = await db.list("leads");
  const by = new Map<string, { n: number; won: number }>();
  for (const l of leads) {
    const k = String(l.lead_source || "Not set");
    const cur = by.get(k) ?? { n: 0, won: 0 };
    by.set(k, { n: cur.n + 1, won: cur.won + (l.converted_at ? 1 : 0) });
  }
  return {
    id: "leads", title: "Leads by source", columns: ["Source", "Leads", "Became members", "Conversion"],
    rows: [...by].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [k, v.n, v.won, v.n ? `${Math.round((v.won / v.n) * 100)}%` : "—"]),
  };
}

export async function churnReasons(): Promise<Report> {
  const reqs = (await db.list("member_requests", { eq: { type: "cancel" } })).filter((r) => r.status !== "rejected");
  const by = new Map<string, number>();
  for (const r of reqs) by.set(String(r.reason || "No reason given"), (by.get(String(r.reason || "No reason given")) ?? 0) + 1);
  return { id: "churn", title: "Why members cancel", columns: ["Reason", "Requests"], rows: [...by].sort((a, b) => b[1] - a[1]) };
}

export const REPORTS: Record<string, { fn: () => Promise<Report>; revenue?: boolean }> = {
  membership: { fn: membershipByPlan },
  joins: { fn: joinsAndCancellations },
  revenue: { fn: revenue, revenue: true },
  onetime: { fn: oneTimeAndRefunds, revenue: true },
  funnel: { fn: signupFunnel },
  payments: { fn: paymentHealth, revenue: true },
  coupons: { fn: couponUse },
  leads: { fn: leadsBySource },
  churn: { fn: churnReasons },
};

export function toCsv(r: Report) {
  const esc = (v: string | number) => {
    // Text starting with = + - @ tab or CR could run as a formula in Excel/Sheets: prefix it with '.
    const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",\n\r]/.test(s) || s !== String(v) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [r.columns, ...r.rows].map((row) => row.map(esc).join(",")).join("\n") + "\n";
}
