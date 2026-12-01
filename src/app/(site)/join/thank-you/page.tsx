import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import { db, type Row } from "@/lib/store";
import { confirmCheckout } from "@/lib/integration";
import { codesOnScreen } from "@/lib/portal-auth";
import { mailConfigured } from "@/lib/mailer";
import AutoRefresh from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

const MEMBER_SERVICES = "member-services@nextfab.com";

/** "nate" / "NATE" → "Nate"; leaves mixed case ("McKenzie") alone. */
function niceName(v: unknown) {
  const s = String(v ?? "").trim();
  if (!s || (s !== s.toLowerCase() && s !== s.toUpperCase())) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

// Brand-coloured confetti. Positions are fixed so the page renders the same on the server.
const CONFETTI = Array.from({ length: 30 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: ((i * 7) % 12) / 10,
  duration: 2.6 + ((i * 13) % 10) / 10,
  rotate: (i * 47) % 360,
  color: ["#30b7ed", "#96e4ff", "#097ab3", "#f3c94b", "#ff8fa3"][i % 5],
  round: i % 3 === 0,
}));

type View = "member" | "group" | "subtenant" | "course" | "pending" | "unknown";

function viewFor(s: Row | null, member: Row | null): View {
  if (!s) return "unknown";
  if (s.status !== "paid" && s.status !== "complete") return "pending";
  if (s.type === "maker-series") return "course";
  if (s.type === "group") return member?.membership_status === "Active" ? "member" : "group";
  if (s.status === "complete") return "subtenant";
  return "member";
}

const Icon = {
  calendar: <path d="M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
  badge: <path d="M9 4h6v4H9zM6 8h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm6 4.5a2 2 0 1 0 0 .01M8.5 18c.6-1.6 1.9-2.5 3.5-2.5s2.9.9 3.5 2.5" />,
  portal: <path d="M4 5h16v11H4zM2 19h20M9 9l2 2 4-4" />,
  users: <path d="M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6 8v-1a3 3 0 0 0-2-2.8M17 5.2a3 3 0 0 1 0 5.6" />,
  book: <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Zm0 14a2 2 0 0 1 2-2h13" />,
};

function Step({ n, icon, title, children, delay }: { n: number; icon: keyof typeof Icon; title: string; children: React.ReactNode; delay: number }) {
  return (
    <li className="ty-rise flex gap-4 rounded-xl border border-[#dcecf5] bg-white p-4 text-left shadow-sm" style={{ animationDelay: `${delay}s` }}>
      <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-nf-mist text-nf-blue">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{Icon[icon]}</svg>
        <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-nf-sky text-[11px] font-semibold text-white">{n}</span>
      </span>
      <div>
        <p className="font-semibold text-nf-navy">{title}</p>
        <div className="mt-0.5 text-sm leading-6 text-gray-600">{children}</div>
      </div>
    </li>
  );
}

