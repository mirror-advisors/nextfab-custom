import Link from "next/link";
import { currentPersona } from "@/lib/portal-mock";
import { Panel, ProtoNote } from "@/components/portal/ui";

// Stand-in for Stripe's hosted Customer Portal (or Checkout in setup mode).
// Real build: a server action that takes the signed-in member's Stripe customer → stripe.billingPortal.sessions.create({ customer, return_url, configuration }) → redirect.
export default async function StripeStandIn({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const me = await currentPersona();
  const { mode } = await searchParams;
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <ProtoNote>
        in the real portal this button sends the member to Stripe ({mode === "setup" ? "Checkout in setup mode" : "Customer Portal"}). Stripe shows the screen below and returns them to Billing.
      </ProtoNote>
      <Panel>
        <div className="mb-5 flex items-center justify-between border-b border-[#eef2f4] pb-4">
          <p className="font-semibold text-nf-navy">NextFab</p>
          <p className="text-xs text-[#5b6b73]">Powered by <b>stripe</b></p>
        </div>
        <p className="text-sm text-[#5b6b73]">{me.email}</p>
        <h2 className="mt-1 text-xl font-semibold text-nf-navy">{mode === "setup" ? "Add a payment method" : "Update payment method"}</h2>
        <div className="mt-5 space-y-3">
          <input readOnly aria-label="Card number" className="nf-input" value="4242 4242 4242 4242" />
          <div className="grid grid-cols-2 gap-3">
            <input readOnly aria-label="Expiry" className="nf-input" value="12 / 30" />
            <input readOnly aria-label="Security code" className="nf-input" value="123" />
          </div>
          <Link href="/portal/billing?updated=1" className="nf-btn w-full py-3">Save card</Link>
        </div>
        <ul className="mt-6 space-y-1 text-xs text-[#5b6b73]">
          <li>On: update card, invoice history.</li>
          <li>Off: cancel, switch plan, change email (handled through NextFab).</li>
        </ul>
      </Panel>
      <Link href="/portal/billing" className="block text-center text-sm text-nf-blue underline">← Return to NextFab</Link>
    </div>
  );
}
