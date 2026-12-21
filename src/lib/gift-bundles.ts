// Gift card bundles: a membership for a number of months, plus any number of Credit Bundles,
// priced from pricing.ts (the same amounts as NextFab's Stripe prices). Used by the gift form for
// its live total and again on the server, which never trusts the form's total. The gift itself is
// still a dollar credit: the recipient can put it toward any membership, so "covers" is a description.
// Per NextFab (Dec 2026): Credit Bundle is the only giftable add-on, and not with the Six-Month
// Bundle, which already includes credits.
import { ADDONS, DISCOUNT_PLANS, PLANS, money } from "./pricing";

export type GiftPlan = "month_to_month" | "discounted_month_to_month" | "six_month";

export const GIFT_PLANS: Record<GiftPlan, { label: string; price: number; months: number | null; credits: boolean; hint: string }> = {
  month_to_month: { label: PLANS.month_to_month.label, price: PLANS.month_to_month.price, months: null, credits: true, hint: `${money(PLANS.month_to_month.price)} / month` },
  discounted_month_to_month: { label: DISCOUNT_PLANS.month_to_month.label, price: DISCOUNT_PLANS.month_to_month.price, months: null, credits: true, hint: `${money(DISCOUNT_PLANS.month_to_month.price)} / month · students, educators, military, seniors, first responders, artisans · Proof of Eligibility Required` },
  six_month: { label: PLANS.six_month.label, price: PLANS.six_month.price, months: 6, credits: false, hint: `${money(PLANS.six_month.price)} for 6 months · ${PLANS.six_month.note}` },
};
export const GIFT_MONTH_CHOICES = [1, 2, 3, 6];
export const CREDIT_BUNDLE = { label: ADDONS.credits.label, price: ADDONS.credits.price, details: ADDONS.credits.details };
export const MAX_CREDIT_BUNDLES = 12;

export type GiftBundle = { plan: GiftPlan; months: number; credits: number };

const isPlan = (v: unknown): v is GiftPlan => typeof v === "string" && v in GIFT_PLANS;

/** Reads a bundle from form values; null if it isn't a valid one. */
export function parseBundle(f: { plan?: unknown; months?: unknown; credits?: unknown }): GiftBundle | null {
  if (!isPlan(f.plan)) return null;
  const p = GIFT_PLANS[f.plan];
  const months = p.months ?? Number(f.months);
  if (!p.months && !GIFT_MONTH_CHOICES.includes(months)) return null;
  const credits = f.credits === undefined || f.credits === "" ? 0 : Number(f.credits);
  if (!Number.isInteger(credits) || credits < 0 || credits > MAX_CREDIT_BUNDLES) return null;
  return { plan: f.plan, months, credits: p.credits ? credits : 0 };
}

/** Whole dollars. A Six-Month Bundle is one price; monthly plans are times the months. */
export function bundleAmount(b: GiftBundle): number {
  const p = GIFT_PLANS[b.plan];
  return (p.months ? p.price : p.price * b.months) + b.credits * CREDIT_BUNDLE.price;
}

/** "3 months of Month-to-Month membership + 2 Credit Bundles". */
export function bundleLabel(b: GiftBundle): string {
  const p = GIFT_PLANS[b.plan];
  const plan = p.months ? `a ${p.label}` : `${b.months} month${b.months === 1 ? "" : "s"} of ${p.label} membership`;
  return b.credits ? `${plan} + ${b.credits} ${CREDIT_BUNDLE.label}${b.credits === 1 ? "" : "s"}` : plan;
}

/** The intro above the gift form (/gift and the nextfab.com embed), in NextFab's words (Dec 2026). */
export const GIFT_INTRO = "Give the gift of making. Choose any dollar amount or gift a specific membership plan. Gift cards apply directly to the recipient's account, starting with their first month, and can be used toward membership, classes, private training, machine reservations, and private studio space. Gift cards can not be used towards Maker Series courses.";
