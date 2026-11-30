"use client";
// Presenter helpers for demo mode (PORTAL_DEMO=1): switch member, jump to the screens
// worth showing, flip scenarios, and play the staff side of a request. Collapsible; the
// open/closed choice is remembered in this browser only.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { demoResetAction, demoStaffAction, demoSwitchAction, demoToggleAction } from "@/app/portal/demo-actions";

type Props = {
  current: string;
  personas: { id: string; first: string; label: string }[];
  screens: { href: string; label: string; hint?: string }[];
  toggles: { key: string; label: string; on: boolean }[];
  pending: { label: string; status: string } | null;
  stripeMode: "test" | "live" | "mock";
  demoDomain: string;
};

// Nhat's public sign-up flow. Unlike the portal demo, it is real: it saves a sign-up and
// member and (with Stripe keys) creates a Stripe customer and Checkout session.
const SIGNUP_LINKS = [
  { href: "/join", label: "Plans page", hint: "where new members start" },
  { href: "/join/membership-sign-up?type=membership&plan=month_to_month", label: "Member sign-up", hint: "Month-to-Month, add-ons, coupon" },
  { href: "/join/membership-sign-up?type=group", label: "Group member sign-up", hint: "joins a group, pending approval" },
  { href: "/join/membership-sign-up?type=maker-series", label: "Maker Series", hint: "one-time course payment" },
  { href: "/join/junior", label: "Junior membership" },
  { href: "/join/24-hour-access", label: "24-hour access request" },
];

const KEY = "nf-demo-panel-open";

