import Link from "next/link";
import type { Metadata } from "next";
import { Logo } from "@/components/SiteHeader";
import PortalNav from "@/components/portal/PortalNav";
import { PERSONAS } from "@/lib/portal-mock";
import { memberRequests, requireMember, type PortalMember } from "@/lib/portal-member";
import { readDemoState } from "@/lib/portal-demo";
import { REQUEST_LABEL } from "@/lib/requests";
import DemoPanel from "@/components/portal/DemoPanel";
import { stripeMode } from "@/lib/integration";
import { demoDomain } from "@/lib/portal-auth";
import { signOutAction } from "../actions";

export const metadata: Metadata = { title: "Member Portal | NextFab" };
export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMember();
  const items = [
    { href: "/portal", label: "Home", icon: "home" },
    me.kind === "individual" && { href: "/portal/billing", label: "Billing", icon: "card" },
    me.isGroupContact && { href: "/portal/group", label: "Group", icon: "group" },
    me.kind === "subtenant" && { href: "/portal/workshop", label: "Workshop", icon: "shop" },
    { href: "/portal/help", label: "Help desk", icon: "help" },
    { href: "/portal/access", label: "Access", icon: "key" },
    { href: "/portal/profile", label: "Profile", icon: "user" },
  ].filter(Boolean) as { href: string; label: string; icon: string }[];

  return (
    <div className="min-h-screen bg-[#f3f7f9] pb-24 lg:pb-10">
      <header className="bg-nf-navy text-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
          <Link href="/portal" className="flex items-center gap-3">
            <Logo className="h-6" />
            <span className="hidden border-l border-white/25 pl-3 text-sm uppercase tracking-[.14em] text-nf-ice sm:inline">Member Portal</span>
          </Link>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {me.memberNumber !== "pending" && <span className="hidden text-white/80 sm:inline">#{me.memberNumber}</span>}
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-nf-blue font-semibold">{me.first[0]}{me.last[0] ?? ""}</span>
            <form action={signOutAction}><button className="text-white/70 hover:text-white">Sign out</button></form>
          </div>
        </div>
      </header>

      <div className="portal-shell mx-auto flex max-w-6xl gap-8 px-4 pt-6">
        <PortalNav items={items} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      {me.demo && <Demo me={me} />}
    </div>
  );
}

const STATUS_WORDS: Record<string, string> = { open: "waiting for staff", waiting_member: "staff asked a question" };

/** Demo-only presenter panel (PORTAL_DEMO=1). */
async function Demo({ me }: { me: PortalMember }) {
  const [state, requests] = await Promise.all([readDemoState(me.id), memberRequests(me)]);
  const live = requests?.find((r) => r.status === "open" || r.status === "waiting_member");
  const screens: { href: string; label: string; hint?: string }[] = [{ href: "/portal", label: "Home", hint: "banners, next charge, requests" }];
  if (me.kind === "individual") {
    screens.push(
      { href: "/portal/billing", label: "Plan & billing", hint: "card, invoices, Stripe link" },
      { href: "/portal/membership/change", label: "Change plan", hint: "request, staff approve" },
      { href: "/portal/membership/cancel", label: "Cancel membership", hint: state.holdTags ? "blocked by hold tag" : "4-step flow" },
    );
  }
  if (me.isGroupContact) screens.push({ href: "/portal/group", label: "Group roster", hint: "remove a member" });
  if (me.kind === "group") screens.push({ href: "/portal/membership/cancel", label: "Leave group" });
  if (me.kind === "subtenant") screens.push({ href: "/portal/workshop", label: "Workshop", hint: "notices, lease requests" });
  screens.push({ href: "/portal/help", label: "Help desk" }, { href: "/portal/access", label: "24-hour access" });

  const toggles = [
    ...(me.kind === "individual"
      ? [
          { key: "failed", label: "Payment failed", on: state.failed },
          { key: "noCard", label: "No card on file", on: state.noCard },
          { key: "ends", label: "Cancellation approved", on: state.ends },
        ]
      : []),
    { key: "holdTags", label: "Hold tags out", on: state.holdTags },
  ];

  return (
    <DemoPanel
      current={me.id}
      personas={Object.values(PERSONAS).map((p) => ({ id: p.id, first: p.first, label: p.label }))}
      screens={screens}
      toggles={toggles}
      pending={live ? { label: REQUEST_LABEL[live.type], status: STATUS_WORDS[live.status] ?? live.status } : null}
      stripeMode={stripeMode}
      demoDomain={demoDomain()}
    />
  );
}
