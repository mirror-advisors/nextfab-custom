// Member requests: cancellations, plan / add-on changes, leaving a group, anything else.
// They arrive from the member portal (its server code calls createRequest) or are logged by staff
// from Member 360. The portal never changes billing itself: staff approve here, and only
// then does the console change Stripe and the member record.
import Stripe from "stripe";
import { db, type Row } from "./store";
import { stripe, catalogPrices, catalogNames } from "./integration";
import { PLANS, DISCOUNT_PLANS, ADDONS, type AddonId, type PlanId, type DiscountPlanId } from "./pricing";

export type RequestType = "cancel" | "plan_change" | "group_remove" | "other";
export const REQUEST_LABEL: Record<RequestType, string> = {
  cancel: "Cancel membership",
  plan_change: "Change plan or add-ons",
  group_remove: "Leave group",
  other: "Other request",
};
export const CANCEL_REASONS = ["Moving away", "Cost", "Finished my project", "Not using it enough", "Switching to a group or studio", "Something else"];

/** Plans a member can move to, as catalog plan keys. */
export const PLAN_CHOICES: { key: string; label: string }[] = [
  ...(Object.keys(PLANS) as PlanId[]).filter((p) => p !== "discounted").map((p) => ({ key: `plan_${p}`, label: PLANS[p].label })),
  ...(Object.keys(DISCOUNT_PLANS) as DiscountPlanId[]).map((p) => ({ key: `discounted_${p}`, label: DISCOUNT_PLANS[p].label })),
];
export const ADDON_CHOICES = (["credits", "adobe", "shipping", "access24"] as AddonId[]).map((a) => ({ id: a, label: ADDONS[a].label }));

const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString().slice(0, 10) : null);

export async function createRequest(r: {
  memberId: string; type: RequestType; reason?: string | null; note?: string | null;
  details?: Record<string, unknown> | null; source: "portal" | "staff"; staffName?: string | null;
}) {
  if (!(await db.get("members", r.memberId))) throw new Error("Member not found");
  if (r.type === "cancel") {
    const open = await db.list("member_requests", { eq: { member_id: r.memberId, type: "cancel", status: "open" } });
    if (open.length) throw new Error("There's already an open cancellation request for this member.");
  }
  return db.insert("member_requests", {
    member_id: r.memberId, type: r.type, status: "open", source: r.source,
    reason: r.reason ?? null, note: r.note ?? null, details: r.details ?? null, created_by_name: r.staffName ?? null,
  });
}

// ---------- Stripe helpers ----------
async function activeSubscription(customerId: string | null | undefined): Promise<Stripe.Subscription | null> {
  if (!stripe || !customerId?.startsWith("cus_")) return null;
  const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 5 });
  return subs.data.find((s) => ["active", "trialing", "past_due"].includes(s.status)) ?? null;
}
const periodEnd = (s: Stripe.Subscription) => Math.max(...s.items.data.map((i) => i.current_period_end ?? 0));

/** Target catalog keys for a plan change: the chosen plan plus add-ons on the same billing cycle. */
function targetKeys(details: Record<string, unknown>, sub?: Stripe.Subscription | null) {
  const plan = String(details.plan ?? "");
  const six = plan === "plan_six_month";
  const addons = new Set(((details.addons as string[]) ?? []).filter((a) => !(six && a === "credits"))); // credits are in the bundle
  // 24-hour access is approved and billed separately: a plan change keeps it (on the new billing cycle).
  if (sub?.items.data.some((i) => i.price.lookup_key?.startsWith("nf_addon_access24"))) addons.add("access24");
  return [plan, ...[...addons].map((a) => (six ? `addon_${a}_6mo` : `addon_${a}`))];
}

/** Monthly ↔ six-month changes restart the billing period, so Stripe charges the new period now. */
function changesInterval(sub: Stripe.Subscription, newPrice: Stripe.Price | undefined) {
  const cur = sub.items.data.find((i) => i.price.lookup_key?.startsWith("nf_plan_") || i.price.lookup_key?.startsWith("nf_discounted_"))?.price ?? sub.items.data[0]?.price;
  const months = (p?: Stripe.Price | null) => (p?.recurring ? (p.recurring.interval === "year" ? 12 : 1) * p.recurring.interval_count : 0);
  return Boolean(newPrice && cur && months(cur) !== months(newPrice));
}

