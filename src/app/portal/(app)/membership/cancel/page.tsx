import Link from "next/link";
import { niceDate } from "@/lib/portal-mock";
import { memberBilling, memberRequests, requireMember } from "@/lib/portal-member";
import { CANCEL_REASONS } from "@/lib/requests";
import { requestLeaveGroupAction } from "@/app/portal/actions";
import CancelFlow from "@/components/portal/CancelFlow";
import { requestError } from "@/lib/portal-errors";
import { Alert, Panel } from "@/components/portal/ui";

export default async function Cancel({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const me = await requireMember();
  const { error } = await searchParams;
  const requests = await memberRequests(me);
  const openCancel = requests?.find((r) => (r.type === "cancel" || r.type === "group_remove") && (r.status === "open" || r.status === "waiting_member"));

  const body = async () => {
    if (openCancel) {
      return (
        <Panel>
          <p className="text-sm text-[#33424a]">You already asked to {openCancel.type === "cancel" ? "cancel" : "leave your group"} on {niceDate(openCancel.created_at)}. Member Services will reply on your home page.</p>
          <Link href="/portal" className="nf-btn mt-4 text-sm">Back to home</Link>
        </Panel>
      );
    }
    if (me.kind === "individual") {
      const b = await memberBilling(me);
      if (b?.endsOn) {
        return (
          <Panel>
            <p className="text-sm text-[#33424a]">Your membership already ends on <b>{niceDate(b.endsOn)}</b>. Changed your mind? Contact Member Services.</p>
            <Link href="/portal" className="nf-btn mt-4 text-sm">Back to home</Link>
          </Panel>
        );
      }
      return (
        <CancelFlow
          plan={b?.plan.label ?? me.type}
          addons={b?.addons.map((a) => a.label) ?? []}
          lastBilling={b?.nextCharge ? niceDate(b.nextCharge.date) : null}
          storage={me.storage}
          reasons={CANCEL_REASONS}
          demo={Boolean(me.demo)}
        />
      );
    }
    if (me.kind === "group") {
      return (
        <Panel>
          <h2 className="text-xl font-semibold text-nf-navy">Leave {me.groupName}</h2>
          <p className="mt-2 text-sm text-[#33424a]">Your membership is paid for by your group. Ask Member Services to take you off the group; they&apos;ll confirm the date your access ends.</p>
          {me.storage.some((s) => s.held) && <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">You still have hold tags out. Please return them to the front desk before your last day.</p>}
          <form action={requestLeaveGroupAction} className="mt-4 space-y-3">
            <textarea name="note" rows={3} maxLength={2000} className="nf-input" placeholder="Anything Member Services should know? (optional)" />
            <button className="nf-btn text-sm">Ask to leave the group</button>
          </form>
        </Panel>
      );
    }
    return (
      <Panel>
        <p className="text-sm">Your membership is part of your lease with {me.groupName}. Contact Member Services to change or end it.</p>
        <Link href="/portal/help/new?category=Workshop%20%2F%20lease&subject=End%20my%20lease" className="nf-btn mt-4 text-sm">Contact Member Services</Link>
      </Panel>
    );
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/portal" className="text-sm text-nf-blue">← Home</Link>
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">{me.kind === "group" ? "Leave group" : "Cancel membership"}</h1>
      {requestError(error) && <Alert tone="red" title="Request not sent">{requestError(error)}</Alert>}
      {await body()}
    </div>
  );
}
