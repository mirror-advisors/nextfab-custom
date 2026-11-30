import Link from "next/link";
import type { Metadata } from "next";
import { Logo } from "@/components/SiteHeader";
import PortalNav from "@/components/portal/PortalNav";
import { PERSONAS } from "@/lib/portal-mock";
import { requireMember } from "@/lib/portal-member";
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
      {/* Demo-only bar (PORTAL_DEMO=1): view the portal as each mock member */}
      {me.demo && <div className="bg-[#fff8e6] text-[12.5px] text-[#6b5310]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5">
          <span className="font-semibold">Demo · mock data</span>
          <span className="hidden sm:inline">View as:</span>
          {Object.values(PERSONAS).map((p) => (
            <Link key={p.id} href={`/portal/demo?as=${p.id}`} className={`rounded px-1.5 py-0.5 ${p.id === me.id ? "bg-[#f3df9f] font-semibold" : "underline-offset-2 hover:underline"}`}>
              {p.first} <span className="hidden md:inline">· {p.label}</span>
            </Link>
          ))}
        </div>
      </div>}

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

      <div className="mx-auto flex max-w-6xl gap-8 px-4 pt-6">
        <PortalNav items={items} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