export default function DemoPanel({ current, personas, screens, toggles, pending, stripeMode, demoDomain }: Props) {
  const path = usePathname();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try {
      const v = localStorage.getItem(KEY);
      if (v !== null) setOpen(v === "1");
      else if (window.matchMedia("(max-width: 1023px)").matches) setOpen(false);
    } catch { /* storage blocked: stay open */ }
  }, []);
  useEffect(() => {
    document.documentElement.dataset.demoPanel = open ? "open" : "closed";
    return () => { delete document.documentElement.dataset.demoPanel; };
  }, [open]);
  const toggle = (v: boolean) => {
    setOpen(v);
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* ignore */ }
  };

  const Back = () => <input type="hidden" name="back" value={path} />;
  const small = "rounded-md border border-[#e5d39b] bg-white px-2.5 py-1.5 text-left text-[12.5px] hover:border-[#c9a83c]";

  if (!open) {
    return (
      <button
        onClick={() => toggle(true)}
        aria-label="Open demo panel"
        className="fixed bottom-24 right-4 z-40 flex items-center gap-2 rounded-full bg-[#f3c94b] px-4 py-2.5 text-sm font-semibold text-[#3d2f05] shadow-lg ring-1 ring-[#c9a83c] lg:bottom-auto lg:right-0 lg:top-1/3 lg:rounded-l-lg lg:rounded-r-none lg:px-2 lg:py-4 lg:[writing-mode:vertical-rl]"
      >
        Demo
      </button>
    );
  }

  return (
    <aside
      aria-label="Demo controls"
      className="fixed inset-x-3 bottom-20 z-40 max-h-[70vh] overflow-y-auto rounded-xl border border-[#e5d39b] bg-[#fffaf0] p-4 text-[#3d2f05] shadow-2xl lg:inset-x-auto lg:bottom-auto lg:right-4 lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:w-72"
    >
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-[.14em]">Demo · mock data</p>
        <button onClick={() => toggle(false)} aria-label="Collapse demo panel" className="rounded px-1.5 text-lg leading-none hover:bg-[#f6e7b8]">×</button>
      </div>

      <section className="mb-4">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a7320]">View as</p>
        <div className="grid grid-cols-3 gap-1">
          {personas.map((p) => (
            <form key={p.id} action={demoSwitchAction}>
              <input type="hidden" name="persona" value={p.id} />
              <button title={p.label} aria-pressed={p.id === current} className={`w-full rounded-md border px-2 py-1.5 text-[12.5px] ${p.id === current ? "border-[#c9a83c] bg-[#f3c94b] font-semibold" : "border-[#e5d39b] bg-white hover:border-[#c9a83c]"}`}>
                {p.first}
              </button>
            </form>
          ))}
        </div>
        <p className="mt-1.5 text-[12px] text-[#6b5a1e]">{personas.find((p) => p.id === current)?.label}</p>
      </section>

      <section className="mb-4">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a7320]">Show</p>
        <div className="grid gap-1">
          {screens.map((s) => (
            <Link key={s.href + s.label} href={s.href} className={`rounded px-2 py-1 text-[13px] hover:bg-[#f6e7b8] ${path === s.href.split("?")[0] ? "bg-[#f6e7b8] font-semibold" : ""}`}>
              {s.label}{s.hint && <span className="block text-[11px] text-[#8a7320]">{s.hint}</span>}
            </Link>
          ))}
        </div>
      </section>

      {toggles.length > 0 && (
        <section className="mb-4">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a7320]">Scenario</p>
          <div className="grid gap-1.5">
            {toggles.map((t) => (
              <form key={t.key} action={demoToggleAction}>
                <Back /><input type="hidden" name="key" value={t.key} />
                <button className={`${small} flex w-full items-center justify-between`} aria-pressed={t.on}>
                  {t.label}
                  <span className={`ml-2 h-4 w-7 rounded-full p-0.5 transition ${t.on ? "bg-[#2f8f5b]" : "bg-[#d8ccb0]"}`}>
                    <span className={`block h-3 w-3 rounded-full bg-white transition ${t.on ? "translate-x-3" : ""}`} />
                  </span>
                </button>
              </form>
            ))}
          </div>
        </section>
      )}

      <section className="mb-4">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a7320]">Staff reply</p>
        {pending ? (
          <>
            <p className="mb-1.5 text-[12.5px]">{pending.label} · <i>{pending.status}</i></p>
            <div className="flex flex-wrap gap-1.5">
              {(["approve", "ask", "reject"] as const).map((op) => (
                <form key={op} action={demoStaffAction}>
                  <Back /><input type="hidden" name="op" value={op} />
                  <button className={small}>{op === "approve" ? "Approve" : op === "ask" ? "Ask member" : "Reject"}</button>
                </form>
              ))}
            </div>
          </>
        ) : (
          <p className="text-[12.5px] text-[#6b5a1e]">Send a request (cancel, plan change, leave group) and reply to it here as staff.</p>
        )}
      </section>

      <section className="mb-4">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a7320]">Sign-up flow</p>
        <p className={`mb-2 rounded-md px-2.5 py-2 text-[12px] ${stripeMode === "live" ? "bg-red-100 text-red-900" : "bg-[#f6e7b8] text-[#5a4710]"}`}>
          {stripeMode === "live"
            ? <><b>Live payments.</b> This is the real sign-up: cards are charged.</>
            : <><b>Sign up with an @{demoDomain} email</b> (e.g. jo.demo@{demoDomain}): only those can sign in here, and they&apos;re easy to filter out later. <b>Real flow, not demo data.</b> It saves a sign-up and member{stripeMode === "test" ? <> and a Stripe test customer. Card <span className="whitespace-nowrap font-mono">4242 4242 4242 4242</span>, any future date and CVC</> : " (local checkout, no Stripe)"}. Staff will see these in the console.</>}
        </p>
        <div className="grid gap-1">
          {SIGNUP_LINKS.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="rounded px-2 py-1 text-[13px] hover:bg-[#f6e7b8]">
              {l.label} <span aria-hidden>↗</span>{l.hint && <span className="block text-[11px] text-[#8a7320]">{l.hint}</span>}
            </a>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-[#6b5a1e]">Then sign out and sign in with that @{demoDomain} email: the code shows on the sign-in page.</p>
      </section>

      <form action={demoResetAction}>
        <Back />
        <button className="text-[12.5px] text-[#8a7320] underline underline-offset-2">Reset this member&apos;s demo</button>
      </form>
    </aside>
  );
}
