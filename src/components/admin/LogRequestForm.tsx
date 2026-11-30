"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";

type Opt = { key: string; label: string };

function Submit() {
  const { pending } = useFormStatus();
  return <button disabled={pending} className="nf-btn text-sm">{pending ? "Saving…" : "Log request"}</button>;
}

// Staff log a request a member made in person or by phone. It joins the same
// Requests queue as portal requests and waits for approval there.
export default function LogRequestForm({ action, reasons, plans, addons, inGroup }: {
  action: (fd: FormData) => void; reasons: string[]; plans: Opt[]; addons: { id: string; label: string }[]; inGroup: boolean;
}) {
  const [type, setType] = useState("cancel");
  return (
    <form action={action} className="space-y-3 text-sm">
      <select name="type" aria-label="Request type" value={type} onChange={(e) => setType(e.target.value)} className="nf-input">
        <option value="cancel">Cancel membership</option>
        <option value="plan_change">Change plan or add-ons</option>
        {inGroup && <option value="group_remove">Leave group</option>}
        <option value="other">Something else</option>
      </select>
      {type === "cancel" && (
        <select name="reason" aria-label="Reason" className="nf-input" defaultValue="">
          <option value="" disabled>Reason</option>
          {reasons.map((r) => <option key={r}>{r}</option>)}
        </select>
      )}
      {type === "plan_change" && (
        <div className="space-y-2 rounded bg-gray-50 p-3">
          <select name="plan" aria-label="New plan" className="nf-input" defaultValue="" required>
            <option value="" disabled>New plan</option>
            {plans.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-1">
            {addons.map((a) => <label key={a.id} className="flex items-center gap-2 text-xs"><input type="checkbox" name="addons" value={a.id} /> {a.label}</label>)}
          </div>
          <p className="text-xs text-gray-500">Tick every add-on they want to keep or add.</p>
        </div>
      )}
      <textarea name="note" aria-label="What the member said" rows={2} placeholder="What the member said" className="nf-input" />
      <Submit />
    </form>
  );
}
