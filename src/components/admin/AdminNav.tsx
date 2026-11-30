"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { label: string; href: string; badge?: number };

export default function AdminNav({ items, mobile }: { items: NavItem[]; mobile?: boolean }) {
  const path = usePathname();
  const active = (h: string) => (h === "/admin" ? path === h : path.startsWith(h));
  if (mobile)
    return (
      <nav className="flex gap-3 overflow-x-auto text-xs">
        {items.map((i) => <Link key={i.href} href={i.href} className={`whitespace-nowrap ${active(i.href) ? "text-nf-ice" : "text-white/80"}`}>{i.label}{i.badge ? ` (${i.badge})` : ""}</Link>)}
      </nav>
    );
  return (
    <nav className="mt-2 space-y-0.5 px-2">
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={`flex items-center justify-between rounded px-3 py-2 ${active(i.href) ? "bg-white/10 text-nf-ice" : "text-white/75 hover:bg-white/5 hover:text-white"}`}>
          {i.label}
          {i.badge ? <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">{i.badge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
