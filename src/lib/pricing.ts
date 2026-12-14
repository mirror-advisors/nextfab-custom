// Single source of truth for prices. Used by the form (live total) AND
// recomputed on the server at submission — the client total is never trusted.

export type SignupType = "membership" | "group" | "maker-series";

export const SIGNUP_TYPES: Record<SignupType, string> = {
  membership: "Membership",
  group: "Group",
  "maker-series": "Maker Series",
};

export function parseSignupType(v: string | null | undefined): SignupType {
  const s = (v ?? "").toLowerCase().replace(/[\s_]+/g, "-");
  if (s === "group") return "group";
  if (s === "maker-series") return "maker-series";
  return "membership";
}

export type PlanId = "month_to_month" | "annual" | "six_month" | "discounted";
export type DiscountPlanId = "month_to_month" | "annual";

export const PLANS: Record<PlanId, { label: string; price: number; per: string; note?: string }> = {
  month_to_month: { label: "Month-to-Month", price: 149, per: "month" },
  annual: { label: "Annual Contract", price: 134, per: "month" },
  six_month: { label: "Six-Month Bundle", price: 1345, per: "6 months", note: "Receive one month free + $1,200 credits" },
  discounted: { label: "Apply for Discounted Membership", price: 0, per: "month" },
};

export const DISCOUNT_PLANS: Record<DiscountPlanId, { label: string; price: number }> = {
  month_to_month: { label: "Discounted Month-to-Month", price: 129 },
  annual: { label: "Discounted Annual Contract", price: 116 },
};

// The choices on the nextfab.com form, in its order.
export const DISCOUNT_TYPES = ["Student", "Educator", "Military", "Senior", "First Responder", "Artisan"] as const;

export type AddonId = "credits" | "adobe" | "shipping" | "access24";

export const ADDONS: Record<AddonId, { label: string; price: number; details: string; billedNow: boolean }> = {
  credits: {
    label: "Credit Bundle",
    price: 100,
    details: "Receive 200 credits monthly for classes, private training, machine reservations, workshops, and proficiency checks.",
    billedNow: true,
  },
  adobe: {
    label: "Adobe Software",
    price: 29,
    details: "Access 20+ Adobe Creative Cloud apps remotely, including Photoshop, Illustrator, Premiere Pro, and InDesign.",
    billedNow: true,
  },
  shipping: {
    label: "Shipping & Purchasing",
    price: 29,
    details: "Get a business shipping & purchasing address, freight/forklift services, and preferred vendor discounts.",
    billedNow: true,
  },
  access24: {
    label: "24-Hour Access",
    price: 49,
    details: "Apply for 24/7 access to NextFab spaces and tools. Requirements: 2+ months of membership, tool proficiency, additional safety training, and a Certificate of General Liability Insurance. Not billed until approved.",
    billedNow: false,
  },
};

export const MAKER_SERIES_PRICE = { beginner: 799, other: 999 };

export function coursePrice(level: string | null | undefined) {
  return (level ?? "").toLowerCase() === "beginner" ? MAKER_SERIES_PRICE.beginner : MAKER_SERIES_PRICE.other;
}

export type Coupon = {
  code: string; // what the member typed (a Stripe promotion code or coupon ID)
  amount_off?: number | null; // dollars
  percent_off?: number | null;
  duration?: "once" | "repeating" | "forever" | null;
  duration_in_months?: number | null;
  name?: string | null;
  // Catalog keys the coupon is limited to (Stripe "applies_to"); null = whole order.
  applies_to?: string[] | null;
  // Promotion code restriction: minimum order, in dollars.
  minimum_amount?: number | null;
};

// "$25 off your first payment", "20% off for 3 months", "10% off every payment".
export function couponSummary(c: Coupon, interval: Quote["interval"] = "month") {
  const off = c.percent_off ? `${c.percent_off}% off` : `${money(c.amount_off ?? 0)} off`;
  if (interval === "one-time" || !c.duration || c.duration === "once") return `${off} your ${interval === "one-time" ? "order" : "first payment"}`;
  if (c.duration === "repeating") {
    // Stripe discounts each invoice inside the coupon's months: a 3-month coupon on a 6-month plan covers one payment.
    const payments = Math.ceil((c.duration_in_months ?? 1) / (interval === "6 months" ? 6 : 1));
    if (payments <= 1) return `${off} your first payment`;
    return interval === "6 months" ? `${off} your first ${payments} payments` : `${off} for ${c.duration_in_months} months`;
  }
  return `${off} every payment`;
}

