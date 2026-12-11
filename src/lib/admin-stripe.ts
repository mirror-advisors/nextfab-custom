// Stripe actions for the staff console. Server-only.
// Every money action takes an idempotency key (from the form that triggered it), so a
// double-click or a re-submitted form never refunds, charges or creates twice.
import Stripe from "stripe";
import { mainUrl } from "./main-site";
import { stripe, stripeMode, catalogPrices, productId, catalogNames, runIntegration } from "./integration";
import { db, type Row } from "./store";
import { pickMembership, splitEnabled, memberSubscriptions, periodEnd, addOnParams, LIVE, isSixMonth, monthlyAddOnParams } from "./member-subs";

export { stripeMode };
const cents = (n: number) => Math.round(n * 100);
const dollars = (n: number | null | undefined) => (n ?? 0) / 100;

function need(): Stripe {
  if (!stripe) throw new Error("Stripe isn't connected. Set STRIPE_SECRET_KEY.");
  return stripe;
}

// ---------- reading a member's billing ----------
export type InvoiceRow = {
  id: string; number: string | null; date: string; amount: number; paid: number; refunded: number;
  status: string; attempts: number; description: string; pdf: string | null; hostedUrl: string | null; paymentIntent: string | null;
};
export type Billing = {
  customerId: string;
  subscription: null | {
    id: string; status: string; cancelAt: string | null;
    items: { label: string; amount: number; interval: string }[];
    discounts: { name: string; code: string | null }[];
  };
  card: null | { brand: string; last4: string; exp: string };
  next: null | { date: string; amount: number };
  invoices: InvoiceRow[];
  failed: InvoiceRow | null;
};

const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : "");

function piOf(inv: Stripe.Invoice): string | null {
  const pays = (inv as unknown as { payments?: { data?: Stripe.InvoicePayment[] } }).payments?.data ?? [];
  for (const p of pays) {
    const pi = p.payment?.payment_intent;
    if (pi) return typeof pi === "string" ? pi : pi.id;
  }
  return null;
}

function intervalLabel(p: Stripe.Price) {
  if (!p.recurring) return "one-time";
  return p.recurring.interval_count > 1 ? `${p.recurring.interval_count} ${p.recurring.interval}s` : p.recurring.interval;
}

