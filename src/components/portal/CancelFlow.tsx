"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { requestCancelAction } from "@/app/portal/actions";

type Props = {
  plan: string;
  addons: string[];
  lastBilling: string | null;
  storage: { label: string; held: boolean }[];
  reasons: string[];
  demo?: boolean;
};

export default function CancelFlow({ plan, addons, lastBilling, storage, reasons, demo }: Props) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [returned, setReturned] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const held = storage.filter((s) => s.held && !(demo && returned));

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await requestCancelAction({ reason, note });
      if (res.ok) setStep(4);
      else setError(res.error);
    });

  const Steps = () => (
    <ol className="mb-6 flex gap-2 text-[11px] uppercase tracking-wider">
      {["What ends", "Storage check", "Confirm", "Requested"].map((s, i) => (
        <li key={s} className={`flex-1 border-t-2 pt-1.5 ${i + 1 <= step ? "border-nf-blue text-nf-navy" : "border-[#dbe5ea] text-[#8a989f]"}`}>{s}</li>
      ))}
    </ol>
  );

  return (
    <div className="rounded-xl border border-[#dbe5ea] bg-white p-6">
      <Steps />
      {step === 1 && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-nf-navy">Here&apos;s what will end</h2>
          <ul className="space-y-1.5 text-sm">
            <li className="flex justify-between border-b border-[#eef2f4] pb-1.5"><span>{plan}</span><span className="text-[#5b6b73]">membership</span></li>
            {addons.map((a) => <li key={a} className="flex justify-between border-b border-[#eef2f4] pb-1.5"><span>{a}</span><span className="text-[#5b6b73]">add-on</span></li>)}
          </ul>
          <p className="text-sm text-[#33424a]">
            Cancellations take effect at the end of your paid period{lastBilling ? <> (your next billing date is <b>{lastBilling}</b>)</> : null}. Door access and reservations end on that date. Member Services confirms the exact date.
          </p>
          <p className="text-xs text-[#5b6b73]">Notice period and refund rules to be confirmed by NextFab.</p>
          <div className="flex gap-2">
            <button onClick={() => setStep(2)} className="nf-btn text-sm">Continue</button>
            <Link href="/portal" className="rounded-md px-4 py-2 text-sm text-[#5b6b73]">Keep my membership</Link>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-nf-navy">Storage check</h2>
          {held.length ? (
            <>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <p className="font-semibold">Return your hold tags before cancelling</p>
                <p className="mt-1">Our records show you still have:</p>
                <ul className="mt-1 list-disc pl-5">{held.map((s) => <li key={s.label}>{s.label}</li>)}</ul>
                <p className="mt-2">Clear the space and return the tag to the front desk. Once staff mark it returned, you can cancel here.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href="/portal/help/new?category=Storage&subject=Return%20my%20hold%20tags" className="nf-btn text-sm">Open a storage request</Link>
                {demo && <button onClick={() => setReturned(true)} className="rounded-md border border-dashed border-[#b9cbd4] px-3 py-2 text-xs text-[#4a5a62]">Demo: simulate tags returned</button>}
              </div>
            </>
          ) : (
            <>
              <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">No storage or hold tags on your account. You can continue.</p>
              <button onClick={() => setStep(3)} className="nf-btn text-sm">Continue</button>
            </>
          )}
        </div>
      )}
      {step === 3 && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-nf-navy">Why are you leaving?</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {reasons.map((r) => (
              <label key={r} className="flex cursor-pointer items-center gap-2 rounded-md border border-[#c9d3d9] px-3 py-2.5 text-sm has-[:checked]:border-nf-sky has-[:checked]:bg-[#eef7fb]">
                <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} className="accent-[#097ab3]" />
                {r}
              </label>
            ))}
          </div>
          <textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className="nf-input" placeholder="Anything we could have done better? (optional)" />
          {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          <button disabled={!reason || pending} onClick={submit} className="nf-btn text-sm">{pending ? "Sending…" : "Request cancellation"}</button>
        </div>
      )}
      {step === 4 && (
        <div className="space-y-3">
          <h2 className="text-xl font-semibold text-nf-navy">Cancellation requested</h2>
          <p className="text-sm text-[#33424a]">Member Services will review it and reply on your home page. Your membership stays active until then; nothing is cancelled until they approve it.</p>
          {demo && <p className="rounded-md border border-dashed border-[#b9cbd4] bg-[#f6fafc] px-3 py-2 text-xs text-[#4a5a62]">Demo: kept in this browser only. Use the Demo panel to reply as staff.</p>}
          <Link href="/portal" className="nf-btn text-sm">Back to home</Link>
        </div>
      )}
    </div>
  );
}
