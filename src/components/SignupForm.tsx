"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ADDONS, DISCOUNT_PLANS, DISCOUNT_TYPES, PLANS, SIGNUP_TYPES, computeQuote, couponSummary, money, monthlyExtra,
  type AddonId, type Coupon, type DiscountPlanId, type PlanId, type SignupType,
} from "@/lib/pricing";
import { MSG, ageOn, checkFile, validateSignup, type FieldErrors } from "@/lib/validation";
import { DateSelect, Field, PhoneInput } from "./fields";
import { shrinkImage } from "@/lib/shrink-image";
import SignaturePad from "./SignaturePad";
import GroupPicker, { type GroupOption } from "./GroupPicker";
import Select from "./Select";
import { SIGN_STATEMENT, TERMS } from "@/lib/terms";
import { onParentViewport, openInTopWindow, scrollToElement, scrollToTop } from "@/lib/embed-client";

type Course = { id: string; name: string; level: string; start_date: string; price: number };

// The form is shown one step at a time. Every step stays mounted (only hidden), so the browser
// keeps typed values and chosen files, and one submit sends everything.
const STEP_FIELDS: string[][] = [
  ["plan", "discount_type", "discount_plan", "discount_proof_link", "discount_proof", "group_id", "course_id"],
  ["first_name", "last_name", "preferred_name", "phone", "email", "confirm_email", "dob", "photo"],
  ["address_line1", "address_line2", "city", "state", "postal_code", "country", "ec_first_name", "ec_last_name", "ec_phone"],
];
const LAST = STEP_FIELDS.length; // the Review & sign step
const stepOf = (k: string) => { const i = STEP_FIELDS.findIndex((f) => f.includes(k)); return i < 0 ? LAST : i; };
const FIRST_STEP: Record<SignupType, string> = { membership: "Choose your plan", group: "Select Your Group", "maker-series": "Choose your course" };

export type SignupInitial = Record<string, string> & { hasPhoto?: string; hasProof?: string };

/** Set when the form is shown in an iframe on NextFab's own website (/embed/...). */
export type EmbedOptions = {
  /** The WordPress page the form sits on (validated on the server), or null if unknown. */
  returnUrl: string | null;
  /** nextfab.com pages the form links to; they open in the whole tab. */
  links: { junior: string; contact: string };
};

