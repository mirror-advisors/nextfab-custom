// Replaces Zoho's Stripe_Integration function. Runs after a sign-up is saved:
//   1. find-or-create the Member (dedupe on email), auto-convert a matching Lead
//   2. create Stripe customer + Checkout session (or a mock checkout if Stripe isn't configured)
//   3. write the outcome back to the sign-up (integration_status / integration_error)
// It's idempotent, so staff can safely press "Retry" from the admin.
import Stripe from "stripe";
import { db, normEmail, type Row } from "./store";
import { PLANS, DISCOUNT_PLANS, type Coupon, type PlanId, type DiscountPlanId, type QuoteLine } from "./pricing";
import catalog from "./stripe-catalog.json";
import { resumeUrl, siteUrl } from "./main-site";

export { siteUrl };

const stripeKey = process.env.STRIPE_SECRET_KEY;
export const stripe = stripeKey ? new Stripe(stripeKey) : null;
export const stripeMode = stripeKey ? (stripeKey.startsWith("sk_live") ? "live" : "test") : "mock";

/** An error whose message is safe and useful to show the member (not a system failure). */
export class UserFacingError extends Error {}


// ---- Stripe catalog: our quote line keys → Stripe Price IDs (lookup_key "nf_<key>") ----
type CatalogEntry = { name: string; amount: number; interval?: "month"; interval_count?: number };
const CATALOG = catalog.prices as Record<string, CatalogEntry>;
let priceCache: { at: number; byKey: Map<string, Stripe.Price> } | null = null;

async function stripePrices(): Promise<Map<string, Stripe.Price>> {
  if (!stripe) return new Map();
  if (priceCache && Date.now() - priceCache.at < 5 * 60_000) return priceCache.byKey;
  const byKey = new Map<string, Stripe.Price>();
  const keys = Object.keys(CATALOG).map((k) => `nf_${k}`);
  for (let i = 0; i < keys.length; i += 10) {
    const res = await stripe.prices.list({ lookup_keys: keys.slice(i, i + 10), active: true, limit: 10 });
    for (const p of res.data) if (p.lookup_key) byKey.set(p.lookup_key.slice(3), p);
  }
  priceCache = { at: Date.now(), byKey };
  return byKey;
}

export const productId = (p: Stripe.Price) => (typeof p.product === "string" ? p.product : p.product.id);

/** Catalog key → Stripe Price (cached 5 min). Shared with the staff console. */
export const catalogPrices = () => stripePrices();
export const catalogNames = () => Object.fromEntries(Object.entries(CATALOG).map(([k, v]) => [k, v.name]));

// ---- Coupons: members type a Stripe promotion code (preferred) or a coupon ID ----
function fromStripeCoupon(code: string, coupon: Stripe.Coupon, byProduct: Map<string, string>, minimum?: number | null): Coupon | null {
  if (!coupon.valid) return null;
  if (coupon.amount_off && coupon.currency && coupon.currency !== "usd") return null;
  const products = coupon.applies_to?.products ?? null;
  const keys = products ? products.map((id) => byProduct.get(id)).filter((k): k is string => Boolean(k)) : null;
  // Limited to products that aren't in our catalog: it would show a discount Stripe won't give.
  if (products && products.length && !keys?.length) return null;
  return {
    code,
    name: coupon.name ?? null,
    amount_off: coupon.amount_off ? coupon.amount_off / 100 : null,
    percent_off: coupon.percent_off ?? null,
    duration: coupon.duration as Coupon["duration"],
    duration_in_months: coupon.duration_in_months ?? null,
    applies_to: keys,
    minimum_amount: minimum ?? null,
  };
}

export type StripeDiscount = { coupon: string } | { promotion_code: string };

