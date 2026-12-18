import { NextResponse } from "next/server";
import { db, saveFile, newToken, normEmail, type Row } from "@/lib/store";
import { computeQuote, parseSignupType, type AddonId, type DiscountPlanId, type PlanId } from "@/lib/pricing";
import { validateSignup, checkFile, looksLikeAllowedFile } from "@/lib/validation";
import { runIntegration, lookupCoupon, confirmCheckout, UserFacingError } from "@/lib/integration";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { safeEmbedReturn } from "@/lib/embed-origins";
import { TERMS_VERSION } from "@/lib/terms";
import { courseStatus, findGroupByCode } from "@/lib/courses";
import { checkGiftCode } from "@/lib/gift-cards";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
async function realFile(f: File | null) {
  if (!f || f.size === 0) return true;
  return looksLikeAllowedFile(new Uint8Array(await f.slice(0, 8).arrayBuffer()));
}

export const runtime = "nodejs";

const TEXT_FIELDS = [
  "plan", "discount_type", "discount_plan", "discount_proof_link", "coupon_code", "gift_code", "group_id", "course_id",
  "first_name", "last_name", "preferred_name", "email", "confirm_email", "phone", "dob",
  "address_line1", "address_line2", "city", "state", "postal_code", "country",
  "ec_first_name", "ec_last_name", "ec_phone", "agree_terms",
];

