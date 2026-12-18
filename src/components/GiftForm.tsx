"use client";
import { useState } from "react";
import { Field } from "./fields";
import { openInTopWindow, scrollToTop } from "@/lib/embed-client";
import { money } from "@/lib/pricing";
import { CREDIT_BUNDLE, GIFT_MONTH_CHOICES, GIFT_PLANS, MAX_CREDIT_BUNDLES, bundleAmount, bundleLabel, type GiftPlan } from "@/lib/gift-bundles";

type Errors = Record<string, string>;

/** Set when the form is in an iframe on nextfab.com (/embed/gift). */
type EmbedOptions = { returnUrl: string | null };

export default function GiftForm({ min, max, cancelled, embed }: { min: number; max: number; cancelled?: boolean; embed?: EmbedOptions }) {
  const [payLink, setPayLink] = useState<string | null>(null);
  const [kind, setKind] = useState<"bundle" | "custom">("bundle");
  const [plan, setPlan] = useState<GiftPlan>("month_to_month");
  const [months, setMonths] = useState(1);
  const [credits, setCredits] = useState(0);
  const [custom, setCustom] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [msgLen, setMsgLen] = useState(0);
  const fixedMonths = GIFT_PLANS[plan].months;
  const creditsOk = GIFT_PLANS[plan].credits;
  const bundle = { plan, months: fixedMonths ?? months, credits: creditsOk ? credits : 0 };
  const customAmount = custom.replace(/[$,\s]/g, "");
  const total = kind === "bundle" ? bundleAmount(bundle) : /^\d+$/.test(customAmount) ? Number(customAmount) : null;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // The server prices a bundle itself; the total here is only for show.
    const body: Record<string, string> = kind === "bundle"
      ? { kind, plan, months: String(bundle.months), credits: String(bundle.credits) }
      : { kind, amount: customAmount };
    fd.forEach((v, k) => { if (!["kind", "plan", "months", "credits", "custom_amount"].includes(k)) body[k] = String(v); });
    if (embed?.returnUrl) body.embed_return = embed.returnUrl;
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch("/api/gift", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const r = await res.json().catch(() => ({ ok: false }));
      if (r.ok && r.url) {
        if (!embed) { window.location.href = r.url; return; }
        // Stripe won't load inside a frame: open it in the whole tab. If the browser blocks that,
        // show a link (a fresh click always works).
        if (await openInTopWindow(r.url)) setTimeout(() => { setPayLink(r.url); setBusy(false); }, 3000);
        else { setPayLink(r.url); setBusy(false); }
        return;
      }
      setErrors(r.errors ?? { _form: "Something went wrong on our side. Please try again." });
      if (embed) scrollToTop();
    } catch {
      setErrors({ _form: "Network error. Your entries are still here. Please try again." });
    }
    setBusy(false);
  }

  const chip = (on: boolean) => `cursor-pointer border px-4 py-2 text-sm ${on ? "border-nf-blue bg-nf-blue text-white" : "border-gray-300 bg-white"}`;

  return (
    <form onSubmit={submit} noValidate className="mt-10 grid gap-5 bg-white p-6 shadow-sm sm:grid-cols-2 sm:p-8">
      {cancelled && !errors._form && <p className="text-sm text-gray-600 sm:col-span-2">Payment cancelled. Nothing was charged; your gift card wasn&apos;t sent.</p>}
      {errors._form && <p className="nf-err sm:col-span-2">{errors._form}</p>}

      <fieldset className="sm:col-span-2">
        <legend className="nf-label nf-req">Gift</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          <label className={chip(kind === "bundle")}><input type="radio" name="kind" value="bundle" checked={kind === "bundle"} onChange={() => setKind("bundle")} className="sr-only" />Membership</label>
          <label className={chip(kind === "custom")}><input type="radio" name="kind" value="custom" checked={kind === "custom"} onChange={() => setKind("custom")} className="sr-only" />Other amount</label>
        </div>

        {kind === "bundle" ? (
          <div className="mt-4 space-y-4">
            <div className="space-y-2" role="radiogroup" aria-label="Membership">
              {(Object.keys(GIFT_PLANS) as GiftPlan[]).map((id) => (
                <label key={id} className={`flex cursor-pointer items-start gap-3 border p-3 text-sm ${plan === id ? "border-nf-blue bg-nf-mist" : "border-gray-200"}`}>
                  <input type="radio" name="plan" value={id} checked={plan === id} onChange={() => setPlan(id)} className="mt-1 accent-nf-blue" />
                  <span><span className="font-medium">{GIFT_PLANS[id].label}</span><span className="block text-xs text-gray-500">{GIFT_PLANS[id].hint}</span></span>
                </label>
              ))}
            </div>
            {fixedMonths === null && (
              <div>
                <p className="nf-label">How many months?</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  {GIFT_MONTH_CHOICES.map((m) => (
                    <label key={m} className={chip(months === m)}><input type="radio" name="months" value={m} checked={months === m} onChange={() => setMonths(m)} className="sr-only" />{m} month{m === 1 ? "" : "s"}</label>
                  ))}
                </div>
              </div>
            )}
            {creditsOk && (
              <div>
                <p className="nf-label">{CREDIT_BUNDLE.label}s (optional)</p>
                <div className="mt-1 flex items-center gap-3">
                  <button type="button" aria-label="One fewer Credit Bundle" disabled={credits <= 0} onClick={() => setCredits((n) => Math.max(0, n - 1))} className="h-9 w-9 border border-gray-300 bg-white text-lg disabled:opacity-40">−</button>
                  <span className="w-8 text-center text-lg tabular-nums" aria-live="polite">{credits}</span>
                  <button type="button" aria-label="One more Credit Bundle" disabled={credits >= MAX_CREDIT_BUNDLES} onClick={() => setCredits((n) => Math.min(MAX_CREDIT_BUNDLES, n + 1))} className="h-9 w-9 border border-gray-300 bg-white text-lg disabled:opacity-40">+</button>
                  <span className="text-sm text-gray-500">{money(CREDIT_BUNDLE.price)} each</span>
                </div>
                <p className="mt-1 text-xs text-gray-500">Each Credit Bundle is 200 credits for classes, private training, machine reservations, workshops, and proficiency checks.</p>
              </div>
            )}
            <p className="bg-nf-mist p-3 text-sm">Gift total <span className="font-medium">{money(bundleAmount(bundle))}</span>: {bundleLabel(bundle)}. It arrives as account credit, so they can put it toward any membership.</p>
          </div>
        ) : (
          <div className="mt-3 max-w-[12rem]">
            <label htmlFor="custom_amount" className="sr-only">Amount in dollars</label>
            <div className="flex items-center gap-2"><span>$</span>
              <input id="custom_amount" name="custom_amount" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value)} className="nf-input" placeholder={`${min}–${max}`} aria-invalid={!!errors.amount} />
            </div>
          </div>
        )}
        {errors.amount ? <p className="nf-err">{errors.amount}</p> : kind === "custom" && <p className="mt-1 text-xs text-gray-500">From ${min} to ${max.toLocaleString("en-US")}.</p>}
      </fieldset>

      <h2 className="mt-2 text-lg font-medium sm:col-span-2">Who is it for?</h2>
      <Field label="Their first name" name="recipient_first_name" required error={errors.recipient_first_name}><input id="recipient_first_name" name="recipient_first_name" className="nf-input" autoComplete="off" /></Field>
      <Field label="Their last name" name="recipient_last_name" error={errors.recipient_last_name}><input id="recipient_last_name" name="recipient_last_name" className="nf-input" autoComplete="off" /></Field>
      <Field className="sm:col-span-2" label="Their email" name="recipient_email" required error={errors.recipient_email} hint="The credit waits on their NextFab account under this email. They can also use the gift code with another email.">
        <input id="recipient_email" name="recipient_email" type="email" className="nf-input" autoComplete="off" aria-invalid={!!errors.recipient_email} />
      </Field>
      <label className="flex items-start gap-3 text-sm sm:col-span-2">
        <input type="checkbox" name="email_recipient" defaultChecked className="mt-0.5 h-4 w-4 accent-nf-blue" />
        Email the gift card to them as soon as it&apos;s paid. (Untick to get it yourself and pass it on.)
      </label>
      <Field className="sm:col-span-2" label="Message (optional)" name="message" error={errors.message} hint={`${msgLen}/300`}>
        <textarea id="message" name="message" rows={3} maxLength={300} className="nf-input" onChange={(e) => setMsgLen(e.target.value.length)} />
      </Field>

      <h2 className="mt-2 text-lg font-medium sm:col-span-2">From</h2>
      <Field label="Your first name" name="giver_first_name" required error={errors.giver_first_name}><input id="giver_first_name" name="giver_first_name" className="nf-input" autoComplete="given-name" /></Field>
      <Field label="Your last name" name="giver_last_name" error={errors.giver_last_name}><input id="giver_last_name" name="giver_last_name" className="nf-input" autoComplete="family-name" /></Field>
      <Field className="sm:col-span-2" label="Your email" name="giver_email" required error={errors.giver_email} hint="Your receipt goes here.">
        <input id="giver_email" name="giver_email" type="email" className="nf-input" autoComplete="email" aria-invalid={!!errors.giver_email} />
      </Field>

      {payLink ? (
        <a href={payLink} target="_top" className="nf-btn py-3 text-center uppercase tracking-wider sm:col-span-2">Continue to secure payment</a>
      ) : (
        <button disabled={busy} className="nf-btn py-3 uppercase tracking-wider sm:col-span-2">{busy ? "Opening payment…" : `Continue to payment${total ? ` · ${money(total)}` : ""}`}</button>
      )}
    </form>
  );
}