export type QuoteInput = {
  type: SignupType;
  plan?: PlanId | "";
  discountPlan?: DiscountPlanId | "";
  addons?: Partial<Record<AddonId, boolean>>;
  courseLevel?: string | null;
  hasCourse?: boolean;
  hasGroup?: boolean;
  coupon?: Coupon | null;
};

// `key` is the Stripe catalog key (lookup_key "nf_<key>"), see stripe-catalog.json.
// `monthly`: billed every month on a subscription of its own, started right after Checkout. Only
// add-ons on the Six-Month Bundle: Stripe Checkout can't mix 6-month and monthly prices.
export type QuoteLine = { label: string; amount: number; key: string; monthly?: true };

export type Quote = {
  lines: QuoteLine[];
  subtotal: number;
  discount: number;
  total: number;
  interval: "month" | "6 months" | "one-time" | null;
};

const round = (n: number) => Math.round(n * 100) / 100;

export function computeQuote(input: QuoteInput): Quote {
  const lines: Quote["lines"] = [];
  let interval: Quote["interval"] = null;

  if (input.type === "group") {
    return { lines: input.hasGroup ? [{ label: "Group membership (billed to group)", amount: 0, key: "group_membership" }] : [], subtotal: 0, discount: 0, total: 0, interval: input.hasGroup ? "month" : null };
  }

  if (input.type === "maker-series") {
    if (!input.hasCourse) return { lines, subtotal: 0, discount: 0, total: 0, interval: null };
    const price = coursePrice(input.courseLevel);
    lines.push({ label: `Maker Series course`, amount: price, key: price === MAKER_SERIES_PRICE.beginner ? "maker_beginner" : "maker_other" });
    interval = "one-time";
  } else {
    const plan = input.plan || "";
    if (plan === "discounted") {
      if (input.discountPlan && Object.hasOwn(DISCOUNT_PLANS, input.discountPlan)) {
        const dp = DISCOUNT_PLANS[input.discountPlan];
        lines.push({ label: dp.label, amount: dp.price, key: `discounted_${input.discountPlan}` });
        interval = "month";
      }
    } else if (plan && Object.hasOwn(PLANS, plan)) {
      lines.push({ label: PLANS[plan].label, amount: PLANS[plan].price, key: `plan_${plan}` });
      interval = plan === "six_month" ? "6 months" : "month";
    }
    if (lines.length) {
      for (const id of Object.keys(ADDONS) as AddonId[]) {
        if (!input.addons?.[id]) continue;
        if (id === "credits" && plan === "six_month") continue; // credits already included
        const a = ADDONS[id];
        if (!a.billedNow) continue;
        // As on nextfab.com: add-ons are monthly even on the Six-Month Bundle.
        if (plan === "six_month") lines.push({ label: `${a.label} add-on (monthly)`, amount: a.price, key: `addon_${id}`, monthly: true });
        else lines.push({ label: `${a.label} add-on`, amount: a.price, key: `addon_${id}` });
      }
    }
  }

  const subtotal = round(lines.reduce((s, l) => s + l.amount, 0));
  let discount = 0;
  const c = input.coupon;
  if (c && subtotal > 0 && subtotal >= (c.minimum_amount ?? 0)) {
    // Same rule Stripe uses: a coupon limited to some products only discounts those lines. It
    // applies at Checkout, so not to monthly add-ons billed on their own subscriptions.
    const base = round(lines.filter((l) => !l.monthly && (!c.applies_to?.length || c.applies_to.includes(l.key))).reduce((s, l) => s + l.amount, 0));
    if (c.percent_off) discount = round((base * c.percent_off) / 100);
    else if (c.amount_off) discount = Math.min(base, round(c.amount_off));
  }
  return { lines, subtotal, discount, total: round(subtotal - discount), interval };
}

/** Monthly add-on total on a six-month plan (billed apart from the plan). */
export const monthlyExtra = (q: Quote) => round(q.lines.filter((l) => l.monthly).reduce((s, l) => s + l.amount, 0));

/**
 * A saved sign-up's total with its billing, e.g. "$149 / month", or on the Six-Month Bundle with
 * monthly add-ons "$1,345 / 6 months + $58 / month" (they're billed apart, so one sum would mislead).
 */
export function totalText(s: Record<string, unknown>) {
  const lines = (s.quote_lines as QuoteLine[] | undefined) ?? [];
  const extra = round(lines.filter((l) => l.monthly).reduce((a, l) => a + l.amount, 0));
  const total = Number(s.total ?? 0);
  const per = s.interval && s.interval !== "one-time" ? ` / ${String(s.interval)}` : "";
  return extra > 0 ? `${money(round(total - extra))}${per} + ${money(extra)} / month` : `${money(total)}${per}`;
}

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n % 1 ? 2 : 0 });
