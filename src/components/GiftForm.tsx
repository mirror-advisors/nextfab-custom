"use client";
import { useState } from "react";
import { Field } from "./fields";

type Errors = Record<string, string>;

export default function GiftForm({ presets, min, max, cancelled }: { presets: number[]; min: number; max: number; cancelled?: boolean }) {
  const [choice, setChoice] = useState<string>(String(presets[1] ?? presets[0]));
  const [custom, setCustom] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [msgLen, setMsgLen] = useState(0);
  const amount = choice === "custom" ? custom.replace(/[$,\s]/g, "") : choice;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body: Record<string, string> = { amount };
    fd.forEach((v, k) => { if (k !== "preset" && k !== "custom_amount") body[k] = String(v); });
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch("/api/gift", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const r = await res.json().catch(() => ({ ok: false }));
      if (r.ok && r.url) { window.location.href = r.url; return; }
      setErrors(r.errors ?? { _form: "Something went wrong on our side. Please try again." });
    } catch {
      setErrors({ _form: "Network error. Your entries are still here. Please try again." });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} noValidate className="mt-10 grid gap-5 bg-white p-6 shadow-sm sm:grid-cols-2 sm:p-8">
      {cancelled && !errors._form && <p className="text-sm text-gray-600 sm:col-span-2">Payment cancelled. Nothing was charged; your gift card wasn&apos;t sent.</p>}
      {errors._form && <p className="nf-err sm:col-span-2">{errors._form}</p>}

      <fieldset className="sm:col-span-2">
        <legend className="nf-label nf-req">Amount</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {[...presets.map(String), "custom"].map((v) => (
            <label key={v} className={`cursor-pointer border px-4 py-2 text-sm ${choice === v ? "border-nf-blue bg-nf-blue text-white" : "border-gray-300 bg-white"}`}>
              <input type="radio" name="preset" value={v} checked={choice === v} onChange={() => setChoice(v)} className="sr-only" />
              {v === "custom" ? "Other amount" : `$${v}`}
            </label>
          ))}
        </div>
        {choice === "custom" && (
          <div className="mt-3 max-w-[12rem]">
            <label htmlFor="custom_amount" className="sr-only">Other amount in dollars</label>
            <div className="flex items-center gap-2"><span>$</span>
              <input id="custom_amount" name="custom_amount" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value)} className="nf-input" placeholder={`${min}–${max}`} aria-invalid={!!errors.amount} />
            </div>
          </div>
        )}
        {errors.amount ? <p className="nf-err">{errors.amount}</p> : <p className="mt-1 text-xs text-gray-500">From ${min} to ${max.toLocaleString("en-US")}.</p>}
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

      <button disabled={busy} className="nf-btn py-3 uppercase tracking-wider sm:col-span-2">{busy ? "Opening payment…" : `Continue to payment${amount && /^\d+$/.test(amount) ? ` · $${amount}` : ""}`}</button>
    </form>
  );
}
