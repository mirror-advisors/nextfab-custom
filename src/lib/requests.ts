// Member requests: cancellations, plan / add-on changes, leaving a group, anything else.
// They arrive from the member portal (its server code calls createRequest) or are logged by staff
// from Member 360. The portal never changes billing itself: staff approve here, and only
// then does the console change Stripe and the member record.
import Stripe from "stripe";
import { db, type Row } from "./store";
import { stripe, catalogPrices, catalogNames } from "./integration";
import { memberSubscriptions, periodEnd, productName, splitEnabled, addOnParams, monthlyAddOnParams, isAppAddon, type MemberSubs } from "./member-subs";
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
// A member can have several subscriptions: the membership one and an add-on subscription each
// (see member-subs.ts). Only catalog items (nf_ lookup keys) and add-ons the app split off are
// changed here; anything else on the customer (storage, studio space) is left alone and named.
type Line = { key: string; item: Stripe.SubscriptionItem; sub: Stripe.Subscription };
const keyOf = (i: Stripe.SubscriptionItem) => (i.price.lookup_key?.startsWith("nf_") ? i.price.lookup_key.slice(3) : "");
const isPlanKey = (k: string) => /^(plan_|discounted_)/.test(k);
const isAddonKey = (k: string) => k.startsWith("addon_");

/** Add-on subscriptions the app manages: split off a sign-up, or holding only catalog add-ons. */
function appAddon(s: Stripe.Subscription) {
  return isAppAddon(s) || s.items.data.every((i) => isAddonKey(keyOf(i)));
}

async function subsFor(member: Row): Promise<MemberSubs> {
  const subs = await memberSubscriptions(member.stripe_customer_id as string, ["active", "trialing", "past_due"]).catch(() => ({ all: [], membership: null, addons: [] }));
  await nameItems(subs);
  return subs;
}

/** Every item on the member's live subscriptions, with its catalog key ("" if not ours). */
function linesOf(subs: MemberSubs): Line[] {
  return subs.all.flatMap((sub) => sub.items.data.map((item) => ({ key: keyOf(item), item, sub })));
}

// Only NextFab's plan products, not e.g. "Membership: Space (8'x8')" (studio rental).
const MEMBERSHIP_NAME = /^membership:.*(month-to-month|annual|six[- ]month)/i;
// Product names, filled by nameItems() before anything is labelled.
const names_ = new Map<string, string>();
const itemName = (i: Stripe.SubscriptionItem) => names_.get(i.id) ?? i.price.nickname ?? "Item";
async function nameItems(subs: MemberSubs) {
  const names = catalogNames();
  for (const s of subs.all) for (const i of s.items.data) {
    const k = keyOf(i);
    names_.set(i.id, names[k] || (await productName(i.price.product).catch(() => "")) || i.price.nickname || "Item");
  }
}
const subLabel = (s: Stripe.Subscription) => s.items.data.map(itemName).join(" + ");

/** Target catalog keys for a plan change: the chosen plan plus its add-ons (always monthly, as on nextfab.com). */
function targetKeys(details: Record<string, unknown>, lines: Line[]) {
  const plan = String(details.plan ?? "");
  const six = plan === "plan_six_month";
  const addons = new Set(((details.addons as string[]) ?? []).filter((a) => !(six && a === "credits"))); // credits are in the bundle
  // 24-hour access is approved and billed separately: a plan change keeps it (on the new billing cycle).
  if (lines.some((l) => l.key.startsWith("addon_access24"))) addons.add("access24");
  return [plan, ...[...addons].map((a) => `addon_${a}`)];
}

/** Monthly ↔ six-month changes restart the billing period, so Stripe charges the new period now. */
function changesInterval(sub: Stripe.Subscription, newPrice: Stripe.Price | undefined) {
  const cur = sub.items.data.find((i) => isPlanKey(keyOf(i)))?.price ?? sub.items.data[0]?.price;
  const months = (p?: Stripe.Price | null) => (p?.recurring ? (p.recurring.interval === "year" ? 12 : 1) * p.recurring.interval_count : 0);
  return Boolean(newPrice && cur && months(cur) !== months(newPrice));
}

