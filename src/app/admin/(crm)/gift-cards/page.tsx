import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/store";
import { giftAmount, giverName, recipientName, remainingCredit } from "@/lib/gift-cards";
import { stripeDashboardUrl } from "@/lib/admin-stripe";
import { Badge, PageHead, Table, fmtDateTime, statusTone } from "@/components/admin/ui";

export const dynamic = "force-dynamic";

const LABEL: Record<string, string> = { pending: "Not paid", active: "Waiting for sign-up", redeemed: "On member's account", cancelled: "Cancelled" };

// Gift cards bought on /gift. The credit lives on the recipient's Stripe customer; "Credit left"
// is that customer's current balance (it can include other credits staff gave).
export default async function GiftCards() {
  await requireStaff("view_payments");
  const gifts = await db.list("gift_cards", { order: "created_at", ascending: false, limit: 200 });
  const left = new Map<string, number | null>();
  await Promise.all(gifts.filter((g) => g.recipient_customer_id).slice(0, 50).map(async (g) => {
    left.set(g.id, await remainingCredit(String(g.recipient_customer_id)).catch(() => null));
  }));
  return (
    <>
      <PageHead title="Gift cards" sub="Bought on the gift card page. The amount sits as a credit on the recipient's Stripe account and comes off their membership and add-on invoices." />
      <Table head={["Bought", "Amount", "For", "From", "Code", "Status", "Credit left", ""]} empty={!gifts.length}>
        {gifts.map((g) => {
          const cus = g.recipient_customer_id ? String(g.recipient_customer_id) : "";
          const credit = left.get(g.id);
          return (
            <tr key={g.id} className="align-top hover:bg-gray-50">
              <td className="px-4 py-3 whitespace-nowrap">{fmtDateTime(g.paid_at ?? g.created_at)}</td>
              <td className="px-4 py-3 font-medium">{giftAmount(g)}{g.covers ? <div className="max-w-[14rem] text-xs font-normal text-gray-500">{String(g.covers)}</div> : null}</td>
              <td className="px-4 py-3">
                {g.member_id ? <Link className="text-nf-blue underline" href={`/admin/members/${g.member_id}`}>{recipientName(g)}</Link>
                  : g.lead_id ? <Link className="text-nf-blue underline" href={`/admin/leads/${g.lead_id}`}>{recipientName(g)}</Link>
                  : recipientName(g)}
                <div className="text-xs text-gray-500">{String(g.recipient_email)}</div>
              </td>
              <td className="px-4 py-3">{giverName(g)}<div className="text-xs text-gray-500">{String(g.giver_email)}</div></td>
              <td className="px-4 py-3 font-mono text-xs">{String(g.code)}</td>
              <td className="px-4 py-3"><Badge tone={statusTone(g.status === "redeemed" ? "complete" : g.status === "active" ? "submitted" : g.status)}>{LABEL[String(g.status)] ?? String(g.status)}</Badge>
                {g.redeemed_at && g.status === "redeemed" && !g.member_id ? <div className="mt-1 text-xs text-gray-500">Used {fmtDateTime(g.redeemed_at)}</div> : null}
              </td>
              <td className="px-4 py-3">{credit === undefined ? "" : credit === null ? "?" : `$${(credit / 100).toFixed(2)}`}</td>
              <td className="px-4 py-3 whitespace-nowrap text-xs">{cus ? <a className="text-nf-blue underline" target="_blank" rel="noreferrer" href={stripeDashboardUrl(`customers/${cus}`)}>Stripe</a> : null}</td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}
