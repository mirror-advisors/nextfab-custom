// Staff-side subscription changes, the ones member services otherwise makes in the Stripe
// dashboard: start any product from NextFab's Stripe catalog (now, on the next billing date or on
// a set date), and end any one subscription (now or at the end of its period) without touching
// the rest. Zoho follows through the usual subscription webhook (zoho-subscriptions.ts): each
// subscription made here carries the member_id metadata that puts it in scope.
import "server-only";
import Stripe from "stripe";
import { stripe } from "./integration";
import { LIVE, membershipRank, periodEnd, productName } from "./member-subs";

const TZ = "America/New_York";

export type CatalogPrice = { id: string; amount: number; interval: string; intervalCount: number; label: string };
export type CatalogProduct = { id: string; name: string; prices: CatalogPrice[] };

const every = (interval: string, count: number) => (count > 1 ? `every ${count} ${interval}s` : interval);

let catalogCache: { at: number; data: CatalogProduct[] } | null = null;

/** Active products with at least one active recurring price, by name. Cached for 10 minutes. */
export async function billingCatalog(): Promise<CatalogProduct[]> {
  if (!stripe) return [];
  if (catalogCache && Date.now() - catalogCache.at < 10 * 60_000) return catalogCache.data;
  const byProduct = new Map<string, CatalogPrice[]>();
  for await (const p of stripe.prices.list({ active: true, type: "recurring", limit: 100 })) {
    if (p.currency !== "usd" || p.unit_amount == null || !p.recurring) continue;
    const product = typeof p.product === "string" ? p.product : p.product.id;
    const amount = p.unit_amount / 100;
    const list = byProduct.get(product) ?? [];
    list.push({ id: p.id, amount, interval: p.recurring.interval, intervalCount: p.recurring.interval_count, label: `${p.nickname ? `${p.nickname} · ` : ""}$${amount.toFixed(2)} / ${every(p.recurring.interval, p.recurring.interval_count)}` });
    byProduct.set(product, list);
  }
  const products: CatalogProduct[] = [];
  for await (const prod of stripe.products.list({ active: true, limit: 100 })) {
    const prices = byProduct.get(prod.id);
    if (prices?.length) products.push({ id: prod.id, name: prod.name, prices: prices.sort((a, b) => a.amount - b.amount) });
  }
  catalogCache = { at: Date.now(), data: products.sort((a, b) => a.name.localeCompare(b.name)) };
  return catalogCache.data;
}

export type SubRow = {
  id: string;
  kind: "subscription" | "scheduled";
  items: { label: string; amount: number; interval: string }[];
  status: string;
  membership: boolean;
  /** Subscription: end of the current period. Scheduled: the day it starts. */
  date: string | null;
  endsAt: string | null;
  addedBy: string | null;
};

const isoDay = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null);

async function itemRows(items: { price: Stripe.Price | string; quantity?: number | null }[]) {
  const out: SubRow["items"] = [];
  for (const it of items) {
    const price = typeof it.price === "string" ? await stripe!.prices.retrieve(it.price) : it.price;
    const name = await productName(price.product);
    const q = it.quantity ?? 1;
    out.push({ label: `${name}${q > 1 ? ` × ${q}` : ""}`, amount: ((price.unit_amount ?? 0) * q) / 100, interval: price.recurring ? every(price.recurring.interval, price.recurring.interval_count) : "once" });
  }
  return out;
}

/** Everything the customer is billed for or will be: live subscriptions and ones scheduled to start. */
export async function subscriptionRows(customerId: string): Promise<SubRow[]> {
  if (!stripe || !customerId.startsWith("cus_")) return [];
  const [subs, schedules] = await Promise.all([
    stripe.subscriptions.list({ customer: customerId, status: "all", limit: 50 }),
    stripe.subscriptionSchedules.list({ customer: customerId, limit: 20 }),
  ]);
  const rows: SubRow[] = [];
  for (const s of subs.data.filter((x) => [...LIVE, "incomplete", "paused"].includes(x.status)).sort((a, b) => a.created - b.created)) {
    const ranks = await Promise.all(s.items.data.map(membershipRank));
    rows.push({
      id: s.id, kind: "subscription", status: s.status, membership: ranks.some((r) => r > 0),
      items: await itemRows(s.items.data),
      date: isoDay(periodEnd(s)),
      endsAt: isoDay(s.cancel_at ?? (s.cancel_at_period_end ? periodEnd(s) : null)),
      addedBy: s.metadata.nf_staff_added ?? null,
    });
  }
  for (const sc of schedules.data.filter((x) => x.status === "not_started")) {
    const phase = sc.phases[0];
    if (!phase) continue;
    rows.push({
      id: sc.id, kind: "scheduled", status: "scheduled", membership: false,
      items: await itemRows(phase.items.map((i) => ({ price: i.price as Stripe.Price | string, quantity: i.quantity }))),
      date: isoDay(phase.start_date), endsAt: null, addedBy: sc.metadata?.nf_staff_added ?? null,
    });
  }
  return rows;
}