export type Preview = {
  ok: boolean; problems: string[];
  lines: string[]; // what will happen, in plain words
  effective: string | null;
  amountToday?: number | null; nextAmount?: number | null;
};

/** What approving this request would do, shown to staff before they click Approve. */
export async function previewRequest(req: Row, member: Row): Promise<Preview> {
  const problems: string[] = [];
  const lines: string[] = [];
  const sub = await activeSubscription(member.stripe_customer_id as string).catch(() => null);
  const type = req.type as RequestType;

  if (type === "cancel") {
    const tags = Number(member.hold_tags_out ?? 0);
    if (tags > 0) problems.push(`${tags} hold tag${tags > 1 ? "s" : ""} still out. They must be returned before cancelling.`);
    if (sub) {
      const end = iso(periodEnd(sub));
      lines.push(`Stripe subscription set to end on ${end}; no more charges after that.`);
      lines.push(`Member stays Active until ${end}, then becomes Cancelled automatically.`);
      return { ok: !problems.length, problems, lines, effective: end };
    }
    lines.push("No active Stripe subscription: the member record is set to Cancelled straight away.");
    return { ok: !problems.length, problems, lines, effective: new Date().toISOString().slice(0, 10) };
  }

  if (type === "plan_change") {
    const details = (req.details ?? {}) as Record<string, unknown>;
    const keys = targetKeys(details, sub);
    const prices = await catalogPrices();
    const names = catalogNames();
    const missing = keys.filter((k) => !prices.get(k));
    if (!keys[0]) problems.push("No new plan chosen.");
    if (missing.length) problems.push(`Not in the Stripe catalog: ${missing.join(", ")}`);
    if (!sub) problems.push("No active subscription to change. Send a new sign-up link instead.");
    if (problems.length || !sub || !stripe) return { ok: false, problems, lines, effective: null };
    const currentKeys = sub.items.data.map((i) => i.price.lookup_key?.slice(3) ?? i.price.id);
    const items = [
      ...sub.items.data.filter((i) => !keys.includes(i.price.lookup_key?.slice(3) ?? "")).map((i) => ({ id: i.id, deleted: true as const })),
      ...keys.filter((k) => !currentKeys.includes(k)).map((k) => ({ price: prices.get(k)!.id })),
    ];
    if (!items.length) return { ok: false, problems: ["That is already the member's plan."], lines, effective: null };
    lines.push(`From: ${currentKeys.map((k) => names[k] ?? k).join(" + ")}`);
    lines.push(`To: ${keys.map((k) => names[k] ?? k).join(" + ")}`);
    const newPeriod = changesInterval(sub, prices.get(keys[0]));
    try {
      if (newPeriod) {
        // The billing period changes, so Stripe invoices the new period straight away, minus credit for unused time.
        const now = await stripe.invoices.createPreview({
          customer: String(member.stripe_customer_id),
          subscription: sub.id,
          subscription_details: { items, proration_behavior: "always_invoice" },
        });
        lines.push(`The billing period changes, so the member is charged $${(now.amount_due / 100).toFixed(2)} today (new period, minus credit for unused time), and the billing date moves to today.`);
        return { ok: true, problems, lines, effective: new Date().toISOString().slice(0, 10), amountToday: now.amount_due / 100, nextAmount: null };
      }
      const preview = await stripe.invoices.createPreview({
        customer: String(member.stripe_customer_id),
        subscription: sub.id,
        subscription_details: { items, proration_behavior: "create_prorations" },
      });
      const prorations = preview.lines.data.filter((l) => (l as unknown as { parent?: { subscription_item_details?: { proration?: boolean } } }).parent?.subscription_item_details?.proration);
      const prorationTotal = prorations.reduce((a, l) => a + l.amount, 0) / 100;
      lines.push(prorationTotal >= 0
        ? `Prorated difference of $${prorationTotal.toFixed(2)} added to the next invoice.`
        : `Credit of $${Math.abs(prorationTotal).toFixed(2)} for unused time, taken off the next invoice.`);
      return { ok: true, problems, lines, effective: new Date().toISOString().slice(0, 10), nextAmount: preview.amount_due / 100, amountToday: 0 };
    } catch (err) {
      problems.push(`Stripe preview failed: ${(err as Error).message}`);
      return { ok: false, problems, lines, effective: null };
    }
  }

  if (type === "group_remove") {
    if (!member.group_id) problems.push("This member isn't in a group.");
    lines.push(sub ? "Their zero-cost group subscription ends now; the card on file isn't charged." : "No group subscription in Stripe.");
    lines.push("Member is taken out of the group and set to Inactive.");
    return { ok: !problems.length, problems, lines, effective: new Date().toISOString().slice(0, 10) };
  }

  lines.push("Approving marks it done. Nothing in Stripe or the member record changes automatically.");
  return { ok: true, problems, lines, effective: null };
}

