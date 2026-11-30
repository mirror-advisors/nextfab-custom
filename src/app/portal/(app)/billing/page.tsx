import Link from "next/link";
import { redirect } from "next/navigation";
import { currentPersona, niceDate, usd } from "@/lib/portal-mock";
import { Alert, GhostLink, Panel, Pill, ProtoNote, Row, toneFor } from "@/components/portal/ui";

export default async function Billing() {
  const me = await currentPersona();
  const b = me.billing;
  if (!b) redirect("/portal");
  const monthly = b.plan.amount + b.addons.reduce((s, a) => s + a.amount, 0);

  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Plan &amp; billing</h1>

      {b.alert === "failed" && (
        <Alert tone="red" title="Payment failed" action={<Link href="/portal/billing/stripe" className="nf-btn text-sm">Update card</Link>}>
          Stripe will retry automatically once your card is updated.
        </Alert>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Your plan">
          <Row label={b.plan.label}>{usd(b.plan.amount)} / {b.plan.per}</Row>
          {b.addons.map((a) => <Row key={a.label} label={`${a.label} add-on`}>{usd(a.amount)} / month</Row>)}
          <Row label="Total each month"><span className="text-base">{usd(monthly)}</span></Row>
          {b.coupon && (
            <div className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              Coupon <b>{b.coupon.code}</b> · {b.coupon.text}. {b.coupon.ends}.
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <GhostLink href="/portal/help/new?category=Billing&subject=Change%20my%20plan">Request a plan change</GhostLink>
            <GhostLink href="/portal/membership/cancel">Cancel membership</GhostLink>
          </div>
        </Panel>

        <Panel title="Payment method">
          {b.card ? (
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-[72px] items-center justify-center rounded-md bg-gradient-to-br from-[#1a3a4a] to-nf-navy text-xs font-semibold text-white">{b.card.brand}</div>
              <div>
                <p className="font-medium text-nf-navy">•••• {b.card.last4}</p>
                <p className="text-sm text-[#5b6b73]">Expires {b.card.exp}</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#5b6b73]">No card on file.</p>
          )}
          <p className="mt-3 text-sm text-[#5b6b73]">Next charge {usd(b.nextCharge.amount)} on {niceDate(b.nextCharge.date)}.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/portal/billing/stripe" className="nf-btn text-sm">Update card</Link>
          </div>
          <div className="mt-4"><ProtoNote>opens Stripe&apos;s hosted Customer Portal (a stand-in page here).</ProtoNote></div>
        </Panel>
      </div>

      <Panel title="Invoices">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-[#5b6b73]">
              <tr><th className="py-2 pr-4 font-medium">Date</th><th className="py-2 pr-4 font-medium">Description</th><th className="py-2 pr-4 font-medium">Amount</th><th className="py-2 pr-4 font-medium">Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-[#eef2f4]">
              {b.invoices.map((i) => (
                <tr key={i.id}>
                  <td className="whitespace-nowrap py-3 pr-4">{niceDate(i.date)}</td>
                  <td className="py-3 pr-4 text-[#33424a]">{i.description}</td>
                  <td className="py-3 pr-4 font-medium">{usd(i.amount)}</td>
                  <td className="py-3 pr-4"><Pill tone={toneFor(i.status)}>{i.status}</Pill></td>
                  <td className="py-3 text-right">{i.status === "Paid" ? <span className="text-nf-blue underline">PDF</span> : <Link href="/portal/billing/stripe" className="text-nf-blue underline">Pay now</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