// Returns the coupon for display/pricing plus how to hand it to Stripe Checkout.
export async function resolveCoupon(code: string): Promise<{ coupon: Coupon; discount: StripeDiscount | null } | null> {
  const c = code.trim();
  if (!c || c.length > 64) return null;
  if (stripe) {
    const prices = await stripePrices();
    const byProduct = new Map([...prices].map(([k, p]) => [productId(p), k]));
    // 1) A promotion code: the customer-facing code, case-insensitive in Stripe.
    const promos = await stripe.promotionCodes.list({ code: c, limit: 10, expand: ["data.promotion.coupon"] });
    const promo = promos.data.find((p) => p.active);
    // A code that exists but is paused or expired is not valid, even if a coupon has the same ID.
    if (!promo && promos.data.length) return null;
    if (promo) {
      // Stripe enforces these at checkout too, but checking here gives the member a clear "not valid"
      // instead of a failed payment page.
      const now = Math.floor(Date.now() / 1000);
      if (promo.expires_at && promo.expires_at < now) return null;
      if (promo.max_redemptions && promo.times_redeemed >= promo.max_redemptions) return null;
      if (promo.customer) return null; // restricted to one specific customer: not for the public form
      const raw = (promo as unknown as { promotion?: { coupon?: string | Stripe.Coupon }; coupon?: string | Stripe.Coupon }).promotion?.coupon
        ?? (promo as unknown as { coupon?: string | Stripe.Coupon }).coupon;
      const coupon = typeof raw === "string" ? await stripe.coupons.retrieve(raw, { expand: ["applies_to"] }) : raw;
      // first_time_transaction and per-customer limits are enforced by Stripe at checkout.
      const min = promo.restrictions?.minimum_amount && promo.restrictions.minimum_amount_currency === "usd" ? promo.restrictions.minimum_amount / 100 : null;
      // Expanded coupons can omit applies_to; fetch it when the coupon is product-limited.
      const full = coupon && !("applies_to" in coupon) ? await stripe.coupons.retrieve(coupon.id, { expand: ["applies_to"] }) : coupon;
      const out = full ? fromStripeCoupon(promo.code, full, byProduct, min) : null;
      return out ? { coupon: out, discount: { promotion_code: promo.id } } : null;
    }
    // Raw coupon IDs are not accepted: they skip every promotion-code limit (pause, expiry, max uses).
    return null;
  }
  const row = await db.findOne("coupons", { code: c.toUpperCase() });
  if (!row || row.active === false) return null;
  return {
    coupon: { code: String(row.code), amount_off: (row.amount_off as number) ?? null, percent_off: (row.percent_off as number) ?? null, duration: "once" },
    discount: null,
  };
}

export async function lookupCoupon(code: string): Promise<Coupon | null> {
  return (await resolveCoupon(code))?.coupon ?? null;
}

export function membershipTypeFor(s: Row): string {
  if (s.type === "group") return "Group";
  if (s.type === "maker-series") return "Maker Series";
  if (s.plan === "discounted") return DISCOUNT_PLANS[s.discount_plan as DiscountPlanId]?.label ?? "Discounted";
  return PLANS[s.plan as PlanId]?.label ?? "";
}

const MEMBER_FIELDS = [
  "first_name", "last_name", "preferred_name", "phone", "dob", "photo_path",
  "address_line1", "address_line2", "city", "state", "postal_code", "country",
  "ec_first_name", "ec_last_name", "ec_phone",
] as const;

// Profile changes from a sign-up are applied in markPaid, after payment. Until then an existing
// member's record is left exactly as it is: anyone can type any email into the public form.
function profileFromSignup(s: Row, existing: Row | null) {
  const fields: Record<string, unknown> = {};
  for (const k of MEMBER_FIELDS) if (s[k] !== undefined && s[k] !== null && s[k] !== "") fields[k] = s[k];
  // A Maker Series course doesn't change an existing membership type or group.
  if (s.type !== "maker-series" || !existing?.membership_type) fields.membership_type = membershipTypeFor(s);
  if (s.type === "group" && s.group_id) fields.group_id = s.group_id;
  // Only move 24-hour access forward, never back (an Approved member stays Approved).
  if (s.addon_access24 && (!existing?.access24_status || existing.access24_status === "Not Requested")) fields.access24_status = "Notify When Eligible";
  return fields;
}

async function upsertMember(s: Row): Promise<{ member: Row; created: boolean }> {
  const email = normEmail(s.email);
  const existing = await db.findOne("members", { email });
  if (existing) return { member: existing, created: false };
  const fields = profileFromSignup(s, null);

  const lead = await db.findOne("leads", { email });
  const fromLead: Record<string, unknown> = {};
  if (lead && !lead.converted_at) {
    Object.assign(fromLead, {
      lead_source: lead.lead_source, lead_date: lead.lead_date, referred_by: lead.referred_by,
      tour_guide: lead.tour_guide, tour_date: lead.tour_date, member_owner: lead.lead_owner,
      business_name: lead.business_name, business_website: lead.business_website, business_social: lead.business_social,
      converted_from_lead_id: lead.id,
    });
  }
  const member = await db.insert("members", {
    email,
    membership_status: "Pending Payment",
    member_owner: "Member Services",
    ...fromLead,
    ...fields,
  });
  if (lead && !lead.converted_at) {
    await db.update("leads", lead.id, { converted_at: new Date().toISOString(), converted_member_id: member.id, lead_status: "Closed Lead" });
    await db.insert("lead_status_history", { lead_id: lead.id, member_id: member.id, status: "Converted (self sign-up)", changed_by: "System" });
  }
  return { member, created: true };
}

