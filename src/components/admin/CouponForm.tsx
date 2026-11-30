"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function Submit() {
  const { pending } = useFormStatus();
  return <button disabled={pending} className="nf-btn w-full py-2 text-sm">{pending ? "Creating…" : "Create coupon"}</button>;
}

// New coupon form with a live preview of what a Month-to-Month member would pay.
export default function CouponForm({ action, products, idem }: { action: (fd: FormData) => void; products: { key: string; name: string }[]; idem: string }) {
  const [kind, setKind] = useState<"amount" | "percent">("amount");
  const [value, setValue] = useState("25");
  const [duration, setDuration] = useState<"once" | "repeating" | "forever">("once");
  const [months, setMonths] = useState("3");

  const base = 149;
  const num = Number(value) || 0;
  const off = kind === "percent" ? Math.round(base * Math.min(num, 100)) / 100 : Math.min(base, num);
  const today = base - off;
  const later = duration === "once" ? base : today;
  const preview =
    duration === "repeating"
      ? `${money(today)} a month for the first ${Number(months) || 1} months, then ${money(base)}`
      : `${money(today)} today, then ${money(later)} a month`;

  return (
    <form action={action} className="space-y-3 text-sm">
      <input type="hidden" name="idem" value={idem} />
      <label className="block"><span className="nf-label">Code members type</span>
        <input name="code" required pattern="[A-Za-z0-9\-]{3,30}" placeholder="SPRING20" className="nf-input font-mono uppercase" />
      </label>
      <label className="block"><span className="nf-label">Name (staff only)</span>
        <input name="name" placeholder="Spring open house" className="nf-input" />
      </label>
      <div className="flex gap-2">
        <label className="flex-1"><span className="nf-label">Type</span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as "amount" | "percent")} className="nf-input">
            <option value="amount">$ off</option><option value="percent">% off</option>
          </select>
        </label>
        <label className="flex-1"><span className="nf-label">{kind === "percent" ? "Percent" : "Dollars"}</span>
          <input name="value" type="number" min="1" max={kind === "percent" ? 100 : undefined} step="1" required value={value} onChange={(e) => setValue(e.target.value)} className="nf-input" />
        </label>
      </div>
      <div className="flex gap-2">
        <label className="flex-1"><span className="nf-label">Lasts</span>
          <select name="duration" value={duration} onChange={(e) => setDuration(e.target.value as typeof duration)} className="nf-input">
            <option value="once">First payment</option><option value="repeating">Some months</option><option value="forever">Every payment</option>
          </select>
        </label>
        {duration === "repeating" && (
          <label className="w-24"><span className="nf-label">Months</span>
            <input name="months" type="number" min="1" max="36" value={months} onChange={(e) => setMonths(e.target.value)} className="nf-input" />
          </label>
        )}
      </div>
      <div className="flex gap-2">
        <label className="flex-1"><span className="nf-label">Expires (optional)</span><input name="expires" type="date" className="nf-input" /></label>
        <label className="w-28"><span className="nf-label">Max uses</span><input name="max_uses" type="number" min="1" placeholder="No limit" className="nf-input" /></label>
      </div>
      <details>
        <summary className="cursor-pointer text-nf-blue">Only for some plans or add-ons</summary>
        <div className="mt-2 grid gap-1">
          {products.map((p) => (
            <label key={p.key} className="flex items-center gap-2 text-xs"><input type="checkbox" name="applies_to" value={p.key} /> {p.name}</label>
          ))}
          <p className="text-xs text-gray-500">Nothing ticked = the whole order.</p>
        </div>
      </details>
      <p className="rounded bg-sky-50 p-2 text-xs text-sky-900">Preview: a Month-to-Month member ({money(base)}) pays {preview}.</p>
      <Submit />
    </form>
  );
}
