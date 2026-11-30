import Link from "next/link";
import { currentPersona, niceDate, usd } from "@/lib/portal-mock";
import { Alert, GhostLink, Panel, Pill, Row, toneFor } from "@/components/portal/ui";

export default async function PortalHome() {
  const me = await currentPersona();
  const b = me.billing;
  const openTickets = me.tickets.filter((t) => t.status !== "Closed");

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-[#5b6b73]">Welcome back,</p>
        <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">{me.first} {me.last}</h1>
      </div>

      {b?.alert === "failed" && (
        <Alert tone="red" title="Your last payment didn't go through" action={<Link href="/portal/billing/stripe" className="nf-btn text-sm">Update card</Link>}>
          {usd(b.invoices[0].amount)} on {niceDate(b.invoices[0].date)} was declined. Update your card and Stripe will retry it right away.
        </Alert>
      )}
      {b?.alert === "no-card" && (
        <Alert tone="amber" title="Finish setting up payment" action={<Link href="/portal/billing/stripe?mode=setup" className="nf-btn text-sm">Add a card</Link>}>
          Your sign-up didn&apos;t reach the payment step. Add a card and the front desk will start your membership.
        </Alert>
      )}
      {me.workshop?.notices.length ? (
        <Alert tone="blue" title="Building notices">
          <ul className="list-disc pl-5">{me.workshop.notices.map((n) => <li key={n}>{n}</li>)}</ul>
        </Alert>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Membership" action={<Pill tone={toneFor(me.status)}>{me.status}</Pill>}>
          <Row label="Member number">#{me.memberNumber}</Row>
          <Row label="Type">{me.type}</Row>
          {me.groupName && <Row label="Group">{me.groupName}</Row>}
          <Row label="Member since">{niceDate(me.startDate)}</Row>
          {me.kind === "individual" && (
            <div className="mt-4 flex flex-wrap gap-2">
              <GhostLink href="/portal/billing">Plan &amp; billing</GhostLink>
              <GhostLink href="/portal/membership/cancel">Cancel membership</GhostLink>
            </div>
          )}
        </Panel>

        {b ? (
          <Panel title="Next charge">
            <p className="text-3xl font-semibold text-nf-navy">{usd(b.nextCharge.amount)}</p>
            <p className="text-sm text-[#5b6b73]">on {niceDate(b.nextCharge.date)} · {b.card ? `${b.card.brand} •••• ${b.card.last4}` : "no card on file"}</p>
            <div className="mt-4 space-y-1 text-sm">
              <div className="flex justify-between"><span>{b.plan.label}</span><span>{usd(b.plan.amount)}</span></div>
              {b.addons.map((a) => <div key={a.label} className="flex justify-between text-[#33424a]"><span>{a.label}</span><span>{usd(a.amount)}</span></div>)}
            </div>
          </Panel>
        ) : (
          <Panel title="Billing">
            <p className="text-lg font-semibold text-nf-navy">Billed to your {me.kind === "subtenant" ? "lease" : "group"}</p>
            <p className="mt-1 text-sm text-[#5b6b73]">{me.kind === "subtenant" ? "Your studio lease covers your membership. Questions about rent go to Member Services." : `${me.groupName} pays for your membership. Your saved card is only used if the group asks.`}</p>
          </Panel>
        )}

        <Panel title="Help desk" action={<Link href="/portal/help/new" className="text-sm font-medium text-nf-blue">New request →</Link>}>
          {openTickets.length ? (
            <ul className="divide-y divide-[#eef2f4]">
              {openTickets.map((t) => (
                <li key={t.id}>
                  <Link href={`/portal/help/${t.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:text-nf-blue">
                    <span className="truncate">{t.subject}</span>
                    <Pill tone={toneFor(t.status)}>{t.status}</Pill>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[#5b6b73]">No open requests.</p>
          )}
        </Panel>

        <Panel title="24-hour access" action={<Pill tone={toneFor(me.access24.status)}>{me.access24.status}</Pill>}>
          <p className="text-sm text-[#33424a]">{me.access24.note}</p>
          <div className="mt-4"><GhostLink href="/portal/access">View access</GhostLink></div>
        </Panel>
      </div>
    </div>
  );
}
