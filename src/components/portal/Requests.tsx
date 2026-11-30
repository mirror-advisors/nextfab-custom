import { PLAN_CHOICES, ADDON_CHOICES, REQUEST_LABEL } from "@/lib/requests";
import type { MemberRequest } from "@/lib/portal-member";
import { niceDate } from "@/lib/portal-mock";
import { openBillingPortalAction } from "@/app/portal/actions";
import { Panel, Pill } from "./ui";

const STATUS: Record<MemberRequest["status"], { label: string; tone: "amber" | "blue" | "green" | "red" }> = {
  open: { label: "With Member Services", tone: "amber" },
  waiting_member: { label: "Waiting on you", tone: "blue" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Not approved", tone: "red" },
};

function summary(r: MemberRequest) {
  if (r.type === "cancel") return r.reason ? `Reason: ${r.reason}` : null;
  if (r.type === "plan_change" && r.details) {
    const plan = PLAN_CHOICES.find((p) => p.key === r.details?.plan)?.label ?? r.details.plan;
    const addons = (r.details.addons ?? []).map((a) => ADDON_CHOICES.find((x) => x.id === a)?.label ?? a);
    return `To ${plan}${addons.length ? ` with ${addons.join(", ")}` : ", no add-ons"}`;
  }
  return r.note;
}

/** The member's account requests and the staff replies. */
export function RequestList({ requests, title = "Your requests" }: { requests: MemberRequest[] | null; title?: string }) {
  if (requests && !requests.length) return null;
  return (
    <Panel title={title}>
      {requests === null ? (
        <p className="text-sm text-[#5b6b73]">We couldn&apos;t load your requests just now. Please refresh in a minute.</p>
      ) : (
        <ul className="divide-y divide-[#eef2f4]">
          {requests.map((r) => (
            <li key={r.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-nf-navy">{REQUEST_LABEL[r.type]}</span>
                <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>
              </div>
              {summary(r) && <p className="mt-0.5 text-[#33424a]">{summary(r)}</p>}
              <p className="mt-0.5 text-xs text-[#5b6b73]">
                Sent {niceDate(r.created_at)}
                {r.decided_at && ` · decided ${niceDate(r.decided_at)}`}
                {r.effective_date && ` · takes effect ${niceDate(r.effective_date)}`}
              </p>
              {r.reply && <p className="mt-2 rounded-md bg-[#eef7fb] px-3 py-2 text-[#1d3a48]"><span className="font-semibold">Member Services:</span> {r.reply}</p>}
              {r.status === "waiting_member" && <p className="mt-1.5 text-xs text-[#5b6b73]">To answer, call or email Member Services, or stop by the front desk. They&apos;ll update this request.</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Opens Stripe's hosted Customer Portal (card and invoices only). */
export function StripeButton({ children = "Update card", ghost = false }: { children?: React.ReactNode; ghost?: boolean }) {
  return (
    <form action={openBillingPortalAction} className="inline">
      <button className={ghost ? "inline-flex items-center justify-center rounded-md border border-[#c9d3d9] bg-white px-4 py-2 text-sm font-medium text-nf-navy hover:border-nf-sky" : "nf-btn text-sm"}>{children}</button>
    </form>
  );
}
