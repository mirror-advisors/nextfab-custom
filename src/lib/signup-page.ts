import "server-only";
import type { SignupInitial } from "@/components/SignupForm";
import { ADDONS, PLANS, parseSignupType } from "@/lib/pricing";
import { openCourses, sortedGroups } from "@/lib/courses";
import { db } from "@/lib/store";

// Shared by the full sign-up page (/join/membership-sign-up) and the embeddable one
// (/embed/membership-sign-up), so both read the same URL parameters the same way.

// Only these columns go back to the browser when a sign-up is resumed (not IPs, Stripe IDs or file paths).
const RESUME_FIELDS = [
  "plan", "discount_type", "discount_plan", "discount_proof_link", "coupon_code", "group_id", "course_id",
  "first_name", "last_name", "preferred_name", "email", "phone", "dob",
  "address_line1", "address_line2", "city", "state", "postal_code", "country", "ec_first_name", "ec_last_name", "ec_phone",
  "addon_credits", "addon_adobe", "addon_shipping", "addon_access24",
];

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
    if (sp.plan && Object.hasOwn(PLANS, sp.plan)) initial.plan = sp.plan;
    if (sp.addon && Object.hasOwn(ADDONS, sp.addon)) initial[`addon_${sp.addon}`] = "true";
    if (sp.course) initial.course_id = sp.course;
    if (sp.group) initial.group_id = sp.group;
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
