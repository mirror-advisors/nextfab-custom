import Link from "next/link";
import { redirect } from "next/navigation";
import { usd } from "@/lib/portal-mock";
import { memberBilling, memberRequests, requireMember } from "@/lib/portal-member";
import { PLAN_CHOICES, ADDON_CHOICES } from "@/lib/requests";
import { PLANS, DISCOUNT_PLANS, ADDONS, type AddonId } from "@/lib/pricing";
import { requestPlanChangeAction } from "@/app/portal/actions";
import { requestError } from "@/lib/portal-errors";
import { Alert, Panel } from "@/components/portal/ui";

// Listed prices from the sign-up form. Staff see Stripe's exact preview before approving.
function planPrice(key: string) {
  if (key.startsWith("plan_")) {
    const p = PLANS[key.slice(5) as keyof typeof PLANS];
    return p ? `${usd(p.price)} / ${p.per}` : "";
  }
  const d = DISCOUNT_PLANS[key.slice(11) as keyof typeof DISCOUNT_PLANS];
  return d ? `${usd(d.price)} / month · needs approval` : "";
}

// 24-hour access has its own application and safety onboarding, so it isn't offered here.
const ADDON_OPTIONS = ADDON_CHOICES.filter((a) => a.id !== "access24");

export default async function ChangePlan({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const me = await requireMember();
  if (me.kind !== "individual") redirect("/portal");
  const { error } = await searchParams;
  const [b, requests] = await Promise.all([memberBilling(me), memberRequests(me)]);
  const pending = requests?.find((r) => r.type === "plan_change" && (r.status === "open" || r.status === "waiting_member"));
  const current = (b?.plan.label ?? "").toLowerCase();
  const currentPlan = PLAN_CHOICES.find((p) => current.startsWith(p.label.toLowerCase()))?.key;
  const hasAddon = (label: string) => b?.addons.some((a) => a.label.toLowerCase().startsWith(label.toLowerCase())) ?? false;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/portal/billing" className="text-sm text-nf-blue">← Plan &amp; billing</Link>
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Change plan</h1>
      {requestError(error) && <Alert tone="red" title="Request not sent">{requestError(error)}</Alert>}
      {pending ? (
        <Panel>
          <p className="text-sm text-[#33424a]">You already have a plan change waiting for Member Services. They&apos;ll reply on your billing page.</p>
          <Link href="/portal/billing" className="nf-btn mt-4 text-sm">Back to billing</Link>
        </Panel>
      ) : (
        <form action={requestPlanChangeAction} className="space-y-5">
          <Panel title="Plan">
            <div className="grid gap-2">
              {PLAN_CHOICES.map((p) => (
                <label key={p.key} className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-[#c9d3d9] px-3 py-2.5 text-sm has-[:checked]:border-nf-sky has-[:checked]:bg-[#eef7fb]">
                  <span className="flex items-center gap-2">
                    <input type="radio" name="plan" value={p.key} required defaultChecked={p.key === currentPlan} className="accent-[#097ab3]" />
                    {p.label}{p.key === currentPlan && <span className="text-xs text-[#5b6b73]">(current)</span>}
                  </span>
                  <span className="text-[#5b6b73]">{planPrice(p.key)}</span>
                </label>
              ))}
            </div>
          </Panel>
          <Panel title="Add-ons">
            <div className="grid gap-2">
              {ADDON_OPTIONS.map((a) => (
                <label key={a.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-[#c9d3d9] px-3 py-2.5 text-sm has-[:checked]:border-nf-sky has-[:checked]:bg-[#eef7fb]">
                  <span className="flex items-center gap-2">
                    <input type="checkbox" name="addons" value={a.id} defaultChecked={hasAddon(a.label)} className="accent-[#097ab3]" />
                    {a.label}
                  </span>
                  <span className="text-[#5b6b73]">{usd(ADDONS[a.id as AddonId].price)} / month</span>
                </label>
              ))}
            </div>
            <p className="mt-3 text-xs text-[#5b6b73]">The Six-Month Bundle already includes credits. 24-hour access is applied for separately on the Access page and stays on your plan.</p>
          </Panel>
          <Panel>
            <textarea name="note" rows={3} maxLength={2000} className="nf-input" placeholder="Anything Member Services should know? (optional)" />
            <p className="mt-3 text-sm text-[#33424a]">Nothing changes yet. Member Services reviews your request, confirms the exact price and start date, and replies here.</p>
            <button className="nf-btn mt-4 text-sm">Request this change</button>
          </Panel>
        </form>
      )}
    </div>
  );
}