/** What a plan change does, as Stripe operations. Shared by the preview and the approval. */
async function planChangePlan(details: Record<string, unknown>, subs: MemberSubs) {
  const sub = subs.membership!;
  const lines = linesOf(subs);
  const keys = targetKeys(details, lines);
  const prices = await catalogPrices();
  const missing = keys.filter((k) => !prices.get(k));
  const newPeriod = changesInterval(sub, prices.get(keys[0]));
  const current = new Set(lines.map((l) => l.key).filter(Boolean));

  // On the membership subscription: swap the plan; add-ons that still live on it (not split) stay there.
  const membershipItems: Stripe.SubscriptionUpdateParams.Item[] = [
    ...sub.items.data
      .filter((i) => {
        const k = keyOf(i);
        if (k) return (isPlanKey(k) || isAddonKey(k)) && !keys.includes(k);
        return isLegacyPlan(i) && !current.has(keys[0]); // NextFab's own membership price, replaced by the new plan
      })
      .map((i) => ({ id: i.id, deleted: true as const })),
    ...(current.has(keys[0]) ? [] : [{ price: prices.get(keys[0])?.id ?? "" }]),
  ];
  const newAddons = keys.slice(1).filter((k) => !current.has(k));
  // On the Six-Month Bundle, monthly add-ons can't share its subscription: each starts as its own,
  // charged from today. Otherwise they go on their own subscription when splitting is on, billed
  // with the membership; or else onto the membership one, as before.
  const six = keys[0] === "plan_six_month";
  const startNow = six ? newAddons : [];
  if (!six && !splitEnabled()) membershipItems.push(...newAddons.map((k) => ({ price: prices.get(k)?.id ?? "" })));
  const separateNew = !six && splitEnabled() ? newAddons : [];
  // Add-ons being dropped that have a subscription of their own end at their period end.
  const endSubs = subs.addons.filter((s) => appAddon(s) && s.items.data.every((i) => isAddonKey(keyOf(i)) && !keys.includes(keyOf(i))));
  return { sub, keys, prices, missing, newPeriod, membershipItems, separateNew, startNow, endSubs, lines };
}

/** A membership item from NextFab's own prices (no nf_ lookup key): replaced by the new plan. */
function isLegacyPlan(i: Stripe.SubscriptionItem) {
  return !keyOf(i) && MEMBERSHIP_NAME.test(itemName(i));
}

export type Preview = {
  ok: boolean; problems: string[];
  lines: string[]; // what will happen, in plain words
  effective: string | null;
  amountToday?: number | null; nextAmount?: number | null;
};

const money = (n: number) => `$${n.toFixed(2)}`;

