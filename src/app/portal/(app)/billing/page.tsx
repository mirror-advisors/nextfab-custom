import { redirect } from "next/navigation";
import { niceDate, usd } from "@/lib/portal-mock";
import { memberBilling, memberRequests, requireMember } from "@/lib/portal-member";
import { Alert, GhostLink, Panel, Pill, ProtoNote, Row, toneFor } from "@/components/portal/ui";
import { RequestList, StripeButton } from "@/components/portal/Requests";

const per = (p?: string) => (!p || p === "month" ? "month" : p);

export default async function Billing({ searchParams }: { searchParams: Promise<{ requested?: string; error?: string }> }) {
  const me = await requireMember();
  if (me.kind !== "individual") redirect("/portal");
  const { requested, error } = await searchParams;
  const [b, requests] = await Promise.all([memberBilling(me), memberRequests(me)]);
  const billingRequests = requests?.filter((r) => r.type === "plan_change" || r.type === "cancel") ?? null;

  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Plan &amp; billing</h1>

      {error === "stripe" && <Alert tone="red" title="We couldn't open Stripe just now">Please try again in a minute. If it keeps happening, contact Member Services.</Alert>}
      {requested && <Alert tone="blue" title="Plan change requested">Member Services will review it and reply here. Your plan stays the same until they approve it.</Alert>}

      {!b ? (
        <Panel>
          <p className="text-sm text-[#33424a]">{!me.demo && !me.stripeCustomerId ? "No billing is set up on your account yet. If you just signed up, finish the payment step or contact Member Services." : "We couldn't load your billing just now. Please try again in a minute, or contact Member Services."}</p>
        </Panel>
      ) : (
        <>
          {b.alert === "failed" && (
            <Alert tone="red" title="Payment failed" action={<StripeButton />}>
              Update your card and Stripe will retry the payment.
            </Alert>
          )}
          {b.endsOn && <Alert tone="amber" title={`Your membership ends on ${niceDate(b.endsOn)}`}>No further charges after that date.</Alert>}

          <div className="grid gap-5 md:grid-cols-2">
            <Panel title="Your plan">
              <Row label={b.plan.label}>{usd(b.plan.amount)} / {per(b.plan.per)}</Row>
              {b.addons.map((a) => <Row key={a.label} label={`${a.label} add-on`}>{usd(a.amount)} / {per(a.per)}</Row>)}
              {b.coupon && (
                <div className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  Coupon <b>{b.coupon.code}</b> · {b.coupon.text}. {b.coupon.ends}.
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <GhostLink href="/portal/membership/change">Request a plan change</GhostLink>
                {!b.endsOn && <GhostLink href="/portal/membership/cancel">Cancel membership</GhostLink>}
              </div>
            </Panel>

            <Panel title="Payment method">
              {b.card ? (
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-[72px] items-center justify-center rounded-md bg-gradient-to-br from-[#1a3a4a] to-nf-navy text-xs font-semibold capitalize text-white">{b.card.brand}</div>
                  <div>
                    <p className="font-medium text-nf-navy">•••• {b.card.last4}</p>
                    <p className="text-sm text-[#5b6b73]">Expires {b.card.exp}</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-[#5b6b73]">No card on file.</p>
              )}
              {b.nextCharge && <p className="mt-3 text-sm text-[#5b6b73]">Next charge {usd(b.nextCharge.amount)} on {niceDate(b.nextCharge.date)}.</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <StripeButton>{b.card ? "Update card" : "Add a card"}</StripeButton>
              </div>
              <p className="mt-3 text-xs text-[#5b6b73]">Opens Stripe&apos;s secure billing page. You&apos;ll come back here when you&apos;re done.</p>
              {me.demo && <div className="mt-3"><ProtoNote>in the demo this opens a stand-in page.</ProtoNote></div>}
            </Panel>
          </div>

          <Panel title="Invoices">
            {b.invoices.length ? (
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
                        <td className="whitespace-nowrap py-3 text-right">
                          {i.status === "Paid"
                            ? i.pdf && <a href={i.pdf} className="text-nf-blue underline" target="_blank" rel="noreferrer">PDF</a>
                            : i.hostedUrl && (i.status === "Failed" || i.status === "Open") && <a href={i.hostedUrl} className="text-nf-blue underline" target="_blank" rel="noreferrer">Pay now</a>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[#5b6b73]">No invoices yet.</p>
            )}
          </Panel>
        </>
      )}

      <RequestList requests={billingRequests} title="Plan and cancellation requests" />
    </div>
  );
}
