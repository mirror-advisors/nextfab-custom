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

const DEMO_EMAIL = "jo.demo@example.com";

const OPTIONS: { key: string; label: string }[] = [
  { key: "member", label: "New member" },
  { key: "confirming", label: "Stripe still confirming" },
  { key: "course", label: "Course" },
  { key: "group", label: "Group" },
  { key: "subtenant", label: "Workshop space" },
  { key: "pending", label: "Not paid yet" },
];

export default async function OnboardingDemo({ searchParams }: { searchParams: Promise<{ view?: string; name?: string; r?: string }> }) {
  const sp = await searchParams;
  const key = OPTIONS.some((o) => o.key === sp.view) ? String(sp.view) : "member";
  const name = niceName((sp.name ?? "Jo").slice(0, 40));
  const r = Number(sp.r) || 0;
  const href = (k: string, replay = 0) => `/join/thank-you/demo?view=${k}${sp.name ? `&name=${encodeURIComponent(sp.name)}` : ""}${replay ? `&r=${replay}` : ""}`;
  const view: View = key === "confirming" ? "pending" : (key as View);

  const banner = (
    <div className="relative z-20 mx-auto mb-6 max-w-xl rounded-xl border border-dashed border-nf-sky bg-white/90 p-3 text-sm shadow-sm">
      <p className="mb-2 text-center text-xs font-semibold uppercase tracking-[.2em] text-nf-blue">Demo · sample data, no payment</p>
      <div className="flex flex-wrap justify-center gap-1.5">
        {OPTIONS.map((o) => (
          <Link
            key={o.key}
            href={href(o.key)}
            scroll={false}
            aria-current={o.key === key ? "page" : undefined}
            className={`rounded-full border px-3 py-1 ${o.key === key ? "border-nf-blue bg-nf-blue text-white" : "border-[#cfe6f3] text-nf-navy hover:border-nf-blue"}`}
          >
            {o.label}
          </Link>
        ))}
        <Link href={href(key, r + 1)} scroll={false} className="rounded-full border border-[#cfe6f3] px-3 py-1 text-nf-navy hover:border-nf-blue">↻ Replay</Link>
      </div>
    </div>
  );

  return (
    <ThankYouScreen
      key={`${key}-${r}`}
      view={view}
      name={name}
      email={DEMO_EMAIL}
      portalReady={mailConfigured() || codesOnScreen(DEMO_EMAIL)}
      courseName="Intro to Woodworking"
      pending={key === "confirming" ? <DemoFlip to={href("member", r + 1)}><Confirming /></DemoFlip> : undefined}
      banner={banner}
    />
  );
}
