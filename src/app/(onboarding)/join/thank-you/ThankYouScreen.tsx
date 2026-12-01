// The thank-you screen itself, shared by the real page (/join/thank-you) and the demo page
// (/join/thank-you/demo), so the demo always shows exactly what new members see.
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";

export const MEMBER_SERVICES = "member-services@nextfab.com";

export type View = "member" | "group" | "subtenant" | "course" | "pending" | "unknown";

/** "nate" / "NATE" → "Nate"; leaves mixed case ("McKenzie") alone. */
export function niceName(v: unknown) {
  const s = String(v ?? "").trim();
  if (!s || (s !== s.toLowerCase() && s !== s.toUpperCase())) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

// Brand-coloured confetti. Positions are fixed so the page renders the same on the server.
const CONFETTI = Array.from({ length: 30 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: ((i * 7) % 12) / 6,
  duration: 4 + ((i * 13) % 10) / 6,
  rotate: (i * 47) % 360,
  color: ["#30b7ed", "#96e4ff", "#097ab3", "#f3c94b", "#ff8fa3"][i % 5],
  round: i % 3 === 0,
}));

const Icon = {
  calendar: <path d="M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
  badge: <path d="M9 4h6v4H9zM6 8h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm6 4.5a2 2 0 1 0 0 .01M8.5 18c.6-1.6 1.9-2.5 3.5-2.5s2.9.9 3.5 2.5" />,
  portal: <path d="M4 5h16v11H4zM2 19h20M9 9l2 2 4-4" />,
  users: <path d="M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6 8v-1a3 3 0 0 0-2-2.8M17 5.2a3 3 0 0 1 0 5.6" />,
  book: <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Zm0 14a2 2 0 0 1 2-2h13" />,
};

function Step({ n, icon, title, children, delay }: { n: number; icon: keyof typeof Icon; title: string; children: React.ReactNode; delay: number }) {
  return (
    // Phones: icon on the left, title and text beside it. Wider screens: the steps sit side by
    // side as cards, icon and title on one line with the text underneath.
    <li className="ty-rise grid grid-cols-[auto_1fr] content-start items-center gap-x-3.5 gap-y-1 rounded-xl border border-[#dcecf5] bg-white px-3.5 py-2.5 text-left shadow-sm md:gap-y-2.5 md:p-4" style={{ animationDelay: `${delay}s` }}>
      <span className="relative row-span-2 grid h-10 w-10 shrink-0 place-items-center self-start rounded-full bg-nf-mist text-nf-blue md:row-span-1 md:self-center">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{Icon[icon]}</svg>
        <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-nf-sky text-[11px] font-semibold text-white">{n}</span>
      </span>
      <p className="font-semibold leading-tight text-nf-navy">{title}</p>
      <div className="text-[13px] leading-5 text-gray-600 md:col-span-2 md:text-sm">{children}</div>
    </li>
  );
}

/** Shown while Stripe is still finishing the payment. */
export function Confirming() {
  return (
    <div role="status">
      <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full bg-nf-mist text-nf-blue">
        <svg className="ty-spin" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M12 3a9 9 0 1 0 9 9" /></svg>
      </div>
      <h1 className="text-2xl font-medium sm:text-3xl">Confirming your payment…</h1>
      <p className="mt-3 leading-7 text-gray-600">Stripe is finishing up. This usually takes a few seconds, and this page updates by itself.</p>
    </div>
  );
}

export function NotYet({ name, t }: { name: string; t?: string }) {
  return (
    <>
      <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full bg-amber-50 text-amber-600">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      </div>
      <h1 className="text-2xl font-medium sm:text-3xl">Almost there{name && `, ${name}`}!</h1>
      <p className="mt-3 leading-7 text-gray-600">We haven&apos;t seen your payment come through yet. If you just paid, give it a minute and refresh. Your agreement is saved, so nothing is lost.</p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        {t && <Link href={`/join/membership-sign-up?resume=${encodeURIComponent(t)}`} className="nf-btn">Finish payment</Link>}
        <a href={`mailto:${MEMBER_SERVICES}`} className="border border-nf-blue px-6 py-2.5 font-medium text-nf-blue">Contact Member Services</a>
      </div>
    </>
  );
}