export default function SignupForm({ type, groups, courses, initial = {}, resume, embed }: {
  type: SignupType; groups: GroupOption[]; courses: Course[]; initial?: SignupInitial; resume?: string; embed?: EmbedOptions;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const asideRef = useRef<HTMLElement>(null);

  // Embedded on a wide screen, the frame is as tall as the form, so CSS sticky can't keep the
  // summary (and its Continue button) in view. Follow the parent page's scroll instead.
  useEffect(() => {
    if (!embed) return;
    return onParentViewport(({ top, offset }) => {
      const aside = asideRef.current, form = formRef.current;
      if (!aside || !form) return;
      if (window.innerWidth < 1024) { aside.style.transform = ""; return; }
      const formTop = form.getBoundingClientRect().top + window.scrollY;
      const room = form.offsetHeight - aside.offsetHeight;
      const y = Math.max(0, Math.min(room, top + offset + 16 - formTop));
      aside.style.transform = y ? `translateY(${Math.round(y)}px)` : "";
    });
  }, [embed]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  // Embedded only: if the browser won't let the iframe open Stripe itself, the member clicks this.
  const [payLink, setPayLink] = useState<string | null>(null);

  const [plan, setPlan] = useState<PlanId | "">((initial.plan as PlanId) ?? "");
  const [discountType, setDiscountType] = useState(initial.discount_type ?? "");
  const [discountPlan, setDiscountPlan] = useState<DiscountPlanId | "">((initial.discount_plan as DiscountPlanId) ?? "");
  const [addons, setAddons] = useState<Record<AddonId, boolean>>({
    credits: initial.addon_credits === "true", adobe: initial.addon_adobe === "true",
    shipping: initial.addon_shipping === "true", access24: initial.addon_access24 === "true",
  });
  const [groupId, setGroupId] = useState(initial.group_id ?? "");
  const [courseId, setCourseId] = useState(initial.course_id ?? "");
  const [couponInput, setCouponInput] = useState(initial.coupon_code ?? "");
  const [coupon, setCoupon] = useState<Coupon | null>(null);
  const [couponMsg, setCouponMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const couponLive = useRef(initial.coupon_code ?? "");
  const [email, setEmail] = useState(initial.email ?? "");
  const [confirmEmail, setConfirmEmail] = useState(initial.email ?? "");
  const [signature, setSignature] = useState("");

  // A saved sign-up reopens on the last step: everything is filled in, only the signature is new.
  const [step, setStep] = useState(resume ? LAST : 0);
  const [reached, setReached] = useState(resume ? LAST : 0);
  const [dir, setDir] = useState(0);
  const [recap, setRecap] = useState<Record<string, string>>({});
  const focusAfter = useRef<string | null>(null);
  const titles = [FIRST_STEP[type], "Your details", "Address & emergency contact", "Review & sign"];

  function goTo(n: number) {
    if (n === step) return;
    setDir(n > step ? 1 : -1);
    setStep(n);
    setReached((r) => Math.max(r, n));
  }

  function focusField(k: string) {
    const el = document.getElementById(k);
    scrollToElement(el);
    const focusable = el?.matches("input,select,textarea") ? el : el?.querySelector<HTMLElement>("input:not([type=hidden]),select,textarea,canvas,[tabindex]");
    focusable?.focus({ preventScroll: true });
  }

  // After the step changes: jump to the field that needs fixing, or to the top of the new step.
  useEffect(() => {
    if (!dir) return;
    if (focusAfter.current) { focusField(focusAfter.current); focusAfter.current = null; }
    else scrollToTop();
    if (step === LAST && formRef.current) {
      const r: Record<string, string> = {};
      new FormData(formRef.current).forEach((val, k) => { if (typeof val === "string") r[k] = val.trim(); });
      setRecap(r);
    }
  }, [step, dir]);
  useEffect(() => {
    if (resume && formRef.current) {
      const r: Record<string, string> = {};
      new FormData(formRef.current).forEach((val, k) => { if (typeof val === "string") r[k] = val.trim(); });
      setRecap(r);
    }
  }, [resume]);

  const course = courses.find((c) => c.id === courseId);
  const quote = useMemo(
    () => computeQuote({ type, plan, discountPlan, addons, courseLevel: course?.level, hasCourse: !!course, hasGroup: !!groupId, coupon }),
    [type, plan, discountPlan, addons, course, groupId, coupon],
  );

  const setErr = (k: string, v?: string) => setErrors((e) => { const n = { ...e }; if (v) n[k] = v; else delete n[k]; return n; });

  async function applyCoupon() {
    const code = couponInput.trim();
    if (!code) { setCoupon(null); setCouponMsg(null); return; }
    setChecking(true);
    setCouponMsg({ ok: true, text: "Checking…" });
    try {
      const res = await fetch("/api/coupon", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const r = res.ok ? await res.json() : { valid: false, error: res.status === 429 ? "Too many tries. Wait a minute and try again." : "Couldn't check the coupon. Try again." };
      // The member may have edited the code while we were checking: ignore the old answer.
      if (couponLive.current.trim() !== code) return;
      if (r.valid) {
        setCoupon(r.coupon);
        setCouponMsg(null);
        setErr("coupon_code");
      } else {
        setCoupon(null);
        setCouponMsg({ ok: false, text: r.error ?? "Coupon not valid" });
      }
    } catch {
      if (couponLive.current.trim() === code) setCouponMsg({ ok: false, text: "Couldn't check the coupon. Check your connection and try again." });
    } finally {
      setChecking(false);
    }
  }

  // Coming back to this page with the browser's Back button (Stripe → here): un-stick the button.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setSubmitting(false); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Coming back from the payment page: re-check the coupon that was on the sign-up.
  useEffect(() => {
    if (initial.coupon_code) void applyCoupon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const couponLimited = !!coupon && quote.subtotal > 0 && quote.discount === 0;
  const couponText = coupon
    ? couponLimited
      ? coupon.minimum_amount && quote.subtotal < coupon.minimum_amount
        ? `${coupon.code} needs an order of at least ${money(coupon.minimum_amount)}`
        : `${coupon.code} doesn't apply to what you selected`
      : `Coupon Applied: ${coupon.code}, ${couponSummary(coupon, quote.interval)}`
    : null;

  function onFile(name: string) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      const err = checkFile(f);
      if (err) e.target.value = "";
      setErr(name, err ?? undefined);
    };
  }

  function showErrors(errs: FieldErrors) {
    setErrors(errs);
    const keys = Object.keys(errs).filter((k) => k !== "_form");
    if (!keys.length) return;
    const s = Math.min(...keys.map(stepOf));
    const first = keys.find((k) => stepOf(k) === s)!;
    if (s === step) focusField(first);
    else { focusAfter.current = first; goTo(s); }
  }

  async function onSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    const fd = new FormData(formRef.current!);
    fd.set("signature", signature);
    const fields: Record<string, string> = {};
    fd.forEach((v, k) => { if (typeof v === "string") fields[k] = v; });
    const photo = fd.get("photo") as File | null;
    const proof = fd.get("discount_proof") as File | null;
    const errs = validateSignup(type, fields, {
      photo: (photo?.size ?? 0) > 0 || initial.hasPhoto === "true",
      proof: (proof?.size ?? 0) > 0 || initial.hasProof === "true",
      signature: !!signature,
    });
    if (couponInput.trim() && !coupon) errs.coupon_code = "Apply a valid coupon or clear the field";
    if (couponLimited) errs.coupon_code = couponText ?? "Coupon not valid";
    // Before the last step, "Next" only checks the fields on this step.
    if (step < LAST) {
      const here = Object.fromEntries(Object.entries(errs).filter(([k]) => stepOf(k) === step));
      setErrors(here);
      if (Object.keys(here).length) focusField(Object.keys(here)[0]);
      else goTo(step + 1);
      return;
    }
    if (Object.keys(errs).length) { showErrors(errs); return; }
    setErrors({});
    if (!coupon) fd.delete("coupon_code");
    setSubmitting(true);
    // Phone photos are often 3-8 MB; shrink them so the whole request stays under the host's limit.
    for (const k of ["photo", "discount_proof"]) {
      const f = fd.get(k);
      if (f instanceof File && f.size > 0) fd.set(k, await shrinkImage(f));
    }
    const total = ["photo", "discount_proof"].reduce((a, k) => a + ((fd.get(k) as File | null)?.size ?? 0), 0);
    if (total > 4 * 1024 * 1024) {
      setErrors({ _form: "Your files are too large to send together (4 MB in total). Use a smaller photo or a smaller proof file." });
      setSubmitting(false);
      scrollToTop();
      return;
    }
    try {
      const res = await fetch("/api/signup", { method: "POST", body: fd });
      if (res.status === 413) throw Object.assign(new Error("too large"), { tooLarge: true });
      const data = await res.json().catch(() => ({ ok: false, errors: { _form: res.status === 429 ? "Too many attempts. Wait a minute and try again." : "Something went wrong on our side. Your entries are still here. Please try again." } }));
      if (data.ok) {
        if (embed) {
          // Stripe Checkout (and the welcome page) open in the whole tab, not inside the iframe.
          // Some browsers block leaving the frame without an error, so if we're still here
          // after a moment, show a link the member clicks (a fresh click is always allowed).
          const abs = new URL(data.redirect, window.location.href).href;
          if (await openInTopWindow(abs)) setTimeout(() => setPayLink(abs), 3000);
          else setPayLink(abs);
        } else if (data.redirect.startsWith("http")) window.location.href = data.redirect;
        else router.push(data.redirect);
        return;
      }
      const errs: FieldErrors = data.errors ?? { _form: "Something went wrong. Please try again." };
      if (Object.keys(errs).some((k) => k !== "_form")) showErrors(errs);
      else { setErrors(errs); scrollToTop(); }
    } catch (err) {
      setErrors({ _form: (err as { tooLarge?: boolean }).tooLarge
        ? "Your files are too large to upload. Use a smaller photo (under 4 MB) and try again."
        : "Network error. Your entries are still here. Please try again." });
      scrollToTop();
    }
    setSubmitting(false);
  }

  const v = (k: string) => initial[k] ?? "";
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="grid gap-10 lg:grid-cols-[1fr_340px]">
      <input type="hidden" name="type" value={type} />
      {embed?.returnUrl && <input type="hidden" name="embed_return" value={embed.returnUrl} />}
      {resume && <input type="hidden" name="resume" value={resume} />}

      <div className="min-w-0 bg-white p-5 shadow-sm sm:p-8">
        {errors._form && <div role="alert" className="mb-6 border-l-4 border-red-500 bg-red-50 p-4 text-sm text-red-800">{errors._form}</div>}
        {resume && (
          <div role="status" className="mb-6 border-l-4 border-nf-sky bg-nf-mist p-4">
            <p className="text-lg font-medium text-nf-navy">You&apos;re almost a member.</p>
            <p className="mt-1 text-sm">Your agreement is saved and no payment has gone through yet. Your details are filled in from before. Sign again below and continue to payment, or use the steps above to change anything.</p>
          </div>
        )}

        <Steps titles={titles} step={step} reached={reached} onGo={goTo} />

        <div hidden={step !== 0} className={step === 0 ? stepAnim(dir) : ""}>
        {type === "membership" && (
          <Section n={1} title="Choose your plan" sub="Prices update automatically as you choose.">
            <div id="plan" className="grid gap-3 sm:grid-cols-2">
              {(Object.keys(PLANS) as PlanId[]).map((id) => (
                <label key={id} className={`cursor-pointer border-2 p-4 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-nf-sky ${plan === id ? "border-nf-sky bg-nf-mist" : "border-gray-200 hover:border-gray-300"}`}>
                  <input type="radio" name="plan" value={id} checked={plan === id} className="sr-only" onChange={() => {
                    setPlan(id); setErr("plan");
                    if (id === "six_month") setAddons((a) => ({ ...a, credits: false }));
                  }} />
                  <span className="block font-medium">{PLANS[id].label}</span>
                  <span className="text-sm text-gray-600">{id === "discounted" ? "Starting at $116 / month. Proof of eligibility required" : `${money(PLANS[id].price)} / ${PLANS[id].per}`}</span>
                  {PLANS[id].note && <span className="mt-1 block text-xs text-gray-500">{PLANS[id].note}</span>}
                </label>
              ))}
            </div>
            {errors.plan && <p className="nf-err">{errors.plan}</p>}

            {plan === "discounted" && (
              <div className="mt-6 grid gap-5 border-l-4 border-nf-sky bg-nf-mist/60 p-5 sm:grid-cols-2">
                <p className="text-sm text-gray-600 sm:col-span-2">For artisans, current students, recent graduates (up to one year after graduation), educators, military personnel, veterans, seniors and first responders.</p>
                <Field label="Discount type" name="discount_type" required error={errors.discount_type}>
                  <Select id="discount_type" name="discount_type" value={discountType} invalid={!!errors.discount_type} options={[...DISCOUNT_TYPES]}
                    onChange={(v) => { setDiscountType(v); setErr("discount_type"); }} />
                </Field>
                <Field label="Discounted plan" name="discount_plan" required error={errors.discount_plan}>
                  <Select id="discount_plan" name="discount_plan" value={discountPlan} invalid={!!errors.discount_plan}
                    options={(Object.keys(DISCOUNT_PLANS) as DiscountPlanId[]).map((k) => ({ value: k, label: `${DISCOUNT_PLANS[k].label} — ${money(DISCOUNT_PLANS[k].price)}/month` }))}
                    onChange={(v) => { setDiscountPlan(v as DiscountPlanId); setErr("discount_plan"); }} />
                </Field>
                {discountType === "Artisan" ? (
                  <Field className="sm:col-span-2" label="Website, Instagram or portfolio link" name="discount_proof_link" required error={errors.discount_proof_link}>
                    <input id="discount_proof_link" name="discount_proof_link" className="nf-input" defaultValue={v("discount_proof_link")} placeholder="https://… or @handle" aria-invalid={!!errors.discount_proof_link} />
                  </Field>
                ) : discountType ? (
                  <Field className="sm:col-span-2" label="Proof of eligibility" name="discount_proof" required error={errors.discount_proof} hint={initial.hasProof === "true" ? "A file is already on record — upload only to replace it." : "Student ID, military ID, educator badge, etc. PNG, JPG, GIF or PDF up to 4 MB."}>
                    <input id="discount_proof" name="discount_proof" type="file" accept=".png,.jpg,.jpeg,.gif,.pdf" className="nf-input" onChange={onFile("discount_proof")} />
                  </Field>
                ) : null}
              </div>
            )}

            {plan && (
              <div className="mt-6">
                <h3 className="mb-3 font-medium">Add-ons</h3>
                <div className="divide-y divide-gray-100 border border-gray-200">
                  {(Object.keys(ADDONS) as AddonId[]).filter((id) => !(id === "credits" && plan === "six_month")).map((id) => (
                    <div key={id} className="flex flex-wrap items-center gap-4 p-4">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{ADDONS[id].label} <span className="text-nf-blue">{money(ADDONS[id].price)} / month</span></p>
                        <p className="text-sm text-gray-500">{ADDONS[id].details}</p>
                      </div>
                      <div className="flex overflow-hidden rounded-full border border-gray-300 text-sm">
                        {(["yes", "no"] as const).map((yn) => (
                          <label key={yn} className={`cursor-pointer px-4 py-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-nf-sky ${(addons[id] ? "yes" : "no") === yn ? "bg-nf-blue text-white" : "bg-white"}`}>
                            <input type="radio" className="sr-only" name={`addon_${id}`} value={yn} checked={(addons[id] ? "yes" : "no") === yn} onChange={() => setAddons((a) => ({ ...a, [id]: yn === "yes" }))} />
                            {yn === "yes" ? (id === "access24" ? "Yes, notify me when I'm eligible" : "Yes") : "No"}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                {plan === "six_month" && <p className="mt-2 text-sm text-gray-500">Credit Bundle isn&apos;t offered with the Six-Month Bundle — $1,200 in credits are already included. Add-ons are billed monthly, separately from the bundle, starting today.</p>}
              </div>
            )}
          </Section>
        )}

        {type === "group" && (
          <Section n={1} title="Select Your Group">
            <Field label="Group" name="group_id" required error={errors.group_id}>
              <GroupPicker id="group_id" name="group_id" groups={groups} value={groupId} invalid={!!errors.group_id} describedBy="group_id_hint"
                onChange={(code) => { setGroupId(code); if (code) setErr("group_id"); }} />
            </Field>
            <p id="group_id_hint" className="mt-2 text-sm text-[#5b6b73]">Please enter 0000 if you don&apos;t know your Group ID number.</p>
          </Section>
        )}

        {type === "maker-series" && (
          <Section n={1} title="Choose your course">
            {courses.length === 0 ? (
              <p className="bg-nf-mist p-4 text-sm">No Maker Series courses are open for registration right now. <Link className="text-nf-blue underline" href={embed ? embed.links.contact : "/#contact"} target={embed ? "_top" : undefined}>Contact us</Link> to join the interest list.</p>
            ) : (
              <div id="course_id" className="grid gap-3">
                {courses.map((c) => (
                  <label key={c.id} className={`flex cursor-pointer items-center justify-between gap-4 border-2 p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-nf-sky ${courseId === c.id ? "border-nf-sky bg-nf-mist" : "border-gray-200 hover:border-gray-300"}`}>
                    <input type="radio" name="course_id" value={c.id} className="sr-only" checked={courseId === c.id} onChange={() => { setCourseId(c.id); setErr("course_id"); }} />
                    <span>
                      <span className="block font-medium">{c.name}</span>
                      <span className="text-sm text-gray-500">{c.level} · starts {new Date(c.start_date + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                    </span>
                    <span className="text-lg font-semibold text-nf-blue">{money(c.price)}</span>
                  </label>
                ))}
              </div>
            )}
            {errors.course_id && <p className="nf-err">{errors.course_id}</p>}
          </Section>
        )}
        </div>

        <div hidden={step !== 1} className={step === 1 ? stepAnim(dir) : ""}>
        <Section n={2} title="Your details">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="First name" name="first_name" required error={errors.first_name}>
              <input id="first_name" name="first_name" autoComplete="given-name" className="nf-input" defaultValue={v("first_name")} aria-invalid={!!errors.first_name} />
            </Field>
            <Field label="Last name" name="last_name" required error={errors.last_name}>
              <input id="last_name" name="last_name" autoComplete="family-name" className="nf-input" defaultValue={v("last_name")} aria-invalid={!!errors.last_name} />
            </Field>
            <Field label="Preferred name" name="preferred_name">
              <input id="preferred_name" name="preferred_name" className="nf-input" defaultValue={v("preferred_name")} />
            </Field>
            <Field label="Phone" name="phone" required error={errors.phone}>
              <PhoneInput name="phone" defaultValue={v("phone")} invalid={!!errors.phone} />
            </Field>
            <Field label="Email" name="email" required error={errors.email}>
              <input id="email" name="email" type="email" autoComplete="email" className="nf-input" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />
            </Field>
            <Field label="Confirm email" name="confirm_email" required error={errors.confirm_email}>
              <input id="confirm_email" name="confirm_email" type="email" autoComplete="off" className="nf-input" value={confirmEmail} aria-invalid={!!errors.confirm_email}
                onChange={(e) => { setConfirmEmail(e.target.value); if (errors.confirm_email && e.target.value.trim().toLowerCase() === email.trim().toLowerCase()) setErr("confirm_email"); }}
                onBlur={() => setErr("confirm_email", confirmEmail && confirmEmail.trim().toLowerCase() !== email.trim().toLowerCase() ? MSG.emailMismatch : undefined)}
                onPaste={(e) => e.preventDefault()} />
            </Field>
            <Field label="Date of birth" name="dob" required error={errors.dob} hint="You must be 18 or older. Under 18? See junior memberships.">
              <DateSelect name="dob" defaultValue={v("dob")} invalid={!!errors.dob} minAge={10} maxAge={100}
                onChange={(iso) => setErr("dob", iso && ageOn(iso) < 18 ? MSG.underage : undefined)} />
            </Field>
            <Field label="Member ID photo" name="photo" required error={errors.photo}
              hint={initial.hasPhoto === "true" ? "Photo already on file — upload only to replace it." : "Please upload a photo of your face, from the shoulders up. DO NOT UPLOAD YOUR DRIVER'S LICENSE. Supported formats: PNG, JPG, GIF, or PDF."}>
              <input id="photo" name="photo" type="file" accept=".png,.jpg,.jpeg,.gif,.pdf" className="nf-input" onChange={onFile("photo")} aria-invalid={!!errors.photo} />
            </Field>
          </div>
        </Section>
        </div>

        <div hidden={step !== 2} className={step === 2 ? stepAnim(dir) : ""}>
        <Section n={3} title="Address & emergency contact">
          <h3 className="mb-3 font-medium">Billing address</h3>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field className="sm:col-span-2" label="Address line 1" name="address_line1" required error={errors.address_line1}>
              <input id="address_line1" name="address_line1" autoComplete="address-line1" className="nf-input" defaultValue={v("address_line1")} aria-invalid={!!errors.address_line1} />
            </Field>
            <Field className="sm:col-span-2" label="Address line 2" name="address_line2">
              <input id="address_line2" name="address_line2" autoComplete="address-line2" className="nf-input" defaultValue={v("address_line2")} />
            </Field>
            <Field label="City / District" name="city" required error={errors.city}>
              <input id="city" name="city" autoComplete="address-level2" className="nf-input" defaultValue={v("city")} aria-invalid={!!errors.city} />
            </Field>
            <Field label="State / Province" name="state" required error={errors.state}>
              <input id="state" name="state" autoComplete="address-level1" className="nf-input" defaultValue={v("state")} aria-invalid={!!errors.state} />
            </Field>
            <Field label="Postal code" name="postal_code" required error={errors.postal_code}>
              <input id="postal_code" name="postal_code" autoComplete="postal-code" className="nf-input" defaultValue={v("postal_code")} aria-invalid={!!errors.postal_code} />
            </Field>
            <Field label="Country" name="country" required error={errors.country}>
              <input id="country" name="country" autoComplete="country-name" className="nf-input" defaultValue={v("country") || "United States"} aria-invalid={!!errors.country} />
            </Field>
          </div>

          <h3 className="mb-3 mt-8 font-medium">Emergency contact</h3>
          <div className="grid gap-5 sm:grid-cols-3">
            <Field label="First name" name="ec_first_name" required error={errors.ec_first_name}>
              <input id="ec_first_name" name="ec_first_name" className="nf-input" defaultValue={v("ec_first_name")} aria-invalid={!!errors.ec_first_name} />
            </Field>
            <Field label="Last name" name="ec_last_name" required error={errors.ec_last_name}>
              <input id="ec_last_name" name="ec_last_name" className="nf-input" defaultValue={v("ec_last_name")} aria-invalid={!!errors.ec_last_name} />
            </Field>
            <Field label="Phone" name="ec_phone" required error={errors.ec_phone}>
              <PhoneInput name="ec_phone" defaultValue={v("ec_phone")} invalid={!!errors.ec_phone} />
            </Field>
          </div>
        </Section>
        </div>

        <div hidden={step !== LAST} className={step === LAST ? stepAnim(dir) : ""}>
        <Section n={4} title="Review & sign">
          <Recap type={type} values={recap} plan={plan} addons={addons} groups={groups} course={course} onEdit={goTo} />
          <p id="terms-label" className="nf-label">Terms & Conditions</p>
          <div role="region" aria-labelledby="terms-label" className="h-48 overflow-y-auto whitespace-pre-line border border-gray-200 bg-gray-50 p-4 text-sm leading-6 text-gray-700" tabIndex={0}>{TERMS}</div>
          <label id="agree_terms" className="mt-4 flex items-start gap-3 text-sm">
            <input type="checkbox" name="agree_terms" className="mt-0.5 h-4 w-4 accent-nf-blue" onChange={(e) => e.target.checked && setErr("agree_terms")} />
            {SIGN_STATEMENT}
          </label>
          {errors.agree_terms && <p className="nf-err">{errors.agree_terms}</p>}

          <div id="signature" className="mt-6">
            <p className="nf-label nf-req">Signature</p>
            <SignaturePad onChange={setSignature} invalid={!!errors.signature} />
            {errors.signature && <p className="nf-err">{errors.signature}</p>}
          </div>
          {type === "group" && (
            <p className="mt-6 bg-nf-mist p-4 text-sm leading-6">Group members are not billed directly; your membership is covered under your organization&apos;s agreement. Adult members can add junior members (ages 10 - 17) at any time. <Link href={embed ? embed.links.junior : "/join/junior"} target={embed ? "_top" : undefined} className="text-nf-blue underline">Learn more about junior memberships here</Link>.</p>
          )}
        </Section>
        </div>

        <div className="mt-8 flex items-center justify-between gap-4 border-t border-gray-200 pt-6">
          {step > 0
            ? <button type="button" onClick={() => { setErrors({}); goTo(step - 1); }} className="px-1 py-2 text-sm font-medium text-nf-blue hover:underline">← Back</button>
            : <span />}
          {step < LAST ? (
            <button type="submit" className="nf-btn px-6 py-3 text-sm uppercase tracking-wider">Next: {titles[step + 1]} →</button>
          ) : !payLink && (
            <button type="submit" disabled={submitting} className="nf-btn px-6 py-3 text-sm uppercase tracking-wider">{submitting ? "Saving…" : "Continue →"}</button>
          )}
        </div>
      </div>

      {/* Order summary */}
      <aside ref={asideRef} className={embed ? "lg:self-start" : "lg:sticky lg:top-6 lg:self-start"}>
        <div className="bg-nf-navy p-6 text-white shadow-lg">
          <p className="text-xs uppercase tracking-widest text-nf-ice">{SIGNUP_TYPES[type]} sign-up</p>
          <h3 className="mt-1 text-2xl font-medium">Summary</h3>
          <ul className="mt-5 space-y-2 text-sm">
            {quote.lines.length === 0 && <li className="text-white/50">{type === "group" ? "Select your group" : type === "maker-series" ? "Select a course" : plan === "discounted" ? "Choose your discounted plan" : "Select a plan"} to see your total.</li>}
            {quote.lines.map((l) => (
              <li key={l.label} className="flex justify-between gap-3"><span className="text-white/80">{l.label}</span><span>{money(l.amount)}{l.monthly ? " / mo" : ""}</span></li>
            ))}
            {type === "membership" && addons.access24 && plan && <li className="flex justify-between gap-3 text-white/50"><span>24-Hour Access (billed once approved)</span><span>{money(ADDONS.access24.price)} / mo</span></li>}
          </ul>
          <dl className="mt-5 space-y-2 border-t border-white/15 pt-4 text-sm">
            <div className="flex justify-between"><dt>Sub Total</dt><dd>{money(quote.subtotal)}</dd></div>
            {quote.discount > 0 && <div className="flex justify-between text-nf-ice"><dt>Coupon Applied ({coupon?.code})</dt><dd>−{money(quote.discount)}</dd></div>}
            <div className="flex items-baseline justify-between pt-2 text-lg font-semibold">
              <dt>{quote.interval && quote.interval !== "one-time" ? "Due today" : "Total Amount"}</dt>
              <dd className="text-2xl">{money(quote.total)}</dd>
            </div>
            {quote.interval && quote.interval !== "one-time" && quote.subtotal > 0 && (
              <p className="text-right text-xs text-white/60">
                {(() => {
                  // Stripe discounts every invoice inside the coupon's months: on a 6-month plan
                  // a 3-month coupon only covers the first payment.
                  const per = quote.interval === "6 months" ? 6 : 1;
                  const payments = coupon?.duration === "repeating" ? Math.ceil((coupon.duration_in_months ?? 1) / per) : 0;
                  // Monthly add-ons on the Six-Month Bundle are billed apart from it.
                  const extra = monthlyExtra(quote);
                  const monthly = extra > 0 ? ` + ${money(extra)} / month` : "";
                  if (quote.discount > 0 && payments > 1) return `${money(quote.total - extra)} / ${quote.interval} for the first ${payments} payments, then ${money(quote.subtotal - extra)}${monthly}`;
                  return `Then ${money((coupon?.duration === "forever" && quote.discount > 0 ? quote.total : quote.subtotal) - extra)} / ${quote.interval}${monthly}`;
                })()}
              </p>
            )}
          </dl>

          {type !== "group" && (
            <div className="mt-5">
              <label htmlFor="coupon_code" className="text-xs uppercase tracking-widest text-white/60">Coupon</label>
              <div className="mt-1 flex">
                <input id="coupon_code" name="coupon_code" value={couponInput} autoCapitalize="characters" autoComplete="off" className="nf-input !rounded-none text-nf-ink" placeholder="Code"
                  onChange={(e) => { setCouponInput(e.target.value); couponLive.current = e.target.value; setCoupon(null); setCouponMsg(null); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void applyCoupon(); } }} />
                <button type="button" onClick={applyCoupon} disabled={checking} className="bg-nf-tile px-4 text-sm font-medium hover:bg-nf-sky disabled:opacity-60">{checking ? "…" : "Apply"}</button>
              </div>
              {(couponMsg || couponText || errors.coupon_code) && (
                <p aria-live="polite" className={`mt-1 text-sm ${couponText && !couponLimited ? "text-nf-ice" : couponMsg?.ok ? "text-nf-ice" : "text-red-300"}`}>{couponMsg?.text ?? couponText ?? errors.coupon_code}</p>
              )}
            </div>
          )}

          {payLink ? (
            <a href={payLink} target="_top" className="nf-btn mt-6 w-full py-3 text-center text-base uppercase tracking-wider">
              Continue to secure payment
            </a>
          ) : (
            <button type="submit" disabled={submitting} className="nf-btn mt-6 w-full py-3 text-base uppercase tracking-wider">
              {submitting ? "Saving…" : step < LAST ? "Next" : "Continue"}
            </button>
          )}
          <p className="mt-3 text-center text-xs text-white/50">
            {quote.total > 0
              ? "You'll pay securely with Stripe on the next step."
              : type === "group" && quote.lines.length
                ? "Your group pays. You'll save a card with Stripe on the next step."
                : quote.lines.length
                  ? "Nothing is due today. You'll save a card with Stripe for future payments."
                  : "No payment is due today."}
          </p>
        </div>
        {Object.keys(errors).length > 0 && !errors._form && (
          <p className="mt-3 bg-red-50 p-3 text-sm text-red-800">Please fix {Object.keys(errors).length} highlighted field{Object.keys(errors).length > 1 ? "s" : ""}.</p>
        )}
      </aside>
    </form>
  );
}

// Defined at module level so React doesn't remount the inputs inside on each render.
function Section({ n, title, children, sub }: { n: number; title: string; children: React.ReactNode; sub?: string }) {
  return (
    <section className="border-t border-gray-200 py-8 first:border-t-0 first:pt-0">
      <h2 className="mb-1 flex items-center gap-3 text-xl font-medium">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-nf-blue text-sm text-white">{n}</span>{title}
      </h2>
      {sub && <p className="mb-5 ml-11 text-sm text-gray-500">{sub}</p>}
      <div className={sub ? "" : "mt-5"}>{children}</div>
    </section>
  );
}

const stepAnim = (dir: number) => (dir > 0 ? "nf-step-fwd" : dir < 0 ? "nf-step-back" : "");

function Steps({ titles, step, reached, onGo }: { titles: string[]; step: number; reached: number; onGo: (n: number) => void }) {
  return (
    <nav aria-label="Sign-up steps" className="mb-8">
      <p className="mb-3 text-xs uppercase tracking-widest text-gray-500 sm:hidden">Step {step + 1} of {titles.length} · {titles[step]}</p>
      <ol className="flex items-center gap-2">
        {titles.map((t, i) => {
          const done = i < step, current = i === step, open = i <= reached && !current;
          return (
            <li key={t} className="flex min-w-0 flex-1 items-center gap-2 last:flex-none">
              <button type="button" disabled={!open} onClick={() => onGo(i)} aria-current={current ? "step" : undefined}
                className={`flex min-w-0 items-center gap-2 text-left text-sm leading-tight transition-colors ${open ? "cursor-pointer hover:text-nf-blue" : "cursor-default"} ${current ? "font-medium text-nf-ink" : "text-gray-500"}`}>
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs transition-colors duration-300 ${current ? "bg-nf-blue text-white ring-4 ring-nf-sky/30" : done || i <= reached ? "bg-nf-sky text-white" : "bg-gray-200 text-gray-500"}`}>
                  {done ? "✓" : i + 1}
                </span>
                <span className="hidden max-w-[9rem] lg:inline">{t}</span>
              </button>
              {i < titles.length - 1 && (
                <span className="h-0.5 min-w-4 flex-1 overflow-hidden rounded bg-gray-200">
                  <span className="block h-full bg-nf-sky transition-[width] duration-500 ease-out" style={{ width: i < step ? "100%" : "0%" }} />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Recap({ type, values: f, plan, addons, groups, course, onEdit }: {
  type: SignupType; values: Record<string, string>; plan: PlanId | ""; addons: Record<AddonId, boolean>;
  groups: GroupOption[]; course?: Course; onEdit: (step: number) => void;
}) {
  const choice = type === "membership"
    ? [plan ? (plan === "discounted" && f.discount_plan && Object.hasOwn(DISCOUNT_PLANS, f.discount_plan) ? `${DISCOUNT_PLANS[f.discount_plan as DiscountPlanId].label} (discounted)` : PLANS[plan].label) : "",
       ...(Object.keys(ADDONS) as AddonId[]).filter((a) => addons[a]).map((a) => ADDONS[a].label)].filter(Boolean).join(" + ")
    : type === "group" ? (groups.find((g) => g.code === f.group_id)?.name ?? f.group_id ?? "")
    : course?.name ?? "";
  const rows: [string, string, number][] = [
    [type === "membership" ? "Plan" : type === "group" ? "Group" : "Course", choice, 0],
    ["Name", [f.first_name, f.last_name].filter(Boolean).join(" ") + (f.preferred_name ? ` (${f.preferred_name})` : ""), 1],
    ["Email", f.email ?? "", 1],
    ["Phone", f.phone ?? "", 1],
    ["Address", [f.address_line1, f.address_line2, f.city, [f.state, f.postal_code].filter(Boolean).join(" "), f.country].filter(Boolean).join(", "), 2],
    ["Emergency contact", [[f.ec_first_name, f.ec_last_name].filter(Boolean).join(" "), f.ec_phone].filter(Boolean).join(", "), 2],
  ];
  return (
    <dl className="mb-8 divide-y divide-gray-100 border border-gray-200 text-sm">
      {rows.map(([label, value, s]) => (
        <div key={label} className="flex items-start gap-4 px-4 py-3">
          <dt className="w-36 shrink-0 text-gray-500">{label}</dt>
          <dd className="min-w-0 flex-1 break-words">{value || <span className="text-gray-400">Not entered</span>}</dd>
          <button type="button" onClick={() => onEdit(s)} className="shrink-0 text-nf-blue hover:underline">Edit</button>
        </div>
      ))}
    </dl>
  );
}
