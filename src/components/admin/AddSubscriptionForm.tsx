"use client";
import { useMemo, useState } from "react";
import Select from "@/components/Select";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";

type Price = { id: string; amount: number; interval: string; intervalCount: number; label: string };
type Product = { id: string; name: string; prices: Price[] };

const CUSTOM = "custom";
const usd = (n: number) => `$${n.toFixed(2)}`;
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });
// A picked YYYY-MM-DD is a calendar day, not an instant: format it as-is, whatever the browser's zone.
const fmtPicked = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

// Staff start any product from NextFab's Stripe catalog for a member: at a catalog price or a
// custom one, now, on the member's next billing date, or on a set date. The two-step button
// spells out what will be charged and when before anything is sent.
export default function AddSubscriptionForm({ action, catalog, idem, hasCard, nextBilling, memberName }: {
  action: (fd: FormData) => void | Promise<void>;
  catalog: Product[]; idem: string; hasCard: boolean; nextBilling: string | null; memberName: string;
}) {
  const [productId, setProductId] = useState("");
  const [priceId, setPriceId] = useState("");
  const [custom, setCustom] = useState("");
  const [customInterval, setCustomInterval] = useState("month");
  const [qty, setQty] = useState("1");
  const [start, setStart] = useState("now");
  const [day, setDay] = useState("");

  const product = catalog.find((p) => p.id === productId);
  const price = product?.prices.find((p) => p.id === priceId);
  const isCustom = priceId === CUSTOM;
  const q = Math.max(1, Math.floor(Number(qty)) || 1);
  const unit = isCustom ? Number(custom) : price?.amount;
  const every = isCustom ? customInterval : price ? (price.intervalCount > 1 ? `${price.intervalCount} ${price.interval}s` : price.interval) : "";
  const total = unit != null && Number.isFinite(unit) ? Math.round(unit * q * 100) / 100 : null;

  const when = start === "now" ? "now" : start === "next" ? (nextBilling ? `on ${fmtDay(nextBilling)}` : "on the next billing date") : day ? `on ${fmtPicked(day)}` : "";
  const ready = Boolean(product && (price || (isCustom && custom !== "" && total != null && total >= 0)) && (start !== "date" || day));
  const confirm = ready
    ? `${start === "now" ? "Start" : "Schedule"} ${product!.name}${q > 1 ? ` × ${q}` : ""} at ${usd(total!)} / ${every} ${when}${total! > 0 ? (start === "now" ? ", charged to the card on file today" : ", charged then") : ""}`
    : "";
  const noCard = total != null && total > 0 && !hasCard;

  const productOptions = useMemo(() => catalog.map((p) => ({ value: p.id, label: p.name })), [catalog]);
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

  return (
    <form action={action} className="space-y-3 text-sm">
      <input type="hidden" name="idem" value={idem} />
      <Select name="product" ariaLabel="Product" placeholder="Product (type to search)" searchable required value={productId} options={productOptions}
        onChange={(v) => { setProductId(v); const p = catalog.find((x) => x.id === v); setPriceId(p?.prices.length === 1 ? p.prices[0].id : ""); }} />
      {product && (
        <Select name="price" ariaLabel="Price" placeholder="Price" required value={priceId} onChange={setPriceId}
          options={[...product.prices.map((p) => ({ value: p.id, label: p.label })), { value: CUSTOM, label: "Custom price…" }]} />
      )}
      {isCustom && (
        <div className="flex items-center gap-2">
          <span className="text-gray-500">$</span>
          <input name="custom_amount" type="number" min="0" step="0.01" required value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom price" className="nf-input w-32" />
          <span className="text-gray-500">per</span>
          <Select name="custom_interval" ariaLabel="Billing period" size="sm" value={customInterval} onChange={setCustomInterval} options={[{ value: "month", label: "month" }, { value: "year", label: "year" }]} className="w-28" />
        </div>
      )}
      <label className="flex items-center gap-2"><span className="text-gray-500">Quantity</span><input name="quantity" type="number" min="1" max="50" value={qty} onChange={(e) => setQty(e.target.value)} className="nf-input w-20" /></label>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-gray-500">Starts</legend>
        <label className="flex items-center gap-2"><input type="radio" name="start" value="now" checked={start === "now"} onChange={() => setStart("now")} /> Now (first charge today)</label>
        <label className="flex items-center gap-2"><input type="radio" name="start" value="next" checked={start === "next"} onChange={() => setStart("next")} disabled={!nextBilling} /> On the next billing date{nextBilling ? ` (${fmtDay(nextBilling)})` : " (none)"}</label>
        <label className="flex flex-wrap items-center gap-2"><input type="radio" name="start" value="date" checked={start === "date"} onChange={() => setStart("date")} /> On a date
          {start === "date" && <input name="day" type="date" min={tomorrow} required value={day} onChange={(e) => setDay(e.target.value)} className="nf-input w-44" />}
        </label>
      </fieldset>
      {noCard && <p className="rounded bg-amber-50 px-2 py-1 text-amber-800">No card on file. Send {memberName} a card-update link first.</p>}
      {ready && !noCard && <ConfirmSubmit label={start === "now" ? "Start subscription" : "Schedule subscription"} tone="primary" confirm={confirm} />}
    </form>
  );
}