/**
 * `opts.returnUrl`: the nextfab.com page the form is embedded on (already checked by
 * safeEmbedReturn). Stripe's "back" link then returns there, and embed.js hands the
 * nf_resume token to the iframe so the member's entries come back.
 */
export async function runIntegration(signupId: string, opts: { returnUrl?: string | null } = {}): Promise<{ redirect: string; signup: Row }> {
  let s = (await db.get("signups", signupId))!;
  // A paid sign-up is final: re-running it must not reset it to "pending" or "error".
  if (s.status === "paid" || s.status === "complete") return { redirect: `/join/thank-you?t=${s.resume_token}`, signup: s };
  try {
    const { member } = await upsertMember(s);
    s = await db.update("signups", s.id, { member_id: member.id });

    const group = s.group_id ? await db.get("groups", String(s.group_id)) : null;
    if (group?.is_subtenant) {
      // Subtenants don't pay here, so staff confirm them before they become Active.
      s = await db.update("signups", s.id, { status: "complete", integration_status: "Success", integration_error: null });
      await applySignupToMember(s);
      detailsToZoho(String(s.id));
      return { redirect: `/join/thank-you?t=${s.resume_token}`, signup: s };
    }

    const successUrl = `${siteUrl()}/join/thank-you?t=${s.resume_token}&session_id={CHECKOUT_SESSION_ID}`;
    // Stripe's back link reopens the form with the member's entries: the WordPress page the
    // form was embedded on (token in the fragment, see resumeUrl), or the sign-up page.
    const cancelUrl = resumeUrl(String(s.resume_token), opts.returnUrl ?? undefined);
    let checkoutUrl: string;
    let customerId = (member.stripe_customer_id as string) || null;
    let sessionId: string;
    let expiresAt: string | null = null;

    if (stripe) {
      const session = await createCheckout(s, member, customerId, successUrl, cancelUrl);
      customerId = session.customerId;
      checkoutUrl = session.url;
      sessionId = session.id;
      expiresAt = session.expiresAt;
    } else {
      // The demo checkout marks people paid without money: never use it in production.
      if (process.env.NODE_ENV === "production") throw new Error("Stripe isn't configured (STRIPE_SECRET_KEY is missing), so payment couldn't start.");
      sessionId = `mock_cs_${s.resume_token}`;
      customerId = customerId || `mock_cus_${member.id.slice(0, 8)}`;
      await db.update("members", member.id, { stripe_customer_id: customerId });
      checkoutUrl = `/join/checkout/${s.resume_token}`;
    }

    s = await db.update("signups", s.id, {
      status: "pending_payment",
      stripe_customer_id: customerId,
      stripe_session_id: sessionId,
      checkout_expires_at: expiresAt,
      integration_status: "Success",
      integration_error: null,
    });
    // A new payment link reopens a sign-up that was closed as "Never paid".
    if (member.membership_status === "Never paid") await db.rawUpdate("members", member.id, { membership_status: "Pending Payment" });
    return { redirect: checkoutUrl, signup: s };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Something the member can fix (already a member, already paid): don't flag it as a system error.
    if (err instanceof UserFacingError) throw err;
    s = await db.update("signups", s.id, { status: "error", integration_status: "Error", integration_error: msg });
    throw Object.assign(new Error(msg), { signup: s });
  }
}