// Names typed all lower case or all capitals get proper case ("eleanor blush" -> "Eleanor Blush").
// Mixed case is left as typed, so "McDonald" or "de la Cruz" stay right.
const NAME_FIELDS = ["first_name", "last_name", "preferred_name", "ec_first_name", "ec_last_name"];
function properCase(v: string): string {
  if (!v || (v !== v.toLowerCase() && v !== v.toUpperCase())) return v;
  return v.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

export async function POST(req: Request) {
  if (!rateLimit(`signup:${clientIp(req)}`, 10, 10 * 60_000)) {
    return NextResponse.json({ ok: false, errors: { _form: "Too many attempts. Wait a few minutes and try again." } }, { status: 429 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, errors: { _form: "Something went wrong sending the form. Please try again." } }, { status: 400 });
  }
  const type = parseSignupType(String(form.get("type") ?? ""));
  const f: Record<string, string> = {};
  for (const k of TEXT_FIELDS) f[k] = String(form.get(k) ?? "").trim();
  for (const k of NAME_FIELDS) f[k] = properCase(f[k]);
  const addons: Partial<Record<AddonId, boolean>> = {
    credits: form.get("addon_credits") === "yes",
    adobe: form.get("addon_adobe") === "yes",
    shipping: form.get("addon_shipping") === "yes",
    access24: form.get("addon_access24") === "yes",
  };
  if (f.plan === "six_month") addons.credits = false;

  // Resume an earlier attempt (link from the payment page's "back" button).
  const resumeToken = String(form.get("resume") ?? "");
  let existing = resumeToken ? await db.findOne("signups", { resume_token: resumeToken }) : null;
  // They may have paid in another tab and come back with Back: check Stripe before overwriting anything.
  if (existing && existing.status === "pending_payment") existing = (await confirmCheckout(existing.id).catch(() => existing)) ?? existing;
  if (existing && (existing.status === "paid" || existing.status === "complete")) {
    return NextResponse.json({ ok: true, redirect: `/join/thank-you?t=${existing.resume_token}` });
  }

  const photo = form.get("photo") as File | null;
  const proof = form.get("discount_proof") as File | null;
  const signature = String(form.get("signature") ?? "");
  const files = {
    photo: (photo && photo.size > 0) || Boolean(existing?.photo_path),
    proof: (proof && proof.size > 0) || Boolean(existing?.discount_proof_path),
    signature: signature.startsWith("data:image/png;base64,") && signature.length > 200,
  };

  const errors = validateSignup(type, f, files);
  const photoErr = photo && photo.size > 0 ? checkFile(photo) : null;
  if (photoErr) errors.photo = photoErr;
  else if (!(await realFile(photo))) errors.photo = "That file isn't a PNG, JPG, GIF or PDF.";
  const proofErr = proof && proof.size > 0 ? checkFile(proof) : null;
  if (proofErr) errors.discount_proof = proofErr;
  else if (!(await realFile(proof))) errors.discount_proof = "That file isn't a PNG, JPG, GIF or PDF.";

  // Server-side lookups — the browser can't fake a price, group or course.
  let group: Row | null = null, course: Row | null = null;
  if (type === "group" && f.group_id) {
    group = isUuid(f.group_id) ? await db.get("groups", f.group_id) : await findGroupByCode(f.group_id);
    if (!group) errors.group_id = "We don't recognise that Group ID. Select your group from the list, or enter 0000.";
  }
  if (type === "maker-series" && f.course_id) {
    course = isUuid(f.course_id) ? await db.get("courses", f.course_id) : null;
    if (!course || courseStatus(course) !== "Active") errors.course_id = "This course is not open for registration";
  }
  let coupon = null;
  if (f.coupon_code && type !== "group") {
    coupon = await lookupCoupon(f.coupon_code).catch(() => null);
    if (!coupon) errors.coupon_code = "Coupon not valid";
  }

  // A gift card's credit only comes off membership invoices (not a course's one-time payment).
  let giftCode: string | null = null;
  if (f.gift_code && type === "membership") {
    const g = await checkGiftCode(f.gift_code, { signupId: existing?.id ?? null, email: f.email });
    if (g.ok) giftCode = String(g.gift.code);
    else errors.gift_code = g.error;
  }

  if (Object.keys(errors).length) return NextResponse.json({ ok: false, errors }, { status: 422 });

  const quote = computeQuote({
    type,
    plan: f.plan as PlanId,
    discountPlan: f.discount_plan as DiscountPlanId,
    addons,
    courseLevel: course?.level as string,
    hasCourse: Boolean(course),
    hasGroup: Boolean(group),
    coupon,
  });

  if (coupon && coupon.minimum_amount && quote.subtotal < coupon.minimum_amount) {
    return NextResponse.json({ ok: false, errors: { coupon_code: `This coupon needs an order of at least $${coupon.minimum_amount}` } }, { status: 422 });
  }
  if (coupon && type === "maker-series" && quote.total <= 0) {
    return NextResponse.json({ ok: false, errors: { coupon_code: "This coupon can't be used for a full course discount online. Contact Member Services." } }, { status: 422 });
  }
  if (coupon && quote.discount === 0) {
    return NextResponse.json({ ok: false, errors: { coupon_code: "This coupon doesn't apply to what you selected" } }, { status: 422 });
  }

  const folder = `signups/${normEmail(f.email).replace(/[^a-z0-9]/g, "_")}`;
  const photo_path = photo && photo.size > 0 ? await saveFile(folder, photo, photo.name) : existing?.photo_path;
  const discount_proof_path =
    f.plan === "discounted" && f.discount_type !== "Artisan"
      ? proof && proof.size > 0 ? await saveFile(folder, proof, proof.name) : existing?.discount_proof_path
      : null;
  const sigBuf = Buffer.from(signature.split(",")[1], "base64");
  const signature_path = await saveFile(folder, new Blob([sigBuf], { type: "image/png" }), "signature.png");

  const record = {
    type,
    plan: type === "membership" ? f.plan : null,
    discount_type: f.plan === "discounted" ? f.discount_type : null,
    discount_plan: f.plan === "discounted" ? f.discount_plan : null,
    discount_proof_link: f.plan === "discounted" && f.discount_type === "Artisan" ? f.discount_proof_link : null,
    discount_proof_path,
    addon_credits: type === "membership" && !!addons.credits,
    addon_adobe: type === "membership" && !!addons.adobe,
    addon_shipping: type === "membership" && !!addons.shipping,
    addon_access24: type === "membership" && !!addons.access24,
    coupon_code: coupon?.code ?? null,
    // Only written when used, so sign-ups keep working on a database without migration 0012.
    ...(giftCode || existing?.gift_code ? { gift_code: giftCode } : {}),
    group_id: group?.id ?? null,
    course_id: course?.id ?? null,
    course_name: course?.name ?? null,
    quote_lines: quote.lines,
    subtotal: quote.subtotal,
    coupon_discount: quote.discount,
    total: quote.total,
    interval: quote.interval,
    first_name: f.first_name,
    last_name: f.last_name,
    preferred_name: f.preferred_name || null,
    email: normEmail(f.email),
    phone: f.phone,
    dob: f.dob,
    photo_path,
    address_line1: f.address_line1,
    address_line2: f.address_line2 || null,
    city: f.city,
    state: f.state,
    postal_code: f.postal_code,
    country: f.country,
    ec_first_name: f.ec_first_name,
    ec_last_name: f.ec_last_name,
    ec_phone: f.ec_phone,
    signature_path,
    signed_at: new Date().toISOString(),
    terms_version: TERMS_VERSION,
    signer_ip: req.headers.get("x-forwarded-for")?.split(",")[0] ?? null,
    status: "submitted",
    integration_status: "Pending",
    integration_error: null,
  };

  const signup = existing
    ? await db.update("signups", existing.id, record)
    : await db.insert("signups", { ...record, resume_token: newToken() });

  try {
    const { redirect } = await runIntegration(signup.id, { returnUrl: safeEmbedReturn(form.get("embed_return")) });
    return NextResponse.json({ ok: true, redirect });
  } catch (err) {
    if (err instanceof UserFacingError) return NextResponse.json({ ok: false, errors: { _form: err.message } }, { status: 409 });
    // Record is saved and flagged for staff; tell the person plainly.
    return NextResponse.json(
      { ok: false, errors: { _form: "We saved your sign-up but couldn't start payment. Our team has been notified and will reach out — no need to resubmit." } },
      { status: 502 },
    );
  }
}