function NotYet({ name, t }: { name: string; t?: string }) {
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

export default async function ThankYou({ searchParams }: { searchParams: Promise<{ t?: string; session_id?: string }> }) {
  const { t, session_id } = await searchParams;
  const found = t ? await db.findOne("signups", { resume_token: t }) : null;
  // Stripe sends people back at almost the same moment it finishes the payment, so the
  // first check can be a moment early. Re-check briefly before deciding it isn't paid.
  let s = found ? (await confirmCheckout(found.id, session_id).catch(() => found)) ?? found : null;
  const backFromStripe = Boolean(s && session_id && session_id === s.stripe_session_id);
  for (let i = 0; i < 3 && s && backFromStripe && s.status === "pending_payment"; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    s = (await confirmCheckout(String(s.id), session_id).catch(() => s)) ?? s;
  }
  const member = s?.member_id ? await db.get("members", String(s.member_id)).catch(() => null) : null;
  const view = viewFor(s, member);
  const name = s ? niceName(s.preferred_name || s.first_name) : "";
  const email = String(s?.email ?? "");
  const celebrate = view === "member" || view === "course" || view === "group" || view === "subtenant";
  // The portal link only promises sign-in where it actually works today.
  const portalReady = Boolean(email) && (mailConfigured() || codesOnScreen(email));

  const portalStep = (n: number, delay: number) => (
    <Step n={n} icon="portal" title="Your member portal" delay={delay}>
      {portalReady ? (
        <>See your plan, update your card and send requests to Member Services. Sign in with <b className="text-nf-navy">{email}</b>.</>
      ) : (
        <>Your plan, card and requests in one place. Member sign-in by email is <b className="text-nf-navy">coming very soon</b>; we&apos;ll let you know.</>
      )}
    </Step>
  );

  return (
    <>
      <SiteHeader solid />
      <main className="nf-dots relative min-h-[75vh] overflow-hidden px-4 py-14 sm:py-20">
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

        <div className="ty-pop relative mx-auto max-w-xl rounded-2xl bg-white/95 p-7 text-center shadow-xl backdrop-blur sm:p-10">
          {view === "pending" && backFromStripe ? (
            <AutoRefresh
              waiting={
                <div role="status">
                  <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full bg-nf-mist text-nf-blue">
                    <svg className="ty-spin" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M12 3a9 9 0 1 0 9 9" /></svg>
                  </div>
                  <h1 className="text-2xl font-medium sm:text-3xl">Confirming your payment…</h1>
                  <p className="mt-3 leading-7 text-gray-600">Stripe is finishing up. This usually takes a few seconds, and this page updates by itself.</p>
                </div>
              }
              fallback={<NotYet name={name} t={t} />}
            />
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
              <div className="ty-badge mx-auto mb-5 grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-nf-sky to-nf-blue text-white shadow-lg shadow-sky-200">
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path className="ty-check" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <p className="ty-rise text-xs font-semibold uppercase tracking-[.25em] text-nf-blue" style={{ animationDelay: ".15s" }}>
                {view === "course" ? "You're enrolled" : view === "member" ? "You're a member" : "You're in"}
              </p>
              <h1 className="ty-rise mt-1 text-3xl font-medium sm:text-4xl" style={{ animationDelay: ".25s" }}>
                Welcome to NextFab{name && `, ${name}`}! <span className="ty-wave inline-block" aria-hidden>👋</span>
              </h1>
              <p className="ty-rise mt-3 leading-7 text-gray-600" style={{ animationDelay: ".35s" }}>
                {view === "course" && <>You&apos;re signed up for <b className="text-nf-navy">{String(s?.course_name ?? "your course")}</b>. Here&apos;s what happens next:</>}
                {view === "member" && <>Your agreement is signed and your membership is active. Here&apos;s what happens next:</>}
                {view === "group" && <>Your agreement is signed. Here&apos;s what happens next:</>}
                {view === "subtenant" && <>Your agreement is signed. Here&apos;s what happens next:</>}
              </p>

              <ol className="mt-6 space-y-3">
                {view === "course" ? (
                  <>
                    <Step n={1} icon="book" title="Your class schedule" delay={0.5}>Member Services will be in touch with your schedule and what to bring on day one.</Step>
                    <Step n={2} icon="badge" title="Your badge" delay={0.65}>Pick it up at the front desk before your first class.</Step>
                    {portalStep(3, 0.8)}
                  </>
                ) : (
                  <>
                    {(view === "group" || view === "subtenant") && (
                      <Step n={1} icon="users" title={view === "group" ? "Quick group check" : "Quick check from our team"} delay={0.5}>
                        {view === "group" ? "Member Services confirms you're part of your group. It usually takes a day." : "Member Services confirms your workshop details. It usually takes a day."}
                      </Step>
                    )}
                    <Step n={view === "member" ? 1 : 2} icon="calendar" title="New Member Orientation" delay={view === "member" ? 0.5 : 0.65}>
                      Member Services will contact you within 1 business day to book it. It&apos;s a friendly tour plus the safety basics, and it&apos;s needed before you use the shop.
                    </Step>
                    <Step n={view === "member" ? 2 : 3} icon="badge" title="Your door badge" delay={view === "member" ? 0.65 : 0.8}>
                      You&apos;ll pick it up at your orientation.
                    </Step>
                    {portalStep(view === "member" ? 3 : 4, view === "member" ? 0.8 : 0.95)}
                  </>
                )}
              </ol>

              <div className="ty-rise mt-7 flex flex-wrap justify-center gap-3" style={{ animationDelay: "1s" }}>
                {portalReady ? (
                  <Link href="/portal/login" className="nf-btn">Open my member portal →</Link>
                ) : (
                  <Link href="/" className="nf-btn">Back to Home</Link>
                )}
                {view === "member" && <Link href="/join/junior" className="border border-nf-blue px-6 py-2.5 font-medium text-nf-blue">Add a Junior Member</Link>}
              </div>
              <p className="ty-rise mt-5 text-xs text-gray-500" style={{ animationDelay: "1.1s" }}>
                Questions? <a className="text-nf-blue underline" href={`mailto:${MEMBER_SERVICES}`}>{MEMBER_SERVICES}</a>
              </p>
            </>
          )}
        </div>
      </main>
    </>
  );
}
