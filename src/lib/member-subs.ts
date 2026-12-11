// A member's Stripe subscriptions. NextFab bills each add-on (24-hour access, credits, storage…)
// as its own subscription, next to the membership one: Zoho keeps one Subscription record per
// Stripe subscription (Stripe_ID is unique there), and its membership status only counts records
// whose product is a "Membership". So:
//   - everything that reads or changes billing works across all of a member's subscriptions;
//   - after a sign-up's Checkout, splitAddOns() moves each add-on off the membership
//     subscription onto its own, billed from the end of the period already paid (no double
//     charge, no credit). Off unless STRIPE_SPLIT_ADDONS=1.
import "server-only";
import Stripe from "stripe";
import { catalogPrices, stripe } from "./integration";
import { db } from "./store";
import type { QuoteLine } from "./pricing";

export const splitEnabled = () => process.env.STRIPE_SPLIT_ADDONS === "1";

/** Statuses where the member still has (or owes for) the subscription. */
export const LIVE: Stripe.Subscription.Status[] = ["active", "trialing", "past_due", "unpaid"];

// NextFab's own prices have no nf_ lookup keys, so fall back to the product name, the same rule
// Zoho's membership status uses ("Membership" anywhere in the name).
const MEMBERSHIP_KEY = /^nf_(plan_|discounted_|group_membership)/;
const productNames = new Map<string, { name: string; at: number }>();

export async function productName(product: string | Stripe.Product | Stripe.DeletedProduct): Promise<string> {
  if (typeof product !== "string") return "deleted" in product ? "" : product.name;
  const hit = productNames.get(product);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
  const p = await stripe!.products.retrieve(product);
  productNames.set(product, { name: p.name, at: Date.now() });
  return p.name;
}

/** Zoho's rule: any "Membership" product counts (that includes studio space, e.g. "Membership: Space (8'x8')"). */
export async function isMembershipItem(item: Stripe.SubscriptionItem): Promise<boolean> {
  return (await membershipRank(item)) > 0;
}

/**
 * How surely an item is the member's plan: 3 = our catalog plan, 2 = one of NextFab's plan
 * products, 1 = some other "Membership" product (studio space), 0 = not a membership.
 * Picking "the" membership subscription by rank keeps cancel / plan change off a studio rental.
 */
export async function membershipRank(item: Stripe.SubscriptionItem): Promise<number> {
  if (MEMBERSHIP_KEY.test(item.price.lookup_key ?? "")) return 3;
  if (item.price.lookup_key?.startsWith("nf_")) return 0;
  const name = await productName(item.price.product);
  if (/^membership:.*(month-to-month|annual|six[- ]month|group)/i.test(name)) return 2;
  return /membership/i.test(name) ? 1 : 0;
}

/** The membership subscription among these: highest-ranked item, oldest first on a tie. */
export async function pickMembership(subs: Stripe.Subscription[]): Promise<Stripe.Subscription | null> {
  let best: Stripe.Subscription | null = null;
  let bestRank = 0;
  for (const s of [...subs].sort((a, b) => a.created - b.created)) {
    for (const i of s.items.data) {
      const r = await membershipRank(i);
      if (r > bestRank) { best = s; bestRank = r; }
    }
  }
  return best;
}

export type MemberSubs = {
  all: Stripe.Subscription[];
  /** The live subscription that holds the member's plan (see pickMembership). */
  membership: Stripe.Subscription | null;
  /** Live subscriptions without a membership item. */
  addons: Stripe.Subscription[];
};

/** The customer's live subscriptions, split into the membership one and add-ons. */
export async function memberSubscriptions(customerId: string | null | undefined, statuses: Stripe.Subscription.Status[] = LIVE): Promise<MemberSubs> {
  const empty: MemberSubs = { all: [], membership: null, addons: [] };
  if (!stripe || !customerId?.startsWith("cus_")) return empty;
  const res = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 50 });
  const all = res.data.filter((s) => statuses.includes(s.status)).sort((a, b) => a.created - b.created);
  const membership = await pickMembership(all);
  return { all, membership, addons: all.filter((s) => s !== membership) };
}

export const periodEnd = (s: Stripe.Subscription) => Math.max(...s.items.data.map((i) => i.current_period_end ?? 0));
const pmId = (s: Stripe.Subscription) => (typeof s.default_payment_method === "string" ? s.default_payment_method : s.default_payment_method?.id) ?? undefined;

/**
 * Discounts to carry onto a split-off add-on, so the member pays what Checkout quoted.
 * Percent-off coupons that still run after the add-on's first bill are copied; amount-off ones
 * stay on the membership subscription only (copying would take the amount off twice).
 */
function carriedDiscounts(sub: Stripe.Subscription, productId: string, firstBill: number): { coupon: string }[] {
  const out: { coupon: string }[] = [];
  for (const d of sub.discounts ?? []) {
    if (typeof d === "string") continue;
    const c = (d as unknown as { source?: { coupon?: string | Stripe.Coupon } }).source?.coupon ?? (d as unknown as { coupon?: string | Stripe.Coupon }).coupon;
    if (!c || typeof c === "string" || !c.percent_off || c.duration === "once") continue;
    if (d.end && d.end <= firstBill) continue;
    if (c.applies_to?.products?.length && !c.applies_to.products.includes(productId)) continue;
    out.push({ coupon: c.id });
  }
  return out;
}

/** Add-on subscriptions the app made (split off a sign-up, or added by staff / a plan change). */
export const isAppAddon = (s: Stripe.Subscription) => Boolean(s.metadata.nf_split_from || s.metadata.nf_addon);