/** Midnight in Philadelphia on `day` (YYYY-MM-DD), as a Unix timestamp. */
export function startOfDayNY(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Pick a start date.");
  const guess = Date.parse(`${day}T05:00:00Z`); // midnight EST; 1 AM during daylight time
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(guess));
  return (guess - hour * 3_600_000) / 1000;
}

/** The card to bill: the one the member's subscriptions already use (what the billing card shows), else the customer's default, else any saved card. */
async function paymentMethod(customerId: string): Promise<string | null> {
  const subs = await stripe!.subscriptions.list({ customer: customerId, status: "active", limit: 20 });
  for (const s of [...subs.data].sort((a, b) => a.created - b.created)) {
    const pm = s.default_payment_method;
    if (pm) return typeof pm === "string" ? pm : pm.id;
  }
  const c = await stripe!.customers.retrieve(customerId);
  if ("deleted" in c) throw new Error("This Stripe customer was deleted.");
  const def = c.invoice_settings?.default_payment_method;
  if (def) return typeof def === "string" ? def : def.id;
  const pms = await stripe!.paymentMethods.list({ customer: customerId, limit: 1 });
  return pms.data[0]?.id ?? null;
}

export type AddInput = {
  customerId: string;
  memberId: string;
  staffName: string;
  productId: string;
  /** A catalog price, or null with customAmount for a one-off price on the product. */
  priceId: string | null;
  customAmount: number | null;
  customInterval: "month" | "year";
  quantity: number;
  start: "now" | "next" | "date";
  day: string;
  idem: string;
};

export type AddResult = { id: string; summary: string; amount: number; startsAt: string | null };

