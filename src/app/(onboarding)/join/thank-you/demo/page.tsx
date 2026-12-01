// Demo of the onboarding (thank-you) screen with sample data: no sign-up, no payment,
// nothing saved. Shows exactly the screen new members see, for any outcome.
import type { Metadata } from "next";
import Link from "next/link";
import { codesOnScreen } from "@/lib/portal-auth";
import { mailConfigured } from "@/lib/mailer";
import DemoFlip from "@/components/DemoFlip";
import ThankYouScreen, { Confirming, niceName, type View } from "../ThankYouScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Onboarding demo | NextFab", robots: { index: false, follow: false } };

const DEMO_EMAIL = "jo.rivera@example.com"; // the portal demo member, so "Open my member portal" works end to end

const OPTIONS: { key: string; label: string }[] = [
  { key: "member", label: "Member" },
  { key: "confirming", label: "Confirming → welcome" },
  { key: "course", label: "Course" },
  { key: "group", label: "Group" },
  { key: "subtenant", label: "Workshop" },
  { key: "pending", label: "Not paid" },
];

const PLAN: Record<string, string> = { member: "Month-to-Month", confirming: "Month-to-Month", course: "Intro to Woodworking", group: "Drexel University Makers", subtenant: "Studio 4 Subtenants" };

export default async function OnboardingDemo({ searchParams }: { searchParams: Promise<{ view?: string; name?: string; r?: string }> }) {
  const sp = await searchParams;
  const key = OPTIONS.some((o) => o.key === sp.view) ? String(sp.view) : "member";
  const name = niceName((sp.name ?? "Jo").slice(0, 40));
  const r = Number(sp.r) || 0;
  const href = (k: string, replay = 0) => `/join/thank-you/demo?view=${k}${sp.name ? `&name=${encodeURIComponent(sp.name)}` : ""}${replay ? `&r=${replay}` : ""}`;
  const view: View = key === "confirming" ? "pending" : (key as View);

  const banner = (
    <div className="relative z-20 mb-4 w-fit max-w-full overflow-x-auto rounded-full border border-dashed border-nf-sky bg-white/90 p-1 text-xs shadow-sm">
      <div className="flex w-max items-center gap-1">
        <span className="px-2.5 font-semibold uppercase tracking-[.15em] text-nf-blue" title="Sample data, no payment, nothing saved">Demo</span>
        {OPTIONS.map((o) => (
          <Link
            key={o.key}
            href={href(o.key)}
            scroll={false}
            aria-current={o.key === key ? "page" : undefined}
            className={`whitespace-nowrap rounded-full border px-3 py-1 ${o.key === key ? "border-nf-blue bg-nf-blue text-white" : "border-[#cfe6f3] text-nf-navy hover:border-nf-blue"}`}
          >
            {o.label}
          </Link>
        ))}
        <Link href={href(key, r + 1)} scroll={false} className="whitespace-nowrap rounded-full border border-[#cfe6f3] px-3 py-1 text-nf-navy hover:border-nf-blue">↻ Replay</Link>
      </div>
    </div>
  );

  return (
    <ThankYouScreen
      key={`${key}-${r}`}
      view={view}
      name={name}
      fullName={`${name} Rivera`}
      planLabel={PLAN[key] ?? "Month-to-Month"}
      email={DEMO_EMAIL}
      portalReady={mailConfigured() || codesOnScreen(DEMO_EMAIL)}
      pending={key === "confirming" ? <DemoFlip to={href("member", r + 1)}><Confirming /></DemoFlip> : undefined}
      banner={banner}
    />
  );
}