/** What approving this request would do, shown to staff before they click Approve. */
export async function previewRequest(req: Row, member: Row): Promise<Preview> {
  const problems: string[] = [];
  const lines: string[] = [];
  const subs = await subsFor(member);
  const sub = subs.membership;
  const type = req.type as RequestType;
  const names = catalogNames();

  if (type === "cancel") {
    const tags = Number(member.hold_tags_out ?? 0);
    if (tags > 0) problems.push(`${tags} hold tag${tags > 1 ? "s" : ""} still out. They must be returned before cancelling.`);
    const ending = subs.all.filter((s) => s === sub || appAddon(s));
    for (const s of subs.all.filter((x) => !ending.includes(x))) {
      lines.push(`Not changed: ${subLabel(s)} (separate subscription; cancel it in Stripe if it should end too).`);
    }
    if (sub) {
      const end = iso(periodEnd(sub));
      lines.unshift(`Stripe subscription set to end on ${end}; no more charges after that.`);
      for (const s of ending.filter((x) => x !== sub)) lines.splice(1, 0, `${subLabel(s)} also ends on ${iso(periodEnd(s))}.`);
      lines.push(`Member stays Active until ${end}, then becomes Cancelled automatically.`);
      return { ok: !problems.length, problems, lines, effective: end };
    }
    lines.unshift("No active Stripe membership subscription: the member record is set to Cancelled straight away.");
    return { ok: !problems.length, problems, lines, effective: new Date().toISOString().slice(0, 10) };
  }

  if (type === "plan_change") {
    const details = (req.details ?? {}) as Record<string, unknown>;
    if (!String(details.plan ?? "")) problems.push("No new plan chosen.");
    if (!sub) problems.push("No active subscription to change. Send a new sign-up link instead.");
    if (problems.length || !sub || !stripe) return { ok: false, problems, lines, effective: null };
    const p = await planChangePlan(details, subs);
    if (p.missing.length) problems.push(`Not in the Stripe catalog: ${p.missing.join(", ")}`);
    if (p.newPeriod && (p.keys.length > 1 || p.lines.some((l) => isAddonKey(l.key)) || subs.addons.some(appAddon))) {
      problems.push("This member has add-ons, and moving between monthly and six-month billing with add-ons isn't automated. Make this change in the Stripe dashboard.");
    }
    if (problems.length) return { ok: false, problems, lines, effective: null };
    if (!p.membershipItems.length && !p.separateNew.length && !p.startNow.length && !p.endSubs.length) return { ok: false, problems: ["That is already the member's plan."], lines, effective: null };
    lines.push(`From: ${p.lines.filter((l) => l.key || l.sub === sub).map((l) => itemName(l.item)).join(" + ")}`);
    lines.push(`To: ${p.keys.map((k) => names[k] ?? k).join(" + ")}`);
    const customer = String(member.stripe_customer_id);
    try {
      let amountToday = 0;
      let nextAmount: number | null = null;
      if (p.membershipItems.length && p.newPeriod) {
        // The billing period changes, so Stripe invoices the new period straight away, minus credit for unused time.
        const now = await stripe.invoices.createPreview({ customer, subscription: sub.id, subscription_details: { items: p.membershipItems, proration_behavior: "always_invoice" } });
        lines.push(`The billing period changes, so the member is charged ${money(now.amount_due / 100)} today (new period, minus credit for unused time), and the billing date moves to today.`);
        return { ok: true, problems, lines, effective: new Date().toISOString().slice(0, 10), amountToday: now.amount_due / 100, nextAmount: null };
      }
      if (p.membershipItems.length) {
        const preview = await stripe.invoices.createPreview({ customer, subscription: sub.id, subscription_details: { items: p.membershipItems, proration_behavior: "create_prorations" } });
        const prorations = preview.lines.data.filter((l) => (l as unknown as { parent?: { subscription_item_details?: { proration?: boolean } } }).parent?.subscription_item_details?.proration);
        const prorationTotal = prorations.reduce((a, l) => a + l.amount, 0) / 100;
        lines.push(prorationTotal >= 0
          ? `Prorated difference of ${money(prorationTotal)} added to the next membership invoice.`
          : `Credit of ${money(Math.abs(prorationTotal))} for unused time, taken off the next membership invoice.`);
        nextAmount = preview.amount_due / 100;
      }
      // A new add-on subscription is billed from the membership's renewal date; Stripe charges the
      // rest of the current period today. (Its preview API can't take a future anchor, so estimate.)
      const anchor = periodEnd(sub);
      const start = Math.min(...sub.items.data.map((i) => i.current_period_start ?? anchor));
      const share = anchor > start ? Math.max(0, anchor - Date.now() / 1000) / (anchor - start) : 0;
      for (const k of p.separateNew) {
        const today = Math.round(((p.prices.get(k)!.unit_amount ?? 0) * share)) / 100;
        amountToday += today;
        lines.push(`${names[k] ?? k}: its own subscription, about ${money(today)} today for the rest of this period, then billed with the membership from ${iso(anchor)}.`);
      }
      for (const k of p.startNow) {
        const today = (p.prices.get(k)!.unit_amount ?? 0) / 100;
        amountToday += today;
        lines.push(`${names[k] ?? k}: its own monthly subscription, ${money(today)} charged today, then every month.`);
      }
      for (const s of p.endSubs) lines.push(`${subLabel(s)} ends on ${iso(periodEnd(s))} (no credit for the rest of that period).`);
      return { ok: true, problems, lines, effective: new Date().toISOString().slice(0, 10), nextAmount, amountToday };
    } catch (err) {
      problems.push(`Stripe preview failed: ${(err as Error).message}`);
      return { ok: false, problems, lines, effective: null };
    }
  }

  if (type === "group_remove") {
    if (!member.group_id) problems.push("This member isn't in a group.");
    lines.push(sub ? "Their zero-cost group subscription ends now; the card on file isn't charged." : "No group subscription in Stripe.");
    const extra = subs.addons.filter(appAddon);
    if (extra.length) lines.push(`Their add-on subscription${extra.length > 1 ? "s end" : " ends"} now too.`);
    lines.push("Member is taken out of the group and set to Inactive.");
    return { ok: !problems.length, problems, lines, effective: new Date().toISOString().slice(0, 10) };
  }

  lines.push("Approving marks it done. Nothing in Stripe or the member record changes automatically.");
  return { ok: true, problems, lines, effective: null };
}

