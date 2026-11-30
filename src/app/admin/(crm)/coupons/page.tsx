import crypto from "crypto";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { createCoupon, endCoupon, listCoupons, setPromoActive, stripeDashboardUrl, stripeMode, type NewCoupon } from "@/lib/admin-stripe";
import { catalogNames } from "@/lib/integration";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";
import CouponForm from "@/components/admin/CouponForm";
import { Badge, PageHead, Table, fmtDate } from "@/components/admin/ui";

export default async function Coupons({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  await requireStaff("coupons");
  const sp = await searchParams;
  if (stripeMode === "mock") return <><PageHead title="Coupons" /><p className="text-gray-500">Stripe isn&apos;t connected. Set STRIPE_SECRET_KEY.</p></>;
  const coupons = await listCoupons();
  const products = Object.entries(catalogNames()).map(([key, name]) => ({ key, name }));

  async function create(fd: FormData) {
    "use server";
    const staff = await requireStaff("coupons");
    const c: NewCoupon = {
      code: String(fd.get("code") ?? ""),
      name: String(fd.get("name") ?? ""),
      kind: fd.get("kind") === "percent" ? "percent" : "amount",
      value: Number(fd.get("value")),
      duration: (["once", "repeating", "forever"].includes(String(fd.get("duration"))) ? fd.get("duration") : "once") as NewCoupon["duration"],
      months: Number(fd.get("months")) || undefined,
      expires: String(fd.get("expires") ?? "") || undefined,
      maxUses: Number(fd.get("max_uses")) || undefined,
      appliesTo: fd.getAll("applies_to").map(String),
    };
    let code = "";
    try {
      const { promo } = await createCoupon(c, String(fd.get("idem")));
      code = promo.code;
      await audit(staff, { action: "coupon.create", summary: `Created coupon ${code}: ${c.kind === "percent" ? `${c.value}%` : `$${c.value}`} off, ${c.duration}${c.months ? ` ${c.months} months` : ""}`, target_type: "coupon", target_id: code, stripe_id: promo.id, after: c });
    } catch (err) {
      redirect(`/admin/coupons?e=${encodeURIComponent((err as Error).message)}`);
    }
    redirect(`/admin/coupons?ok=${encodeURIComponent(`${code} is live. Members can use it on the sign-up form now.`)}`);
  }

  async function toggle(fd: FormData) {
    "use server";
    const staff = await requireStaff("coupons");
    const id = String(fd.get("promo")), code = String(fd.get("code")), on = fd.get("on") === "1";
    await setPromoActive(id, on);
    await audit(staff, { action: on ? "coupon.resume" : "coupon.pause", summary: `${on ? "Resumed" : "Paused"} coupon ${code}`, target_type: "coupon", target_id: code, stripe_id: id });
    redirect(`/admin/coupons?ok=${encodeURIComponent(`${code} ${on ? "resumed" : "paused"}.`)}`);
  }

  async function end(fd: FormData) {
    "use server";
    const staff = await requireStaff("coupons");
    const id = String(fd.get("coupon")), code = String(fd.get("code"));
    await endCoupon(id);
    await audit(staff, { action: "coupon.end", summary: `Ended coupon ${code}. Members already on it keep their discount.`, target_type: "coupon", target_id: code, stripe_id: id });
    redirect(`/admin/coupons?ok=${encodeURIComponent(`${code} ended.`)}`);
  }

  return (
    <>
      <PageHead title="Coupons" sub="Codes members type on the sign-up form. They live in Stripe; changes here apply straight away." />
      {sp.ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{sp.ok}</p>}
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Table head={["Code", "Discount", "Lasts", "Used", "Limits", "Status", ""]} empty={!coupons.length}>
          {coupons.map((c) => {
            const p = c.promos[0];
            const status = !c.valid ? "Ended" : p && !p.active ? "Paused" : "Active";
            return (
              <tr key={c.id} className="align-top hover:bg-gray-50">
                <td className="px-4 py-3">
                  <p className="font-mono font-semibold">{p?.code ?? c.id}</p>
                  <p className="text-xs text-gray-500">{c.name}</p>
                  {c.appliesTo.length > 0 && <p className="text-xs text-gray-500">Only: {c.appliesTo.join(", ")}</p>}
                </td>
                <td className="px-4 py-3">{c.off}</td>
                <td className="px-4 py-3">{c.duration}</td>
                <td className="px-4 py-3">{c.uses}{c.maxUses ? ` / ${c.maxUses}` : ""}</td>
                <td className="px-4 py-3 text-xs text-gray-500">{[p?.expiresAt && `Expires ${fmtDate(p.expiresAt)}`, c.redeemBy && `Redeem by ${fmtDate(c.redeemBy)}`].filter(Boolean).join(" · ") || "None"}</td>
                <td className="px-4 py-3"><Badge tone={status === "Active" ? "green" : status === "Paused" ? "amber" : "gray"}>{status}</Badge></td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-end gap-1.5">
                    {c.valid && p && (
                      <form action={toggle}>
                        <input type="hidden" name="promo" value={p.id} /><input type="hidden" name="code" value={p.code} /><input type="hidden" name="on" value={p.active ? "0" : "1"} />
                        <button className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs">{p.active ? "Pause" : "Resume"}</button>
                      </form>
                    )}
                    {c.valid && (
                      <form action={end}>
                        <input type="hidden" name="coupon" value={c.id} /><input type="hidden" name="code" value={p?.code ?? c.id} />
                        <ConfirmSubmit label="End" confirm={`End ${p?.code ?? c.id} for good`} className="!px-2.5 !py-1 !text-xs" />
                      </form>
                    )}
                    <a href={stripeDashboardUrl(`coupons/${c.id}`)} target="_blank" className="text-xs text-gray-500 underline">Stripe ↗</a>
                  </div>
                </td>
              </tr>
            );
          })}
        </Table>

        <section className="rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">New coupon</h2>
          <CouponForm action={create} products={products} idem={crypto.randomUUID()} />
        </section>
      </div>
      <p className="mt-4 text-xs text-gray-500">Pause stops new uses and can be undone. End is permanent for new sign-ups; members already on the coupon keep it.</p>
    </>
  );
}
