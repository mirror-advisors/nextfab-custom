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
        <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined} className={`relative flex items-center justify-between rounded px-3 py-2 transition-colors duration-150 before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-nf-sky before:transition-all before:duration-200 ${active(i.href) ? "bg-white/10 text-nf-ice before:opacity-100" : "text-white/75 before:scale-y-0 before:opacity-0 hover:bg-white/5 hover:pl-4 hover:text-white"}`}>
          {i.label}
          {i.badge ? <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white shadow-[0_0_0_3px_rgba(239,68,68,.18)]">{i.badge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