// Builds the Stripe Checkout session for a saved sign-up.
//  - Prices come from the Stripe catalog by lookup key, so Stripe reports show real products.
//  - Anything recurring is a subscription, even when today's total is $0 (100% coupon,
//    $0 group membership): the subscription still has to exist and the card is saved.
//    A $0 one-time order is refused (it would bypass coupon limits).
//  - The coupon is re-checked here and passed as a promotion code, so Stripe enforces
//    its limits (expiry, max redemptions, first-time only).
//  - A re-submitted sign-up expires its earlier open session, so one person can't
//    have two live payment pages for the same agreement (double charge, #47).
async function createCheckout(s: Row, member: Row, existingCustomer: string | null, successUrl: string, cancelUrl: string) {
  if (!stripe) throw new Error("Stripe is not configured");
  let customerId = existingCustomer && !existingCustomer.startsWith("mock_") ? existingCustomer : null;
  if (!customerId) {
    const found = await stripe.customers.list({ email: String(member.email), limit: 1 });
    customerId = found.data[0]?.id ?? null;
  }
  if (!customerId) {
    const c = await stripe.customers.create({
      email: String(member.email),
      name: `${s.first_name} ${s.last_name}`,
      phone: String(s.phone ?? ""),
      metadata: { member_id: member.id, signup_id: s.id },
    });
    customerId = c.id;
  }
  if (member.stripe_customer_id !== customerId) await db.update("members", member.id, { stripe_customer_id: customerId });

  // Monthly add-ons on the Six-Month Bundle aren't in Checkout: they start after payment (startMonthlyAddOns).
  const lines = ((s.quote_lines as QuoteLine[]) ?? []).filter((l) => (l.amount > 0 || l.key === "group_membership") && !l.monthly);
  if (!lines.length) throw new Error("Nothing to charge: the sign-up has no plan, course or group.");
  const recurring = s.interval === "month" || s.interval === "6 months";
  const total = Number(s.total ?? 0);
  // A $0 one-time order would skip Stripe's coupon limits entirely (no discount is redeemed in setup mode).
  if (!recurring && total <= 0) throw new UserFacingError("This order comes to $0. Please contact Member Services to enroll.");
  const mode: Stripe.Checkout.SessionCreateParams.Mode = recurring ? "subscription" : "payment";

  // One membership per person: a second recurring subscription would bill them twice every month.
  if (recurring) {
    const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 });
    const live = subs.data.find((x) => ["active", "trialing", "past_due", "unpaid"].includes(x.status)
      && x.items.data.some((i) => /^nf_(plan_|discounted_|group_membership)/.test(i.price.lookup_key ?? "")));
    if (live) throw new UserFacingError("You already have an active NextFab membership. To change your plan, contact Member Services or use the member portal.");
  }
  // One open payment page per person: expire every earlier one (other tabs, double clicks, resubmits).
  const open = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 20 });
  for (const old of open.data) {
    try {
      await stripe.checkout.sessions.expire(old.id);
    } catch {
      const again = await stripe.checkout.sessions.retrieve(old.id);
      if (again.status === "complete") throw new UserFacingError("A payment for your sign-up just went through. Check your email before trying again.");
    }
  }

  // A gift card code on the form: its credit has to be on this customer before the payment page
  // opens, so Stripe shows it there ("Applied balance"). Only invoices use the credit, so only subscriptions.
  if (s.gift_code && mode === "subscription") {
    const { applyGiftCode } = await import("./gift-cards");
    await applyGiftCode(s.gift_code, customerId, String(s.id));
  }

  const prices = await stripePrices();
  const lineItems = lines.map((l) => {
    const price = l.key ? prices.get(l.key) : undefined;
    if (price) return { price: price.id, quantity: 1 };
    // Fallback when the catalog isn't seeded: an inline price with the same amount.
    const def = l.key ? CATALOG[l.key] : undefined;
    return {
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: Math.round(l.amount * 100),
        product_data: { name: def?.name ?? l.label },
        ...(recurring && { recurring: { interval: "month" as const, interval_count: s.interval === "6 months" ? 6 : 1 } }),
      },
    };
  });

  const resolved = s.coupon_code ? await resolveCoupon(String(s.coupon_code)) : null;
  if (s.coupon_code && !resolved) throw new Error(`Coupon ${s.coupon_code} is no longer valid.`);
  const meta = { signup_id: String(s.id), member_id: String(member.id) };

  const session = await stripe.checkout.sessions.create({
    customer: customerId,
    mode,
    client_reference_id: String(s.id),
    metadata: meta,
    // NextFab prices in USD; don't let Stripe show members a converted local currency.
    adaptive_pricing: { enabled: false },
    success_url: successUrl,
    cancel_url: cancelUrl,
    line_items: lineItems,
    ...(resolved?.discount ? { discounts: [resolved.discount] } : {}),
    ...(mode === "subscription"
      ? { payment_method_collection: "always" as const, subscription_data: { metadata: meta, description: membershipTypeFor(s) || "NextFab membership" } }
      : {
        // A Maker Series course includes membership, billed later to this card (maker-trial.ts).
        payment_intent_data: { metadata: meta, description: String(s.course_name ?? "Maker Series course"), ...(s.type === "maker-series" ? { setup_future_usage: "off_session" as const } : {}) },
        invoice_creation: { enabled: true },
      }),
  });
  return { id: session.id, url: session.url!, customerId, expiresAt: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null };
}

