import "server-only";
import type { SignupInitial } from "@/components/SignupForm";
import { ADDONS, PLANS, parseSignupType } from "@/lib/pricing";
import { openCourses, sortedGroups } from "@/lib/courses";
import { db, type Row } from "@/lib/store";
import { normGiftCode } from "@/lib/gift-cards";
import { GIFT_PLANS } from "@/lib/gift-bundles";

// Shared by the full sign-up page (/join/membership-sign-up) and the embeddable one
// (/embed/membership-sign-up), so both read the same URL parameters the same way.

// Only these columns go back to the browser when a sign-up is resumed (not IPs, Stripe IDs or file paths).
const RESUME_FIELDS = [
  "plan", "discount_type", "discount_plan", "discount_proof_link", "coupon_code", "gift_code", "group_id", "course_id",
  "first_name", "last_name", "preferred_name", "email", "phone", "dob",
  "address_line1", "address_line2", "city", "state", "postal_code", "country", "ec_first_name", "ec_last_name", "ec_phone",
  "addon_credits", "addon_adobe", "addon_shipping", "addon_access24",
];

// nextfab.com's /join page builds its "Sign Up Now" link from the chosen plan and add-ons:
// ?term=Month-to-month|Annual-Contract|Six-Month-Payment&credit_add=..&adobe_add=..&shipping_add=..&24access_add=..
const TERM_TO_PLAN: Record<string, string> = { "month-to-month": "month_to_month", "annual-contract": "annual", "six-month-payment": "six_month" };
const JOIN_PAGE_ADDONS: Record<string, string> = { credit_add: "credits", adobe_add: "adobe", shipping_add: "shipping", "24access_add": "access24" };

export async function loadSignupPage(sp: Record<string, string | undefined>) {
  const [all, courses] = await Promise.all([sortedGroups(), openCourses()]);
  // The group picker lists every group by name and Group ID (NextFab's choice), nothing else.
  const groups = all.filter((g) => g.code).map((g) => ({ code: g.code, name: g.name }));

  // Resume via an unguessable token (Zoho used the raw record ID in the URL).
  const resumed = sp.resume ? await db.findOne("signups", { resume_token: sp.resume }) : null;
  const type = resumed ? parseSignupType(String(resumed.type)) : parseSignupType(sp.type);

  const initial: SignupInitial = {};
  // A finished sign-up (paid, or a subtenant confirmed without payment) never reopens the form.
  const done = resumed?.status === "paid" || resumed?.status === "complete";
  if (resumed && !done) {
    for (const k of RESUME_FIELDS) { const val = resumed[k]; if (val !== null && val !== undefined && typeof val !== "object") initial[k] = String(val); }
    initial.hasPhoto = String(Boolean(resumed.photo_path));
    initial.hasProof = String(Boolean(resumed.discount_proof_path));
  } else {
    const plan = sp.plan ?? TERM_TO_PLAN[(sp.term ?? "").trim().toLowerCase()];
    if (plan && Object.hasOwn(PLANS, plan)) initial.plan = plan;
    const addons = [sp.addon, ...(sp.addons ?? "").split(","), ...Object.keys(JOIN_PAGE_ADDONS).filter((k) => sp[k]).map((k) => JOIN_PAGE_ADDONS[k])];
    for (const a of addons) { const id = (a ?? "").trim(); if (id && Object.hasOwn(ADDONS, id)) initial[`addon_${id}`] = "true"; }
    if (sp.course) initial.course_id = sp.course;
    if (sp.group) initial.group_id = sp.group;
    if (type === "membership" && sp.gift) Object.assign(initial, await fromGift(sp.gift));
  }
  // The form asks for the Group ID number; invite links and saved sign-ups carry the group's record ID.
  if (initial.group_id && /^[0-9a-f-]{36}$/i.test(initial.group_id)) {
    const g = await db.get("groups", initial.group_id).catch(() => null);
    initial.group_id = g ? String(g.group_code ?? "") : "";
  }

  return {
    type, groups, courses, initial,
    alreadyPaid: done,
    resume: resumed ? sp.resume : undefined,
  };
}

// A gift card's "claim" link (?gift=NF-XXXX-XXXX): the code, the recipient's name and email, and the
// membership and add-ons the giver picked. Only for a gift that's paid and not yet used; the form
// still checks the code with the server before it counts.
async function fromGift(raw: string): Promise<SignupInitial> {
  const code = normGiftCode(raw);
  const gift: Row | null = code ? await db.findOne("gift_cards", { code }).catch(() => null) : null;
  if (!gift || gift.status !== "active") return code ? { gift_code: code } : {};
  const out: SignupInitial = { gift_code: code! };
  const set = (k: string, v: unknown) => { if (v) out[k] = String(v); };
  set("first_name", gift.recipient_first_name);
  set("last_name", gift.recipient_last_name);
  set("email", gift.recipient_email);
  const b = gift.bundle as { plan?: string; credits?: number } | null;
  if (b?.plan && Object.hasOwn(GIFT_PLANS, b.plan)) {
    if (b.plan === "discounted_month_to_month") { out.plan = "discounted"; out.discount_plan = "month_to_month"; }
    else out.plan = b.plan;
    // The sign-up form takes one Credit Bundle a month; more were bought as extra credit.
    if (Number(b.credits) > 0) out.addon_credits = "true";
  }
  return out;
}