/** Starts (or schedules) one subscription. Nothing is created if the first charge is declined. */
export async function addSubscription(a: AddInput): Promise<AddResult> {
  if (!stripe) throw new Error("Stripe isn't configured.");
  if (!a.customerId.startsWith("cus_")) throw new Error("This member has no Stripe customer yet.");
  const catalog = await billingCatalog();
  const product = catalog.find((p) => p.id === a.productId);
  if (!product) throw new Error("Pick a product.");
  const quantity = Math.max(1, Math.min(50, Math.floor(a.quantity) || 1));

  let item: Stripe.SubscriptionCreateParams.Item;
  let unit: number;
  let every_: string;
  if (a.priceId) {
    const price = product.prices.find((p) => p.id === a.priceId);
    if (!price) throw new Error("That price isn't an active price of this product.");
    item = { price: price.id, quantity };
    unit = price.amount;
    every_ = every(price.interval, price.intervalCount);
  } else {
    const amt = Math.round(Number(a.customAmount) * 100);
    if (!Number.isFinite(amt) || amt < 0 || amt > 1_000_000) throw new Error("Enter a price between $0 and $10,000.");
    item = { price_data: { currency: "usd", product: product.id, unit_amount: amt, recurring: { interval: a.customInterval } }, quantity };
    unit = amt / 100;
    every_ = a.customInterval;
  }
  const total = Math.round(unit * quantity * 100) / 100;

  const pm = await paymentMethod(a.customerId);
  if (total > 0 && !pm) throw new Error("No card on file. Send the member a card-update link first.");

  let startAt: number | null = null;
  if (a.start === "next") {
    // Same rule as the form's date: only subscriptions that keep renewing (not ones set to end).
    const live = (await stripe.subscriptions.list({ customer: a.customerId, status: "active", limit: 20 })).data
      .filter((s) => !s.cancel_at_period_end && !s.cancel_at);
    const ends = live.map(periodEnd).filter((t) => t > Date.now() / 1000);
    if (!ends.length) throw new Error("The member has no active subscription with a next billing date. Pick a date instead.");
    startAt = Math.min(...ends);
  } else if (a.start === "date") {
    startAt = startOfDayNY(a.day);
    if (startAt <= Date.now() / 1000) throw new Error("The start date must be in the future. Use \"Now\" to start today.");
    if (startAt > Date.now() / 1000 + 365 * 86_400) throw new Error("The start date must be within a year.");
  }

  const metadata = { member_id: a.memberId, nf_staff_added: a.staffName };
  const what = `${product.name}${quantity > 1 ? ` × ${quantity}` : ""} at $${total.toFixed(2)} / ${every_}`;

  if (startAt === null) {
    let sub: Stripe.Subscription;
    try {
      sub = await stripe.subscriptions.create({
        customer: a.customerId,
        items: [item],
        ...(pm && { default_payment_method: pm }),
        // A declined first charge fails the call: no half-made subscription left behind.
        payment_behavior: "error_if_incomplete",
        metadata,
      }, { idempotencyKey: `staff-add:${a.idem}` });
    } catch (e) {
      if ((e as Stripe.errors.StripeError).type === "StripeCardError") {
        throw new Error(`The card on file was declined (${(e as Error).message.replace(/\.$/, "")}). Nothing was added. Send the member a card-update link.`);
      }
      throw e;
    }
    return { id: sub.id, summary: `Started ${what}`, amount: total, startsAt: null };
  }

  // Scheduled: a one-day phase that only sets the start (and so the billing day), then the
  // schedule releases it into an ordinary subscription that keeps renewing from that day.
  const phaseItem = a.priceId
    ? { price: a.priceId, quantity }
    : { price_data: { currency: "usd", product: product.id, unit_amount: Math.round(unit * 100), recurring: { interval: a.customInterval } }, quantity };
  const sched = await stripe.subscriptionSchedules.create({
    customer: a.customerId,
    start_date: startAt,
    end_behavior: "release",
    phases: [{ items: [phaseItem], duration: { interval: "day", interval_count: 1 }, ...(pm && { default_payment_method: pm }), metadata }],
    metadata,
  }, { idempotencyKey: `staff-add:${a.idem}` });
  const startsAt = new Date(startAt * 1000).toISOString();
  return { id: sched.id, summary: `Scheduled ${what}, starting ${new Date(startAt * 1000).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric" })}`, amount: total, startsAt };
}

async function ownSubscription(customerId: string, id: string) {
  const sub = await stripe!.subscriptions.retrieve(id);
  const cust = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  if (cust !== customerId) throw new Error("That subscription belongs to a different customer.");
  return sub;
}

export async function describeSubscription(customerId: string, id: string) {
  const sub = await ownSubscription(customerId, id);
  return (await itemRows(sub.items.data)).map((i) => i.label).join(" + ");
}

/** Ends one subscription now (no refund for the unused part) or at the end of its period. */
export async function endSubscription(customerId: string, id: string, when: "now" | "period_end") {
  const sub = await ownSubscription(customerId, id);
  if (!LIVE.includes(sub.status) && sub.status !== "incomplete" && sub.status !== "paused") throw new Error("That subscription has already ended.");
  if (when === "now") await stripe!.subscriptions.cancel(id);
  else await stripe!.subscriptions.update(id, { cancel_at_period_end: true });
  return { ends: when === "now" ? new Date().toISOString() : isoDay(periodEnd(sub)) };
}

/** Takes back an end-of-period cancellation. */
export async function keepSubscription(customerId: string, id: string) {
  const sub = await ownSubscription(customerId, id);
  if (!sub.cancel_at_period_end && !sub.cancel_at) throw new Error("That subscription isn't set to end.");
  // A set end date (cancel_at) is cleared with an empty value; the end-of-period flag with false.
  await stripe!.subscriptions.update(id, sub.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: "" });
}

/** Calls off a subscription that hasn't started yet. */
export async function cancelScheduled(customerId: string, id: string) {
  const sc = await stripe!.subscriptionSchedules.retrieve(id);
  const cust = typeof sc.customer === "string" ? sc.customer : sc.customer.id;
  if (cust !== customerId) throw new Error("That schedule belongs to a different customer.");
  if (sc.status !== "not_started") throw new Error("That subscription has already started; end it instead.");
  await stripe!.subscriptionSchedules.cancel(id);
}
