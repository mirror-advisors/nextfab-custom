"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import Select from "@/components/Select";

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
      <Select name="type" ariaLabel="Request type" value={type} onChange={setType} options={[{ value: "cancel", label: "Cancel membership" }, { value: "plan_change", label: "Change plan or add-ons" }, ...(inGroup ? [{ value: "group_remove", label: "Leave group" }] : []), { value: "other", label: "Something else" }]} />
      {type === "cancel" && (
        <Select name="reason" ariaLabel="Reason" placeholder="Reason" options={reasons} />
      )}
      {type === "plan_change" && (
        <div className="space-y-2 rounded bg-gray-50 p-3">
          <Select name="plan" ariaLabel="New plan" placeholder="New plan" required options={plans.map((p) => ({ value: p.key, label: p.label }))} />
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