export default function ThankYouScreen({ view, name, email, portalReady, courseName, t, pending, banner }: {
  view: View;
  name: string;
  email: string;
  /** Whether portal sign-in works for this email today (email connected, or demo codes). */
  portalReady: boolean;
  courseName?: string;
  t?: string;
  /** Replaces the "not paid yet" card, e.g. with a "Confirming…" screen that refreshes itself. */
  pending?: React.ReactNode;
  /** Extra content above the card (the demo page's switcher). */
  banner?: React.ReactNode;
}) {
  const wave = <span className="ty-wave ml-2 inline-block" aria-hidden>👋</span>;
  const celebrate = view === "member" || view === "course" || view === "group" || view === "subtenant";

  const portalStep = (n: number, delay: number) => (
    <Step n={n} icon="portal" title="Your member portal" delay={delay}>
      {portalReady ? (
        <>Your plan, card and requests in one place. Sign in with <b className="break-words text-nf-navy">{email}</b>.</>
      ) : (
        <>Your plan, card and requests in one place. Sign-in by email is <b className="text-nf-navy">coming very soon</b>.</>
      )}
    </Step>
  );

  // One screen, no footer: the header, then the card centred in whatever height is left.
  // If a very small screen (or large text) can't fit it, the page scrolls rather than cutting it off.
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader solid />
      <main className="nf-dots relative flex flex-1 flex-col items-center justify-center overflow-hidden px-3 py-3 sm:px-4 sm:py-8">
        {banner}
        {celebrate && (
          <div aria-hidden className="ty-confetti pointer-events-none absolute inset-x-0 top-0 z-10 h-full">
            {CONFETTI.map((c, i) => (
              <span
                key={i}
                style={{ left: `${c.left}%`, animationDelay: `${c.delay}s`, animationDuration: `${c.duration}s`, background: c.color, rotate: `${c.rotate}deg`, borderRadius: c.round ? "999px" : "2px" }}
              />
            ))}
          </div>
        )}

        <div className={`ty-pop relative w-full ${celebrate ? "max-w-4xl" : "max-w-xl"} rounded-2xl bg-white/95 px-4 py-5 text-center shadow-xl backdrop-blur sm:px-10 sm:py-8`}>
          {view === "pending" && pending ? (
            pending
          ) : view === "pending" ? (
            <NotYet name={name} t={t} />
          ) : view === "unknown" ? (
            <>
              <h1 className="text-2xl font-medium sm:text-3xl">Thanks for joining NextFab!</h1>
              <p className="mt-3 leading-7 text-gray-600">We couldn&apos;t find that sign-up link. If you just signed up, check with Member Services at <a className="text-nf-blue underline" href={`mailto:${MEMBER_SERVICES}`}>{MEMBER_SERVICES}</a>.</p>
              <div className="mt-7"><Link href="/" className="nf-btn">Back to Home</Link></div>
            </>
          ) : (
            <>
              <div className="ty-badge mx-auto mb-3 grid h-14 w-14 sm:mb-4 sm:h-16 sm:w-16 place-items-center rounded-full bg-gradient-to-br from-nf-sky to-nf-blue text-white shadow-lg shadow-sky-200">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path className="ty-check" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <p className="ty-rise text-xs font-semibold uppercase tracking-[.25em] text-nf-blue" style={{ animationDelay: ".5s" }}>
                {view === "course" ? "You're enrolled" : view === "member" ? "You're a member" : "You're in"}
              </p>
              <h1 className="ty-rise mt-1 text-2xl font-medium leading-tight sm:text-4xl" style={{ animationDelay: ".7s" }}>
                {/* The wave stays on the same line as the name instead of wrapping on its own. */}
                {name ? <>Welcome to NextFab, <span className="whitespace-nowrap">{name}!{wave}</span></> : <>Welcome to <span className="whitespace-nowrap">NextFab!{wave}</span></>}
              </h1>
              <p className="ty-rise mt-2 text-[15px] leading-6 text-gray-600 sm:text-base sm:leading-7" style={{ animationDelay: ".9s" }}>
                {view === "course" && <>You&apos;re signed up for <b className="text-nf-navy">{courseName || "your course"}</b>.<span className="hidden sm:inline"> Here&apos;s what happens next:</span></>}
                {view === "member" && <>Your agreement is signed and your membership is active.<span className="hidden sm:inline"> Here&apos;s what happens next:</span></>}
                {view === "group" && <>Your agreement is signed.<span className="hidden sm:inline"> Here&apos;s what happens next:</span></>}
                {view === "subtenant" && <>Your agreement is signed.<span className="hidden sm:inline"> Here&apos;s what happens next:</span></>}
              </p>

              <ol className={`mt-3 grid gap-2 sm:mt-5 sm:gap-2.5 ${view === "group" || view === "subtenant" ? "md:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3"}`}>
                {view === "course" ? (
                  <>
                    <Step n={1} icon="book" title="Your class schedule" delay={1.2}>Member Services will be in touch with your schedule and what to bring on day one.</Step>
                    <Step n={2} icon="badge" title="Your badge" delay={1.45}>Pick it up at the front desk before your first class.</Step>
                    {portalStep(3, 1.7)}
                  </>
                ) : (
                  <>
                    {(view === "group" || view === "subtenant") && (
                      <Step n={1} icon="users" title={view === "group" ? "Quick group check" : "Quick check from our team"} delay={1.2}>
                        {view === "group" ? "Member Services confirms you're part of your group. It usually takes a day." : "Member Services confirms your workshop details. It usually takes a day."}
                      </Step>
                    )}
                    <Step n={view === "member" ? 1 : 2} icon="calendar" title="Your orientation" delay={view === "member" ? 1.2 : 1.45}>
                      We&apos;ll reach out within 1 business day to book your tour and safety basics, needed before you use the shop.
                    </Step>
                    <Step n={view === "member" ? 2 : 3} icon="badge" title="Your door badge" delay={view === "member" ? 1.45 : 1.7}>
                      You&apos;ll pick it up at your orientation.
                    </Step>
                    {portalStep(view === "member" ? 3 : 4, view === "member" ? 1.7 : 1.95)}
                  </>
                )}
              </ol>

              <div className="ty-rise mt-5 flex flex-wrap justify-center gap-3 sm:mt-6" style={{ animationDelay: "2.1s" }}>
                {portalReady ? (
                  <Link href="/portal/login" className="nf-btn">Open my member portal →</Link>
                ) : (
                  <Link href="/" className="nf-btn">Back to Home</Link>
                )}
                {/* One clear button on phones; the junior add-on moves to a text link below. */}
                {view === "member" && <Link href="/join/junior" className="hidden border border-nf-blue px-6 py-2.5 font-medium text-nf-blue sm:inline-block">Add a Junior Member</Link>}
              </div>
              <p className="ty-rise mt-4 text-xs text-gray-500" style={{ animationDelay: "2.3s" }}>
                {view === "member" && <><Link href="/join/junior" className="text-nf-blue underline sm:hidden">Add a Junior Member</Link><span className="sm:hidden"> · </span></>}
                Questions? <a className="text-nf-blue underline" href={`mailto:${MEMBER_SERVICES}`}><span className="sm:hidden">Email us</span><span className="hidden sm:inline">{MEMBER_SERVICES}</span></a>
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
