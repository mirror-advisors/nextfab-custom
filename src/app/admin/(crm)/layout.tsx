import Link from "next/link";
import { redirect } from "next/navigation";
import { can, logout, requireStaff, ROLES, type Perm } from "@/lib/auth";
import { usingSupabase } from "@/lib/store";
import { zohoLabel } from "@/lib/zoho-sync";
import { stripeMode } from "@/lib/integration";
import { openCount } from "@/lib/inbox";
import { Logo } from "@/components/SiteHeader";
import AdminNav, { type NavItem } from "@/components/admin/AdminNav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff console | NextFab", robots: { index: false, follow: false } };

const NAV: [string, string, Perm | null][] = [
  ["Needs attention", "/admin/inbox", "inbox"],
  ["Dashboard", "/admin", null],
  ["Members", "/admin/members", "view_members"],
  ["Sign-ups", "/admin/signups", "view_members"],
  ["Payments", "/admin/payments", "view_payments"],
  ["Requests", "/admin/requests", "approve_requests"],
  ["Coupons", "/admin/coupons", "coupons"],
  ["Gift cards", "/admin/gift-cards", "view_payments"],
  ["Leads", "/admin/leads", "view_members"],
  ["Groups", "/admin/groups", "view_members"],
  ["24-Hour Access", "/admin/access24", "view_members"],
  ["Maker Series", "/admin/courses", "view_members"],
  ["Website announcements", "/admin/website", "edit_website"],
  ["Reports", "/admin/reports", "reports"],
  ["Staff & audit log", "/admin/staff", "manage_staff"],
];

export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const me = await requireStaff();
  const inbox = can(me, "inbox") ? await openCount() : 0;
  const items: NavItem[] = NAV.filter(([, , p]) => !p || can(me, p)).map(([label, href]) => ({ label, href, badge: href === "/admin/inbox" ? inbox : undefined }));

  async function signOut() {
    "use server";
    await logout();
    redirect("/admin/login");
  }
  const live = stripeMode === "live";
  return (
    <div data-ui="admin" className="flex min-h-screen bg-[#f4f6f8] text-[14px]">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col bg-nf-navy text-white md:flex print:!hidden">
        <Link href="/admin" className="block px-5 py-5"><Logo className="h-5" /><span className="mt-1 block text-[10px] uppercase tracking-[0.3em] text-nf-ice">Staff console</span></Link>
        <AdminNav items={items} />
        <div className="mt-auto space-y-1 border-t border-white/10 p-4 text-[11px] text-white/50">
          <p className="text-[13px] text-white">{me.name}</p>
          <p>{ROLES[me.role]}</p>
          <p className="pt-1">DB: {usingSupabase ? "Supabase" : "Local file (demo)"}</p>
          <p>Zoho: {zohoLabel()}</p>
          <form action={signOut}><button className="mt-2 text-white/70 hover:text-white">Sign out</button></form>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="bg-nf-navy px-4 py-3 text-white md:hidden">
          <div className="mb-2 flex items-center gap-3">
            <Logo className="h-5" />
            <span className="ml-auto truncate text-xs text-white/70">{me.name} · {ROLES[me.role]}</span>
            <form action={signOut}><button className="rounded border border-white/30 px-2 py-1 text-xs">Sign out</button></form>
          </div>
          <AdminNav items={items} mobile />
        </div>
        <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-gray-200 bg-white/95 px-4 py-2.5 backdrop-blur sm:px-8 print:hidden">
          {can(me, "view_members") && (
            <form action="/admin/members" className="flex-1">
              <input name="q" type="search" aria-label="Search members" placeholder="Search members: name, email, phone, member #" className="nf-input !py-1.5 max-w-xl" />
            </form>
          )}
          <span
            title={live ? "Real cards are charged" : "Stripe test mode: no real money moves"}
            className={`ml-auto rounded px-2.5 py-1 text-xs font-semibold uppercase tracking-wider ${live ? "bg-red-600 text-white" : stripeMode === "test" ? "bg-amber-100 text-amber-900 ring-1 ring-amber-300" : "bg-gray-100 text-gray-600"}`}
          >
            {live ? "Live mode" : stripeMode === "test" ? "Test mode" : "Stripe not connected"}
          </span>
        </div>
        <main className="mx-auto max-w-7xl p-4 sm:p-8">{children}</main>
      </div>
    </div>
  );
}
