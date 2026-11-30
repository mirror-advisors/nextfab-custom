"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string; icon: string };

const ICONS: Record<string, string> = {
  home: "M3 11.5 12 4l9 7.5M5 10v10h5v-6h4v6h5V10",
  card: "M3 6h18v12H3zM3 10h18M7 15h4",
  help: "M4 5h16v11H8l-4 4zM8 9h8M8 12h5",
  key: "M14 10a4 4 0 1 0-3.5 3.97L9 15.5V18h2.5v2H14v-2.5l1.03-1.03A4 4 0 0 0 14 10ZM15 9h.01",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c0-3.3 3.1-6 7-6s7 2.7 7 6",
  group: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3 2.7-5.5 6-5.5s6 2.5 6 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c1.9.7 3 2.6 3 5.5",
  shop: "M4 9h16l-1-4H5zM5 9v11h14V9M10 20v-6h4v6",
};

export function Icon({ name, className = "h-5 w-5" }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

export default function PortalNav({ items }: { items: Item[] }) {
  const path = usePathname();
  const active = (href: string) => (href === "/portal" ? path === "/portal" : path.startsWith(href));
  return (
    <>
      {/* desktop: side rail */}
      <nav className="hidden w-56 shrink-0 lg:block">
        <ul className="sticky top-6 space-y-1">
          {items.map((i) => (
            <li key={i.href}>
              <Link
                href={i.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] ${active(i.href) ? "bg-white font-semibold text-nf-blue shadow-sm ring-1 ring-[#dbe5ea]" : "text-[#33424a] hover:bg-white/70"}`}
              >
                <Icon name={i.icon} />
                {i.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* mobile: bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[#dbe5ea] bg-white/95 backdrop-blur lg:hidden">
        <ul className="mx-auto flex max-w-xl justify-around">
          {items.slice(0, 5).map((i) => (
            <li key={i.href}>
              <Link href={i.href} className={`flex flex-col items-center gap-0.5 px-3 py-2 text-[11px] ${active(i.href) ? "font-semibold text-nf-blue" : "text-[#5b6b73]"}`}>
                <Icon name={i.icon} />
                {i.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