/** Apply an approved request to Stripe and the member record. Returns a one-line summary. */
export async function applyRequest(req: Row, member: Row, idem: string): Promise<{ summary: string; stripeRef: string | null; effective: string | null }> {
  const type = req.type as RequestType;
  const subs = await subsFor(member);
  const sub = subs.membership;
  const preview = await previewRequest(req, member);
  if (!preview.ok) throw new Error(preview.problems.join(" "));
  const name = `${member.first_name} ${member.last_name ?? ""}`.trim();

  if (type === "cancel") {
    if (sub && stripe) {
      await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, metadata: { nf_cancel_request: String(req.id) } }, { idempotencyKey: `cancel:${req.id}:${idem}` });
      for (const s of subs.addons.filter(appAddon)) {
        await stripe.subscriptions.update(s.id, { cancel_at_period_end: true, metadata: { nf_cancel_request: String(req.id) } }, { idempotencyKey: `cancel:${req.id}:${s.id}:${idem}` });
      }
      await db.update("members", member.id, { cancel_effective_date: preview.effective, cancel_reason: req.reason ?? null });
      return { summary: `Approved ${name}'s cancellation: ends ${preview.effective}`, stripeRef: sub.id, effective: preview.effective };
    }
    await db.update("members", member.id, { membership_status: "Cancelled", cancel_effective_date: preview.effective, cancel_reason: req.reason ?? null });
    return { summary: `Approved ${name}'s cancellation (no subscription): Cancelled now`, stripeRef: null, effective: preview.effective };
  }

  if (type === "plan_change" && sub && stripe) {
    const details = (req.details ?? {}) as Record<string, unknown>;
    const p = await planChangePlan(details, subs);
    if (p.membershipItems.length) {
      // pending_if_incomplete: if the immediate charge is declined, the plan doesn't switch.
      await stripe.subscriptions.update(sub.id, {
        items: p.membershipItems,
        proration_behavior: p.newPeriod ? "always_invoice" : "create_prorations",
        ...(p.newPeriod && { payment_behavior: "pending_if_incomplete" as const }),
      }, { idempotencyKey: `plan:${req.id}:${idem}` });
    }
    for (const k of p.separateNew) {
      const params = addOnParams(sub, { price: p.prices.get(k)!.id }, periodEnd(sub), { nf_addon: k, nf_request: String(req.id) });
      params.proration_behavior = "create_prorations";
      await stripe.subscriptions.create(params, { idempotencyKey: `plan:${req.id}:${k}:${idem}` });
    }
    for (const k of p.startNow) {
      await stripe.subscriptions.create(monthlyAddOnParams(sub, p.prices.get(k)!.id, { nf_addon: k, nf_request: String(req.id) }), { idempotencyKey: `plan:${req.id}:${k}:${idem}` });
    }
    for (const s of p.endSubs) {
      await stripe.subscriptions.update(s.id, { cancel_at_period_end: true, metadata: { nf_plan_request: String(req.id) } }, { idempotencyKey: `plan:${req.id}:${s.id}:${idem}` });
    }
    const plan = PLAN_CHOICES.find((c) => c.key === p.keys[0]);
    const addons = ((details.addons as string[]) ?? []);
    await db.update("members", member.id, { membership_type: plan?.label ?? member.membership_type });
    return { summary: `Changed ${name}'s plan to ${plan?.label ?? p.keys[0]}${addons.length ? ` + ${addons.join(", ")}` : ""}`, stripeRef: sub.id, effective: preview.effective };
  }

  if (type === "group_remove") {
    if (stripe) {
      if (sub) await stripe.subscriptions.cancel(sub.id, {}, { idempotencyKey: `leave:${req.id}:${idem}` });
      for (const s of subs.addons.filter(appAddon)) await stripe.subscriptions.cancel(s.id, {}, { idempotencyKey: `leave:${req.id}:${s.id}:${idem}` });
    }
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
  // An add-on or a duplicate ending must not cancel a member who still has a membership.
  const { membership, addons } = await memberSubscriptions(customerId);
  if (membership) return;
  // Add-ons used to sit on the membership subscription and end with it. Now they're separate, so
  // when the membership ends any other way (unpaid, cancelled in Stripe) they stop renewing too.
  for (const s of addons.filter((x) => isAppAddon(x) && !x.cancel_at_period_end)) {
    await stripe.subscriptions.update(s.id, { cancel_at_period_end: true, metadata: { nf_ended_with_membership: "1" } }, { idempotencyKey: `endaddon:${s.id}` });
  }
  if (m.cancel_effective_date || m.membership_status === "Active") await db.update("members", m.id, { membership_status: "Cancelled" });
}
