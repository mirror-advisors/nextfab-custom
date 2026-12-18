// Gift card bundles: a membership plus add-ons for a number of months, priced from pricing.ts
// (the same amounts as NextFab's Stripe prices). Used by the gift form for its live total and
// again on the server, which never trusts the form's total. The gift itself is still a dollar
// credit: the recipient can put it toward any membership, so "covers" is a description.
import { ADDONS, DISCOUNT_PLANS, PLANS, money } from "./pricing";

export type GiftPlan = "month_to_month" | "discounted_month_to_month" | "six_month";
export type GiftAddon = "credits" | "adobe" | "shipping";

export const GIFT_PLANS: Record<GiftPlan, { label: string; price: number; months: number | null; hint: string }> = {
  month_to_month: { label: PLANS.month_to_month.label, price: PLANS.month_to_month.price, months: null, hint: `${money(PLANS.month_to_month.price)} / month` },
  discounted_month_to_month: { label: DISCOUNT_PLANS.month_to_month.label, price: DISCOUNT_PLANS.month_to_month.price, months: null, hint: `${money(DISCOUNT_PLANS.month_to_month.price)} / month · students, educators, military, seniors, first responders, artisans` },
  six_month: { label: PLANS.six_month.label, price: PLANS.six_month.price, months: 6, hint: `${money(PLANS.six_month.price)} for 6 months · ${PLANS.six_month.note}` },
};
// 24-hour access needs approval first, so it isn't giftable.
export const GIFT_ADDONS: GiftAddon[] = ["credits", "adobe", "shipping"];
export const GIFT_MONTH_CHOICES = [1, 2, 3, 6];

export type GiftBundle = { plan: GiftPlan; months: number; addons: GiftAddon[] };

const isPlan = (v: unknown): v is GiftPlan => typeof v === "string" && v in GIFT_PLANS;

/** Reads a bundle from form values; null if it isn't a valid one. */
export function parseBundle(f: { plan?: unknown; months?: unknown; addons?: unknown }): GiftBundle | null {
  if (!isPlan(f.plan)) return null;
  const fixed = GIFT_PLANS[f.plan].months;
  const months = fixed ?? Number(f.months);
  if (!fixed && !GIFT_MONTH_CHOICES.includes(months)) return null;
  const raw = Array.isArray(f.addons) ? f.addons : String(f.addons ?? "").split(",");
  const addons = GIFT_ADDONS.filter((a) => raw.includes(a));
  return { plan: f.plan, months, addons };
}

/** Whole dollars. A Six-Month Bundle is one price; add-ons are monthly, times the months. */
export function bundleAmount(b: GiftBundle): number {
  const p = GIFT_PLANS[b.plan];
  const plan = p.months ? p.price : p.price * b.months;
  return plan + b.addons.reduce((sum, a) => sum + ADDONS[a].price * b.months, 0);
}

/** "3 months of Month-to-Month membership + Credit Bundle and Adobe Software". */
export function bundleLabel(b: GiftBundle): string {
  const p = GIFT_PLANS[b.plan];
  const plan = p.months ? `a ${p.label}` : `${b.months} month${b.months === 1 ? "" : "s"} of ${p.label} membership`;
  if (!b.addons.length) return plan;
  const names = b.addons.map((a) => ADDONS[a].label);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${plan} + ${list}`;
}