// Called when the member lands back on the thank-you page. Confirms with Stripe
// directly, so a missing or slow webhook never leaves a paid member "Pending Payment".
export async function confirmCheckout(signupId: string, sessionId?: string | null) {
  const s = await db.get("signups", signupId);
  if (!s || !stripe || s.status === "paid" || s.status === "complete") return s;
  const id = String(s.stripe_session_id ?? "");
  if (!id.startsWith("cs_") || (sessionId && sessionId !== id)) return s;
  const session = await stripe.checkout.sessions.retrieve(id);
  if (session.status === "complete" && session.payment_status !== "unpaid") return markPaid(String(s.id));
  return s;
}

export async function markPaid(signupId: string) {
  const s = await db.get("signups", signupId);
  if (!s || s.status === "paid" || s.status === "complete") return s;
  const paid = await db.update("signups", s.id, { status: "paid", paid_at: new Date().toISOString() });
  await applySignupToMember(paid);
  await splitAfterCheckout(paid);
  if (paid.type === "maker-series") await makerTrialAfterCheckout(String(paid.id));
  detailsToZoho(String(paid.id));
  return db.get("signups", signupId);
}

// The agreement link, photo, discount proof and course on the member's Zoho record (zoho-sync.ts),
// after the response: uploads to Zoho take a few seconds. The catch-up retries what fails.
function detailsToZoho(signupId: string) {
  const run = () => import("./zoho-sync").then((m) => m.pushSignupDetails(signupId)).then(() => undefined).catch((e) => console.error("[integration] sign-up details to Zoho", signupId, e));
  import("next/server").then(({ after }) => after(run)).catch(() => void run());
}

// A Maker Series course's included membership (maker-trial.ts). The webhook runs it again and has
// Stripe retry on failure, so a failure here is only logged.
async function makerTrialAfterCheckout(signupId: string) {
  try {
    const { startMakerTrial } = await import("./maker-trial");
    const r = await startMakerTrial(signupId);
    if ("skipped" in r) console.warn("[integration] Maker Series membership not started:", signupId, r.skipped);
  } catch (e) {
    console.error("[integration] Maker Series membership failed; the webhook will retry", signupId, e);
  }
}

// After payment, add-ons get subscriptions of their own (member-subs.ts): split off the membership
// when STRIPE_SPLIT_ADDONS=1, and started fresh for a Six-Month Bundle's monthly add-ons. The
// subscription webhook does both too and retries on failure, so a failure here is only logged.
async function splitAfterCheckout(s: Row) {
  const { splitAddOns, startMonthlyAddOns } = await import("./member-subs");
  const sessionId = String(s.stripe_session_id ?? "");
  if (!stripe || !sessionId.startsWith("cs_")) return;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
    if (subId) {
      await splitAddOns(subId);
      await startMonthlyAddOns(subId);
    }
  } catch (e) {
    console.error("[integration] add-on subscriptions failed; the webhook will retry", s.id, e);
  }
}

/** Group membership needs staff approval: anyone can pick a group on the public form. */
export const PENDING_GROUP = "Pending Approval";

// After payment (or a subtenant's sign-up): copy the sign-up onto the member record.
async function applySignupToMember(s: Row) {
  if (!s.member_id) return;
  const m = await db.get("members", String(s.member_id));
  if (!m) return;
  const fields = profileFromSignup(s, m);
  const status = s.type === "group" ? (m.membership_status === "Active" ? "Active" : PENDING_GROUP) : "Active";
  await db.update("members", m.id, {
    ...fields,
    membership_status: status,
    membership_start_date: (m.membership_start_date as string) || today(),
  });
}

/** Today's date in Philadelphia (the server runs in UTC). */
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