export async function customerBilling(customerId: string): Promise<Billing | null> {
  if (!stripe || !customerId.startsWith("cus_")) return null;
  const names = catalogNames();
  const [subs, invoices, charges, customer] = await Promise.all([
    stripe.subscriptions.list({ customer: customerId, status: "all", limit: 50, expand: ["data.discounts", "data.default_payment_method"] }),
    stripe.invoices.list({ customer: customerId, limit: 12, expand: ["data.payments"] }),
    stripe.charges.list({ customer: customerId, limit: 30 }),
    stripe.customers.retrieve(customerId, { expand: ["invoice_settings.default_payment_method"] }),
  ]);
  const refundedByPi = new Map<string, number>();
  for (const c of charges.data) {
    const pi = typeof c.payment_intent === "string" ? c.payment_intent : c.payment_intent?.id;
    if (pi) refundedByPi.set(pi, (refundedByPi.get(pi) ?? 0) + dollars(c.amount_refunded));
  }

  // Add-ons are separate subscriptions (member-subs.ts): show every live one, with the
  // membership subscription as "the" subscription (status, end date, Stripe link).
  const live = subs.data.filter((s) => [...LIVE, "incomplete"].includes(s.status)).sort((a, b) => a.created - b.created);
  const sub = (await pickMembership(live)) ?? live[0] ?? subs.data[0] ?? null;
  const shown = live.length ? live : sub ? [sub] : [];
  let card: Billing["card"] = null;
  const pm = (sub?.default_payment_method as Stripe.PaymentMethod | null)
    ?? (!("deleted" in customer) ? (customer.invoice_settings?.default_payment_method as Stripe.PaymentMethod | null) : null);
  if (pm && typeof pm !== "string" && pm.card) card = { brand: pm.card.brand, last4: pm.card.last4, exp: `${String(pm.card.exp_month).padStart(2, "0")}/${String(pm.card.exp_year).slice(-2)}` };
  if (!card) {
    const pms = await stripe.paymentMethods.list({ customer: customerId, type: "card", limit: 1 });
    const c = pms.data[0]?.card;
    if (c) card = { brand: c.brand, last4: c.last4, exp: `${String(c.exp_month).padStart(2, "0")}/${String(c.exp_year).slice(-2)}` };
  }

  // Next charge: the earliest upcoming invoice across live subscriptions; add-ons renewing the
  // same day are added in (they're billed together with the membership after a sign-up).
  let next: Billing["next"] = null;
  const upcoming = await Promise.all(shown
    .filter((s) => ["active", "trialing", "past_due"].includes(s.status) && !s.cancel_at_period_end)
    .map((s) => stripe!.invoices.createPreview({ customer: customerId, subscription: s.id }).catch(() => null)));
  const dates = upcoming
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => ({ at: iso(p.next_payment_attempt ?? p.period_end), amount: dollars(p.amount_due) }));
  if (dates.length) {
    const first = dates.reduce((a, b) => (b.at < a.at ? b : a));
    next = { date: first.at, amount: dates.filter((d) => d.at.slice(0, 10) === first.at.slice(0, 10)).reduce((a, d) => a + d.amount, 0) };
  }

  const rows: InvoiceRow[] = invoices.data.map((inv) => {
    const pi = piOf(inv);
    return {
      id: inv.id!, number: inv.number, date: iso(inv.created), amount: dollars(inv.total), paid: dollars(inv.amount_paid),
      refunded: pi ? refundedByPi.get(pi) ?? 0 : 0, status: inv.status ?? "", attempts: inv.attempt_count ?? 0,
      description: inv.lines?.data.map((l) => l.description).filter(Boolean).join(", ") || inv.description || "",
      pdf: inv.invoice_pdf ?? null, hostedUrl: inv.hosted_invoice_url ?? null, paymentIntent: pi,
    };
  });

  return {
    customerId,
    subscription: sub && {
      id: sub.id,
      status: sub.status,
      cancelAt: sub.cancel_at ? iso(sub.cancel_at) : null,
      items: shown.flatMap((x) => x.items.data).map((it) => ({
        label: (it.price.lookup_key && names[it.price.lookup_key.slice(3)]) || it.price.nickname || "Item",
        amount: dollars(it.price.unit_amount) * (it.quantity ?? 1),
        interval: intervalLabel(it.price),
      })),
      discounts: shown.flatMap((x) => x.discounts ?? []).filter((d): d is Stripe.Discount => typeof d !== "string").map((d) => {
        const src = (d as unknown as { source?: { coupon?: string | Stripe.Coupon } }).source?.coupon ?? (d as unknown as { coupon?: string | Stripe.Coupon }).coupon;
        const name = typeof src === "string" ? src : src?.name ?? src?.id ?? "Discount";
        const promo = d.promotion_code;
        return { name, code: typeof promo === "string" ? null : promo?.code ?? null };
      }),
    },
    card,
    next,
    invoices: rows,
    failed: rows.find((r) => r.status === "open" && r.attempts > 0) ?? null,
  };
}

// ---------- actions ----------
const customerOf = (inv: Stripe.Invoice) => (typeof inv.customer === "string" ? inv.customer : inv.customer?.id);

/** Charge an open invoice again. Only for the member whose page the button is on. */
export async function retryInvoice(invoiceId: string, idem: string, expectedCustomer: string) {
  const s = need();
  const inv = await s.invoices.retrieve(invoiceId);
  if (customerOf(inv) !== expectedCustomer) throw new Error("That invoice doesn't belong to this member.");
  return s.invoices.pay(invoiceId, {}, { idempotencyKey: `retry:${invoiceId}:${idem}` });
}