/** Apply an approved request to Stripe and the member record. Returns a one-line summary. */
export async function applyRequest(req: Row, member: Row, idem: string): Promise<{ summary: string; stripeRef: string | null; effective: string | null }> {
  const type = req.type as RequestType;
  const sub = await activeSubscription(member.stripe_customer_id as string);
  const preview = await previewRequest(req, member);
  if (!preview.ok) throw new Error(preview.problems.join(" "));
  const name = `${member.first_name} ${member.last_name ?? ""}`.trim();

  if (type === "cancel") {
    if (sub && stripe) {
      await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, metadata: { nf_cancel_request: String(req.id) } }, { idempotencyKey: `cancel:${req.id}:${idem}` });
      await db.update("members", member.id, { cancel_effective_date: preview.effective, cancel_reason: req.reason ?? null });
      return { summary: `Approved ${name}'s cancellation: ends ${preview.effective}`, stripeRef: sub.id, effective: preview.effective };
    }
    await db.update("members", member.id, { membership_status: "Cancelled", cancel_effective_date: preview.effective, cancel_reason: req.reason ?? null });
    return { summary: `Approved ${name}'s cancellation (no subscription): Cancelled now`, stripeRef: null, effective: preview.effective };
  }

  if (type === "plan_change" && sub && stripe) {
    const details = (req.details ?? {}) as Record<string, unknown>;
    const keys = targetKeys(details, sub);
    const prices = await catalogPrices();
    const currentKeys = sub.items.data.map((i) => i.price.lookup_key?.slice(3) ?? i.price.id);
    const items = [
      ...sub.items.data.filter((i) => !keys.includes(i.price.lookup_key?.slice(3) ?? "")).map((i) => ({ id: i.id, deleted: true as const })),
      ...keys.filter((k) => !currentKeys.includes(k)).map((k) => ({ price: prices.get(k)!.id })),
    ];
    const newPeriod = changesInterval(sub, prices.get(keys[0]));
    // pending_if_incomplete: if the immediate charge is declined, the plan doesn't switch.
    await stripe.subscriptions.update(sub.id, {
      items,
      proration_behavior: newPeriod ? "always_invoice" : "create_prorations",
      ...(newPeriod && { payment_behavior: "pending_if_incomplete" as const }),
    }, { idempotencyKey: `plan:${req.id}:${idem}` });
    const plan = PLAN_CHOICES.find((p) => p.key === keys[0]);
    const addons = ((details.addons as string[]) ?? []);
    await db.update("members", member.id, { membership_type: plan?.label ?? member.membership_type });
    return { summary: `Changed ${name}'s plan to ${plan?.label ?? keys[0]}${addons.length ? ` + ${addons.join(", ")}` : ""}`, stripeRef: sub.id, effective: preview.effective };
  }

  if (type === "group_remove") {
    if (sub && stripe) await stripe.subscriptions.cancel(sub.id, {}, { idempotencyKey: `leave:${req.id}:${idem}` });
    const group = member.group_id ? await db.get("groups", String(member.group_id)) : null;
    await db.update("members", member.id, { group_id: null, membership_status: "Inactive" });
    if (group && group.contact_member_id === member.id) await db.update("groups", group.id, { contact_member_id: null });
    return { summary: `Removed ${name} from ${group?.name ?? "their group"}`, stripeRef: sub?.id ?? null, effective: preview.effective };
  }

  return { summary: `Approved ${name}'s request`, stripeRef: null, effective: null };
}

/** Called from the Stripe webhook when a subscription finally ends. */
export async function onSubscriptionEnded(customerId: string) {
  const m = await db.findOne("members", { stripe_customer_id: customerId });
  if (!m || !stripe) return;
  // Ending a duplicate or an add-on subscription must not cancel a member who still has one.
  const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 });
  if (subs.data.some((s) => ["active", "trialing", "past_due", "unpaid"].includes(s.status))) return;
  if (m.cancel_effective_date || m.membership_status === "Active") await db.update("members", m.id, { membership_status: "Cancelled" });
}
