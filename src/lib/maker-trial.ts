// Maker Series courses include membership (NextFab, Dec 2026): after the one-time course payment,
// the member gets a Discounted Month-to-Month subscription on a free trial until the course's
// "membership included until" date (courses.membership_until). Stripe charges the first $129 on
// that date with the card saved at Checkout (setup_future_usage), and monthly after that until
// they cancel. The sign-up form says so before they pay.
//
// Runs from markPaid (thank-you page or webhook) and again from the webhook, which answers 500 on
// failure so Stripe retries. Safe to repeat: an existing trial is found by its nf_maker_trial
// metadata, and the create carries an idempotency key.
import "server-only";
import type Stripe from "stripe";
import { db, type Row } from "./store";
import { catalogPrices, stripe } from "./integration";
import { nyLocalToIso } from "./courses";

export const MAKER_TRIAL_PLAN = "discounted_month_to_month";
const LIVE = ["active", "trialing", "past_due", "unpaid"];
const isMembership = (sub: Stripe.Subscription) => sub.items.data.some((i) => /^nf_(plan_|discounted_|group_membership)/.test(i.price.lookup_key ?? ""));

/** The first membership charge: 9:00 AM Philadelphia time on the course's membership date. */
export function makerTrialEnd(date: unknown): number | null {
  const d = String(date ?? "").slice(0, 10);
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(d) ? nyLocalToIso(`${d}T09:00`) : null;
  return iso ? Math.floor(Date.parse(iso) / 1000) : null;
}

export type TrialResult = { started: string } | { exists: string } | { skipped: string };

export async function startMakerTrial(signupId: string): Promise<TrialResult> {
  if (!stripe) return { skipped: "Stripe not configured" };
  const s: Row | null = await db.get("signups", signupId);
  if (!s || s.type !== "maker-series") return { skipped: "not a Maker Series sign-up" };
  if (!["paid", "complete"].includes(String(s.status))) return { skipped: "not paid" };
  const course = s.course_id ? await db.get("courses", String(s.course_id)).catch(() => null) : null;
  const trialEnd = makerTrialEnd(course?.membership_until);
  if (!trialEnd) return { skipped: "the course has no membership date" };
  if (trialEnd <= Math.floor(Date.now() / 1000) + 3600) return { skipped: "the course's membership date has passed" };

  const sessionId = String(s.stripe_session_id ?? "");
  if (!sessionId.startsWith("cs_")) return { skipped: "no Stripe payment" };
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
  if (session.payment_status !== "paid") return { skipped: "payment not complete" };
  const customer = typeof session.customer === "string" ? session.customer : session.customer?.id;
  const pi = session.payment_intent as Stripe.PaymentIntent | null;
  const pm = pi?.payment_method ?? null;
  const paymentMethod = typeof pm === "string" ? pm : pm?.id;
  if (!customer) return { skipped: "no Stripe customer" };

  const subs = (await stripe.subscriptions.list({ customer, status: "all", limit: 50 })).data;
  const mine = subs.find((x) => x.metadata.nf_maker_trial === signupId && x.status !== "incomplete_expired");
  if (mine) return { exists: mine.id };
  // Already a member (any live membership): the course doesn't add a second one.
  const member = subs.find((x) => LIVE.includes(x.status) && isMembership(x));
  if (member) return { skipped: `already has membership ${member.id}` };

  const price = (await catalogPrices()).get(MAKER_TRIAL_PLAN);
  if (!price) throw new Error(`Price nf_${MAKER_TRIAL_PLAN} isn't in the Stripe catalog`);
  const meta = { signup_id: signupId, member_id: String(s.member_id ?? ""), nf_maker_trial: signupId };
  const sub = await stripe.subscriptions.create({
    customer,
    items: [{ price: price.id }],
    trial_end: trialEnd,
    // No saved card (shouldn't happen: Checkout saves it): end the membership rather than bill nothing.
    trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
    ...(paymentMethod ? { default_payment_method: paymentMethod } : {}),
    description: `NextFab membership included with ${String(course?.name ?? "a Maker Series course")}`,
    metadata: meta,
  }, { idempotencyKey: `maker-trial:${signupId}` });
  return { started: sub.id };
}