/** What's been paid and refunded on an invoice, after checking it's this member's. */
export async function invoiceRefundState(invoiceId: string, expectedCustomer: string) {
  const s = need();
  const inv = await s.invoices.retrieve(invoiceId, { expand: ["payments"] });
  if (customerOf(inv) !== expectedCustomer) throw new Error("That invoice doesn't belong to this member.");
  const pi = piOf(inv);
  if (!pi) throw new Error("This invoice has no card payment to refund.");
  const charges = (await s.charges.list({ payment_intent: pi, limit: 10 })).data.filter((c) => c.status === "succeeded");
  const paid = charges.reduce((a, c) => a + c.amount, 0) / 100;
  const refunded = charges.reduce((a, c) => a + c.amount_refunded, 0) / 100;
  return { pi, paid, refunded, left: Math.round((paid - refunded) * 100) / 100 };
}

/** Refund part or all of an invoice's payment. Amount in dollars. */
export async function refundInvoice(invoiceId: string, amount: number, reason: string, note: string, idem: string, expectedCustomer: string) {
  const s = need();
  const { pi, left } = await invoiceRefundState(invoiceId, expectedCustomer);
  if (cents(amount) <= 0) throw new Error("Enter an amount above $0.");
  if (cents(amount) > cents(left)) throw new Error(`Only $${left.toFixed(2)} of this payment is left to refund.`);
  const stripeReason = reason === "duplicate" ? "duplicate" : reason === "fraud" ? "fraudulent" : "requested_by_customer";
  return s.refunds.create(
    { payment_intent: pi, amount: cents(amount), reason: stripeReason, metadata: { nf_reason: reason, nf_note: note.slice(0, 450), invoice: invoiceId } },
    { idempotencyKey: `refund:${invoiceId}:${idem}` },
  );
}

/** A Stripe-hosted page where the member updates their card (Customer Portal, card flow only). */
export async function cardUpdateLink(customerId: string) {
  const s = need();
  const configuration = await ensurePortalConfig();
  const session = await s.billingPortal.sessions.create({
    customer: customerId,
    configuration,
    return_url: mainUrl("home"),
    flow_data: { type: "payment_method_update" },
  });
  return session.url;
}

// Shared with the member portal (src/lib/portal-member.ts): card update and invoice history
// only. Cancelling, plan changes and email changes go through staff, never through Stripe.
let portalConfigId: string | null = null;
export async function ensurePortalConfig() {
  if (portalConfigId) return portalConfigId;
  const s = need();
  const list = await s.billingPortal.configurations.list({ active: true, limit: 50 });
  const found = list.data.find((c) => c.metadata?.nf === "card_update");
  if (found) return (portalConfigId = found.id);
  const created = await s.billingPortal.configurations.create({
    business_profile: { headline: "NextFab membership billing" },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: { enabled: false },
      subscription_cancel: { enabled: false },
      subscription_update: { enabled: false },
    },
    metadata: { nf: "card_update" },
  });
  return (portalConfigId = created.id);
}

/** New Checkout for an unpaid sign-up (expires the old one). Returns the URL to send the member. */
export async function freshPaymentLink(signupId: string) {
  const s = await db.get("signups", signupId);
  if (!s) throw new Error("Sign-up not found.");
  if (s.status === "paid" || s.status === "complete") throw new Error("This sign-up is already paid.");
  const { redirect } = await runIntegration(signupId);
  if (!redirect.startsWith("http")) throw new Error("No payment needed for this sign-up.");
  return redirect;
}

// ---------- coupons ----------
export type CouponRow = {
  id: string; name: string; off: string; duration: string; uses: number; maxUses: number | null;
  redeemBy: string | null; valid: boolean; appliesTo: string[];
  promos: { id: string; code: string; active: boolean; uses: number; expiresAt: string | null }[];
};

