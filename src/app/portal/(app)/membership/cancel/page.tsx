import Link from "next/link";
import { currentPersona, niceDate } from "@/lib/portal-mock";
import CancelFlow from "@/components/portal/CancelFlow";
import { Panel } from "@/components/portal/ui";

export default async function Cancel() {
  const me = await currentPersona();
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/portal" className="text-sm text-nf-blue">← Home</Link>
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Cancel membership</h1>
      {me.billing ? (
        <CancelFlow
          plan={me.billing.plan.label}
          addons={me.billing.addons.map((a) => a.label)}
          lastBilling={niceDate(me.billing.nextCharge.date)}
          storage={me.storage}
        />
      ) : (
        <Panel>
          <p className="text-sm">Your membership is part of {me.groupName}. Ask your group contact or Member Services to end it.</p>
          <Link href="/portal/help/new?category=Billing&subject=Leave%20my%20group" className="nf-btn mt-4 text-sm">Contact Member Services</Link>
        </Panel>
      )}
    </div>
  );
}