/** Add-on subscription params, billed from `anchor` (the end of the period already paid). */
export function addOnParams(from: Stripe.Subscription, item: { price: string; quantity?: number }, anchor: number, extraMeta: Record<string, string>): Stripe.SubscriptionCreateParams {
  return {
    customer: typeof from.customer === "string" ? from.customer : from.customer.id,
    items: [{ price: item.price, quantity: item.quantity ?? 1 }],
    default_payment_method: pmId(from),
    billing_cycle_anchor: anchor,
    metadata: {
      ...(from.metadata.signup_id && { signup_id: from.metadata.signup_id }),
      ...(from.metadata.member_id && { member_id: from.metadata.member_id }),
      ...extraMeta,
    },
  };
}

/**
 * Move each add-on off an app sign-up's subscription onto its own subscription. Safe to call
 * again (the webhook and the thank-you page both do): a moved item is found by its
 * nf_split_item metadata, and each create carries an idempotency key.
 * Returns the number of items moved.
 */
export async function splitAddOns(subscriptionId: string): Promise<number> {
  if (!stripe || !splitEnabled()) return 0;
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["discounts", "latest_invoice"] });
  if (!sub.metadata.signup_id || !["active", "trialing"].includes(sub.status) || sub.items.data.length < 2) return 0;
  // A bank debit leaves the first invoice processing for days, and it can still fail: split only
  // once it's paid (checkout.session.async_payment_succeeded → markPaid runs this again then).
  const inv = sub.latest_invoice;
  if (!inv || typeof inv === "string" || inv.status !== "paid") return 0;
  const flags = await Promise.all(sub.items.data.map(isMembershipItem));
  if (!flags.some(Boolean)) return 0; // nothing to keep as "the membership": leave it alone
  const moving = sub.items.data.filter((_, i) => !flags[i]);
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const existing = (await stripe.subscriptions.list({ customer, status: "all", limit: 50 })).data;

  let moved = 0;
  for (const item of moving) {
    const already = existing.find((s) => s.metadata.nf_split_item === item.id && s.status !== "incomplete_expired");
    if (!already) {
      const anchor = item.current_period_end;
      const productId = typeof item.price.product === "string" ? item.price.product : item.price.product.id;
      const params = addOnParams(sub, { price: item.price.id, quantity: item.quantity }, anchor, { nf_split_from: sub.id, nf_split_item: item.id });
      // Paid for this period at Checkout: no charge now, first bill at the anchor.
      params.proration_behavior = "none";
      const discounts = carriedDiscounts(sub, productId, anchor);
      if (discounts.length) params.discounts = discounts;
      try {
        await stripe.subscriptions.create(params, { idempotencyKey: `split:${item.id}` });
      } catch (e) {
        // Same key already in flight from the other caller: let that one finish.
        if ((e as Stripe.errors.StripeError).type === "StripeIdempotencyError") continue;
        throw e;
      }
    }
    await stripe.subscriptionItems.del(item.id, { proration_behavior: "none" }).catch((e: Stripe.errors.StripeError) => {
      if (e.code !== "resource_missing") throw e; // already removed by the other caller
    });
    moved++;
  }
  return moved;
}

/** A monthly add-on as its own subscription, billed from now (the Six-Month Bundle's add-ons, 24h access on it). */
export function monthlyAddOnParams(from: Stripe.Subscription, price: string, extraMeta: Record<string, string>): Stripe.SubscriptionCreateParams {
  const params = addOnParams(from, { price }, 0, extraMeta);
  delete params.billing_cycle_anchor;
  return params;
}

export const isSixMonth = (sub: Stripe.Subscription) =>
  sub.items.data.some((i) => i.price.recurring?.interval === "month" && i.price.recurring.interval_count === 6);

/**
 * Six-Month Bundle sign-ups: Checkout only holds the bundle (it can't mix 6-month and monthly
 * prices), so each monthly add-on the member chose starts here as its own subscription, charged
 * now to the card saved at Checkout, the way NextFab bills them today. Runs from the thank-you
 * page and the subscription webhook; a created one is found by its nf_signup_addon metadata and
 * each create carries an idempotency key. Not behind STRIPE_SPLIT_ADDONS. Returns the number started.
 */
export async function startMonthlyAddOns(subscriptionId: string): Promise<number> {
  if (!stripe) return 0;
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  const signupId = sub.metadata.signup_id;
  if (!signupId || !["active", "trialing"].includes(sub.status) || !isSixMonth(sub)) return 0;
  const inv = sub.latest_invoice;
  if (!inv || typeof inv === "string" || inv.status !== "paid") return 0; // a bank debit still clearing
  const signup = await db.get("signups", signupId);
  const wanted = ((signup?.quote_lines as QuoteLine[] | undefined) ?? []).filter((l) => l.monthly && l.key);
  if (!wanted.length) return 0;
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const existing = (await stripe.subscriptions.list({ customer, status: "all", limit: 50 })).data;
  const prices = await catalogPrices();
  let started = 0;
  for (const line of wanted) {
    const tag = `${signupId}:${line.key}`;
    if (existing.some((x) => x.metadata.nf_signup_addon === tag && x.status !== "incomplete_expired")) continue;
    const price = prices.get(line.key);
    if (!price) throw new Error(`Price nf_${line.key} isn't in the Stripe catalog`);
    try {
      await stripe.subscriptions.create(monthlyAddOnParams(sub, price.id, { nf_addon: line.key, nf_signup_addon: tag }), { idempotencyKey: `signup-addon:${tag}` });
      started++;
    } catch (e) {
      if ((e as Stripe.errors.StripeError).type === "StripeIdempotencyError") continue; // the other caller has it
      throw e;
    }
  }
  return started;
}