export async function listCoupons(): Promise<CouponRow[]> {
  if (!stripe) return [];
  const [coupons, promos, prices] = await Promise.all([
    stripe.coupons.list({ limit: 100, expand: ["data.applies_to"] }),
    stripe.promotionCodes.list({ limit: 100 }),
    catalogPrices(),
  ]);
  const names = catalogNames();
  const keyByProduct = new Map([...prices].map(([k, p]) => [productId(p), k]));
  const promoCoupon = (p: Stripe.PromotionCode) => {
    const raw = (p as unknown as { promotion?: { coupon?: string | Stripe.Coupon }; coupon?: string | Stripe.Coupon }).promotion?.coupon
      ?? (p as unknown as { coupon?: string | Stripe.Coupon }).coupon;
    return typeof raw === "string" ? raw : raw?.id;
  };
  return coupons.data.map((c) => ({
    id: c.id,
    name: c.name ?? c.id,
    off: c.percent_off ? `${c.percent_off}% off` : `$${dollars(c.amount_off).toFixed(2).replace(/\.00$/, "")} off`,
    duration: c.duration === "once" ? "First payment" : c.duration === "forever" ? "Every payment" : `${c.duration_in_months} months`,
    uses: c.times_redeemed,
    maxUses: c.max_redemptions ?? null,
    redeemBy: c.redeem_by ? iso(c.redeem_by) : null,
    valid: c.valid,
    appliesTo: (c.applies_to?.products ?? []).map((p) => names[keyByProduct.get(p) ?? ""] ?? p),
    promos: promos.data.filter((p) => promoCoupon(p) === c.id).map((p) => ({
      id: p.id, code: p.code, active: p.active, uses: p.times_redeemed, expiresAt: p.expires_at ? iso(p.expires_at) : null,
    })),
  }));
}

export type NewCoupon = {
  code: string; name: string; kind: "amount" | "percent"; value: number;
  duration: "once" | "repeating" | "forever"; months?: number; expires?: string; maxUses?: number; appliesTo: string[];
};

export async function createCoupon(c: NewCoupon, idem: string) {
  const s = need();
  const code = c.code.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,30}$/.test(code)) throw new Error("Code: 3–30 letters, numbers or dashes.");
  if (!(c.value > 0)) throw new Error("Enter a discount above 0.");
  if (c.kind === "percent" && c.value > 100) throw new Error("A percentage can't be more than 100.");
  if (c.duration === "repeating" && !(c.months && c.months > 0)) throw new Error("Enter how many months the discount lasts.");
  const existing = await s.promotionCodes.list({ code, limit: 1 });
  if (existing.data[0]) throw new Error(`${code} already exists.`);
  const prices = await catalogPrices();
  const products = [...new Set(c.appliesTo.map((k) => prices.get(k)).filter(Boolean).map((p) => productId(p!)))];
  const expiresAt = c.expires ? endOfDayPhiladelphia(c.expires) : undefined;
  if (expiresAt !== undefined && (Number.isNaN(expiresAt) || expiresAt <= Date.now() / 1000)) throw new Error("The expiry date has to be in the future.");
  if (c.maxUses !== undefined && !(c.maxUses >= 1)) throw new Error("Max uses has to be 1 or more.");
  const coupon = await s.coupons.create(
    {
      name: c.name.trim() || code,
      duration: c.duration,
      ...(c.duration === "repeating" && { duration_in_months: c.months }),
      ...(c.kind === "amount" ? { amount_off: cents(c.value), currency: "usd" } : { percent_off: c.value }),
      ...(products.length && { applies_to: { products } }),
      // Limits on the coupon too, so they hold even if someone gets hold of the coupon ID.
      ...(expiresAt && { redeem_by: expiresAt }),
      ...(c.maxUses && { max_redemptions: c.maxUses }),
      metadata: { nf_code: code },
    },
    { idempotencyKey: `coupon:${code}:${idem}` },
  );
  try {
    const promo = await s.promotionCodes.create(
      {
        promotion: { type: "coupon", coupon: coupon.id }, code,
        ...(expiresAt && { expires_at: expiresAt }),
        ...(c.maxUses && { max_redemptions: c.maxUses }),
      },
      { idempotencyKey: `promo:${code}:${idem}` },
    );
    return { coupon, promo };
  } catch (err) {
    await s.coupons.del(coupon.id).catch(() => null); // don't leave a coupon with no code and no limits behind
    throw err;
  }
}

