import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { failedInvoices, memberByCustomer, recentActivity, stripeDashboardUrl, stripeMode } from "@/lib/admin-stripe";
import { money } from "@/lib/pricing";
import { Badge, PageHead, Table, fmtDateTime } from "@/components/admin/ui";
import type Stripe from "stripe";

const when = (unix: number | null | undefined) => (unix ? fmtDateTime(new Date(unix * 1000).toISOString()) : "");
const cus = (c: string | Stripe.Customer | Stripe.DeletedCustomer | null) => (typeof c === "string" ? c : c?.id ?? null);

async function who(customerId: string | null, fallback: string | null | undefined) {
  const m = await memberByCustomer(customerId);
  return m ? <Link href={`/admin/members/${m.id}`} className="font-medium text-nf-blue">{`${m.first_name} ${m.last_name ?? ""}`}</Link> : <span>{fallback ?? "Unknown"}</span>;
}

export default async function Payments() {
  await requireStaff("view_payments");
  if (stripeMode === "mock") return <><PageHead title="Payments" /><p className="text-gray-500">Stripe isn&apos;t connected. Set STRIPE_SECRET_KEY.</p></>;
  const [failed, { paid, refunds }] = await Promise.all([failedInvoices(), recentActivity()]);
  const failedRows = await Promise.all(failed.map(async (i) => ({ i, who: await who(cus(i.customer), i.customer_email) })));
  const paidRows = await Promise.all(paid.map(async (i) => ({ i, who: await who(cus(i.customer), i.customer_email) })));
  const refundRows = await Promise.all(refunds.map(async (r) => {
    const ch = typeof r.charge === "string" ? null : r.charge;
    return { r, who: await who(cus(ch?.customer ?? null), ch?.billing_details?.email) };
  }));

  return (
    <>
      <PageHead title="Payments" sub="Failed renewals, recent payments and refunds. Fix a payment from the member's page." />

      <h2 className="mb-3 font-semibold">Failed payments ({failed.length})</h2>
      <div className="mb-8">
        <Table head={["Member", "Amount", "Attempts", "Next retry", "Since", ""]} empty={!failed.length}>
          {failedRows.map(({ i, who }) => (
            <tr key={i.id} className="hover:bg-gray-50">
              <td className="px-4 py-3">{who}</td>
              <td className="px-4 py-3 font-medium">{money((i.amount_due ?? 0) / 100)}</td>
              <td className="px-4 py-3"><Badge tone="red">{i.attempt_count}</Badge></td>
              <td className="px-4 py-3 text-gray-500">{i.next_payment_attempt ? when(i.next_payment_attempt) : "No more retries"}</td>
              <td className="px-4 py-3 text-gray-500">{when(i.created)}</td>
              <td className="px-4 py-3 text-right"><a href={stripeDashboardUrl(`invoices/${i.id}`)} target="_blank" className="text-xs text-gray-500 underline">Stripe ↗</a></td>
            </tr>
          ))}
        </Table>
      </div>

      <div className="grid gap-8 xl:grid-cols-2 [&>*]:min-w-0">
        <div>
          <h2 className="mb-3 font-semibold">Recent payments</h2>
          <Table head={["Member", "Amount", "When"]} empty={!paid.length}>
            {paidRows.map(({ i, who }) => (
              <tr key={i.id} className="hover:bg-gray-50">
                <td className="px-4 py-3">{who}</td>
                <td className="px-4 py-3">{money((i.amount_paid ?? 0) / 100)}{i.total_discount_amounts?.length ? <span className="ml-1 text-xs text-emerald-700">coupon</span> : null}</td>
                <td className="px-4 py-3 text-gray-500">{when(i.status_transitions?.paid_at ?? i.created)}</td>
              </tr>
            ))}
          </Table>
        </div>
        <div>
          <h2 className="mb-3 font-semibold">Recent refunds</h2>
          <Table head={["Member", "Amount", "Reason", "When"]} empty={!refunds.length}>
            {refundRows.map(({ r, who }) => (
              <tr key={r.id} className="hover:bg-gray-50">
                <td className="px-4 py-3">{who}</td>
                <td className="px-4 py-3">{money(r.amount / 100)}</td>
                <td className="px-4 py-3 text-gray-500">{r.metadata?.nf_reason ?? r.reason ?? ""}</td>
                <td className="px-4 py-3 text-gray-500">{when(r.created)}</td>
              </tr>
            ))}
          </Table>
        </div>
      </div>
    </>
  );
}
