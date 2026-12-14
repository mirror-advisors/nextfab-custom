"use client";
import { useState } from "react";
import ConfirmSubmit from "./ConfirmSubmit";
import Select from "@/components/Select";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const REASONS = [
  ["duplicate", "Duplicate charge"],
  ["test", "Test charge"],
  ["cancellation", "Cancellation"],
  ["goodwill", "Goodwill"],
  ["other", "Other"],
] as const;

// Refund form whose confirm button always names the exact amount being refunded.
export default function RefundForm({ action, invoice, idem, left, memberName, limit }: {
  action: (fd: FormData) => void; invoice: string; idem: string; left: number; memberName: string; limit: number | null;
}) {
  const [amount, setAmount] = useState(left);
  const valid = amount > 0 && amount <= left;
  const overLimit = limit !== null && amount > limit;
  return (
    <form action={action} className="mt-2 flex flex-wrap items-end gap-2 rounded bg-gray-50 p-3">
      <input type="hidden" name="invoice" value={invoice} />
      <input type="hidden" name="idem" value={idem} />
      <label className="text-xs">Amount ($)
        <input name="amount" type="number" step="0.01" min="0.5" max={left} value={amount} onChange={(e) => setAmount(Number(e.target.value))} className="nf-input !w-28 !py-1" />
      </label>
      <label className="text-xs">Reason<Select name="reason" ariaLabel="Reason" size="sm" className="w-44" defaultValue={REASONS[0][0]} options={REASONS.map(([v, l]) => ({ value: v, label: l }))} /></label>
      <label className="min-w-48 flex-1 text-xs">Note<input name="note" className="nf-input !py-1" placeholder="Why, for the audit log" /></label>
      {valid
        ? <ConfirmSubmit label={overLimit ? "Ask a manager" : "Refund"} confirm={overLimit ? `Ask a manager to refund ${money(amount)}` : `Refund ${money(amount)} to ${memberName}`} tone={overLimit ? "primary" : "danger"} />
        : <span className="text-xs text-red-700">Enter between $0.50 and {money(left)}.</span>}
      {limit !== null && <p className="w-full text-xs text-gray-500">Your limit is {money(limit)}. Above that, a manager is asked to approve.</p>}
    </form>
  );
}