/** 23:59:59 on that date in Philadelphia, as a Unix timestamp (works across daylight saving). */
function endOfDayPhiladelphia(date: string) {
  const guess = new Date(`${date}T23:59:59Z`);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(guess).find((p) => p.type === "timeZoneName")?.value ?? "GMT-5";
  const hours = Number(off.replace("GMT", "") || 0);
  return Math.floor(guess.getTime() / 1000) - hours * 3600;
}

export async function setPromoActive(promoId: string, active: boolean) {
  return need().promotionCodes.update(promoId, { active });
}

/** Ends a coupon for new sign-ups. Members already on it keep their discount. */
export async function endCoupon(couponId: string) {
  return need().coupons.del(couponId);
}

// ---------- payments overview ----------
export async function failedInvoices() {
  if (!stripe) return [];
  const open = await stripe.invoices.list({ status: "open", limit: 50 });
  return open.data.filter((i) => (i.attempt_count ?? 0) > 0);
}

export async function recentActivity() {
  if (!stripe) return { paid: [], refunds: [] };
  const [paid, refunds] = await Promise.all([
    stripe.invoices.list({ status: "paid", limit: 15 }),
    stripe.refunds.list({ limit: 15, expand: ["data.charge"] }),
  ]);
  return { paid: paid.data, refunds: refunds.data };
}

export async function memberByCustomer(customerId: string | null | undefined): Promise<Row | null> {
  if (!customerId) return null;
  return db.findOne("members", { stripe_customer_id: customerId });
}

export const stripeDashboardUrl = (path: string) =>
  `https://dashboard.stripe.com/${stripeMode === "live" ? "" : "test/"}${path}`;

/**
 * Adds 24-hour access ($49 a month). On the Six-Month Bundle it's always a monthly subscription
 * of its own, charged from today, as NextFab bills it. Otherwise, with STRIPE_SPLIT_ADDONS=1 it's
 * its own subscription billed with the membership from its next renewal (the rest of this period
 * is charged now), or else it's added to the membership subscription, prorated.
 */
export async function addAccess24Billing(customerId: string | null | undefined, idem: string) {
  const s = need();
  if (!customerId?.startsWith("cus_")) throw new Error("No Stripe customer for this member.");
  const { membership: sub, all } = await memberSubscriptions(customerId, ["active", "trialing", "past_due"]);
  if (!sub) throw new Error("No active membership subscription to add 24-hour access to.");
  const keys = all.flatMap((x) => x.items.data.map((i) => i.price.lookup_key?.slice(3) ?? ""));
  if (keys.some((k) => k.startsWith("addon_access24"))) return { added: false, summary: "24-hour access is already billed" };
  const key = "addon_access24";
  const price = (await catalogPrices()).get(key);
  if (!price) throw new Error(`Price ${key} isn't in the Stripe catalog. Run scripts/stripe-seed.mjs.`);
  const per = `$${(price.unit_amount ?? 0) / 100} per month`;
  if (isSixMonth(sub)) {
    await s.subscriptions.create(monthlyAddOnParams(sub, price.id, { nf_addon: key }), { idempotencyKey: `access24:${sub.id}:${idem}` });
    return { added: true, summary: `Added 24-hour access (${per}) as its own monthly subscription; the first month is charged now` };
  }
  if (splitEnabled()) {
    const params = addOnParams(sub, { price: price.id }, periodEnd(sub), { nf_addon: key });
    params.proration_behavior = "create_prorations";
    await s.subscriptions.create(params, { idempotencyKey: `access24:${sub.id}:${idem}` });
    return { added: true, summary: `Added 24-hour access (${per}) as its own subscription; the rest of this period is charged now` };
  }
  await s.subscriptions.update(sub.id, { items: [{ price: price.id }], proration_behavior: "create_prorations" }, { idempotencyKey: `access24:${sub.id}:${idem}` });
  return { added: true, summary: `Added 24-hour access (${per}) to the subscription, prorated` };
}

/** Only Stripe-hosted payment links are ever shown to staff as "send this to the member". */
export function safeMemberLink(url: string | undefined | null) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ["checkout.stripe.com", "billing.stripe.com"].includes(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}
