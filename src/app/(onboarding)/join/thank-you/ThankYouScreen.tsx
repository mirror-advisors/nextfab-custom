// The welcome screen after sign-up, shared by the real page (/join/thank-you) and the demo
// page (/join/thank-you/demo), so the demo always shows exactly what new members see.
//
// The one moment: the member's door badge being laser-engraved in a laser bed, the way
// NextFab makes things. Everything else stays quiet: what happens next, as a short timeline
// with real times, and one button to the member portal.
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

const initials = (full: string) => full.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
const monthYear = () => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "America/New_York" }).format(new Date());

type Step = { when: string; title: string; body?: React.ReactNode; done?: boolean };

function stepsFor(view: View, planLabel: string): Step[] {
  const orientation: Step = { when: "Within 1 business day", title: "Book your orientation", body: "Member Services gets in touch to set a time: a shop tour and the safety basics, needed before you use the tools." };
  const badge: Step = { when: "At orientation", title: "Pick up your door badge", body: "Then the shop is yours during staffed hours." };
  if (view === "course")
    return [
      { when: "Today", title: "You're enrolled", body: planLabel, done: true },
      { when: "Before class", title: "Your schedule", body: "Member Services emails your class times and what to bring on day one." },
      { when: "First class", title: "Pick up your badge", body: "At the front desk, before class starts." },
    ];
  if (view === "group" || view === "subtenant")
    return [
      { when: "Today", title: "Agreement signed", done: true },
      { when: "Within a day", title: view === "group" ? "Group check" : "Workshop check", body: view === "group" ? `Member Services confirms you're part of ${planLabel || "your group"}.` : "Member Services confirms your workshop details." },
      // Four steps: keep each one short so the page still fits on one screen.
      { when: "Next", title: "Book your orientation", body: "A shop tour and the safety basics, needed before you use the tools." },
      { ...badge, body: undefined },
    ];
  return [{ when: "Today", title: "Membership active", body: `${planLabel || "Your"} plan, starting today.`, done: true }, orientation, badge];
}

// Fixed positions (not random) so the server and browser render the same thing.
const SPARKS = Array.from({ length: 8 }, (_, i) => {
  const ang = (-150 + i * 17) * (Math.PI / 180); // a fan, mostly up and to the sides
  const len = 14 + ((i * 7) % 5) * 5;
  return { x: Math.round(Math.cos(ang) * len), y: Math.round(Math.sin(ang) * len), d: ((i * 0.37) % 1) * 0.3 };
});
const BURST = Array.from({ length: 44 }, (_, i) => {
  const ang = ((i * 360) / 44 + ((i * 29) % 13)) * (Math.PI / 180);
  const dist = 150 + ((i * 53) % 130);
  return {
    x: Math.round(Math.cos(ang) * dist * 1.35),
    y: Math.round(Math.sin(ang) * dist * 0.85 - 40),
    r: (i * 67) % 360,
    c: ["#30b7ed", "#097ab3", "#96e4ff", "#e4c899", "#c99a5b", "#091e28"][i % 6],
    w: i % 3 === 0 ? 7 : 6,
    h: i % 3 === 0 ? 7 : 11,
    round: i % 3 === 0,
    d: ((i * 11) % 7) / 60,
  };
});

/** The plywood badge in the laser bed. `engrave` plays the raster engraving; `idle` shows the laser waiting. */
function LaserBed({ state, fullName, planLabel, role }: { state: "engrave" | "idle" | "blank"; fullName: string; planLabel: string; role: string }) {
  return (
    <div className="wl-bed relative grid place-items-center rounded-[28px] px-4 py-3 sm:px-6 sm:py-14" aria-hidden>
      <div className={`wl-card relative w-[min(250px,100%)] [container-type:inline-size] sm:w-[min(400px,100%)] ${state === "engrave" ? "is-engraving" : ""}`}>
        {state === "engrave" && (
          <>
            <div className="wl-engrave absolute inset-0 flex flex-col justify-between p-[7%] pt-[9%]">
              <div className="flex items-baseline justify-between">
                <span className="font-display text-[4.2cqw] font-semibold tracking-[.22em]">NEXTFAB</span>
                <span className="text-[clamp(8px,3cqw,12px)] font-medium">{role}</span>
              </div>
              <div className="flex items-center gap-[5%]">
                <span className="wl-ring grid aspect-square w-[18%] shrink-0 place-items-center rounded-full font-display text-[5.5cqw] font-semibold">{initials(fullName) || "NF"}</span>
                <div className="min-w-0">
                  <p className="truncate font-display text-[8cqw] font-semibold leading-none">{fullName}</p>
                  <p className="mt-1.5 truncate text-[clamp(9px,3.5cqw,14px)] font-medium">{planLabel}</p>
                </div>
              </div>
              <div className="flex items-end justify-between text-[clamp(8px,2.75cqw,11px)] font-medium">
                <span>{role === "Student" ? "Enrolled" : "Member since"} {monthYear()}</span>
              </div>
            </div>
            {/* Glint across the finished badge. */}
            <span className="wl-sheen-wrap absolute inset-0 overflow-hidden rounded-[16px]"><span className="wl-sheen absolute inset-y-0 -left-1/2 w-1/3" /></span>
            {/* The laser: a gantry bar that moves down, a carriage that zips across, a hot spot with sparks. */}
            <div className="wl-rail absolute -inset-x-[9%] top-0">
              <span className="wl-burnline absolute inset-x-[9%] top-1/2 h-3 -translate-y-1/2" />
              <span className="wl-head absolute top-1/2 -translate-y-1/2">
                <span className="wl-spot absolute left-1/2 top-1/2 block h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full" />
                {SPARKS.map((sp, i) => (
                  <i key={i} className="wl-spark" style={{ "--sx": `${sp.x}px`, "--sy": `${sp.y}px`, animationDelay: `${sp.d}s` } as React.CSSProperties} />
                ))}
              </span>
            </div>
          </>
        )}
        {state === "idle" && <span className="wl-idle absolute left-[7%] top-[9%] block h-2.5 w-2.5 rounded-full" />}
      </div>
      {/* When the badge is done: a burst of confetti from the badge, in brand blues and wood tones. */}
      {state === "engrave" && (
        <div className="wl-burst pointer-events-none absolute left-1/2 top-1/2">
          {BURST.map((b, i) => (
            <i key={i} style={{ "--dx": `${b.x}px`, "--dy": `${b.y}px`, "--r": `${b.r}deg`, background: b.c, width: b.w, height: b.h, borderRadius: b.round ? 99 : 2, "--d": `${b.d}s` } as React.CSSProperties} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Shown while Stripe is still finishing the payment. */
export function Confirming() {
  return (
    <div role="status">
      <h1 className="font-display text-[clamp(34px,6vw,52px)] font-semibold leading-[1.02] text-nf-navy">Confirming your payment</h1>
      <p className="mt-4 max-w-[34ch] text-[17px] leading-7 text-[#3d5360]">Stripe is finishing up. This usually takes a few seconds, and this page updates by itself.</p>
    </div>
  );
}

export function NotYet({ name, t }: { name: string; t?: string }) {
  return (
    <>
      <h1 className="font-display text-[clamp(34px,6vw,52px)] font-semibold leading-[1.02] text-nf-navy">Almost there{name && `, ${name}`}</h1>
      <p className="mt-4 max-w-[38ch] text-[17px] leading-7 text-[#3d5360]">We haven&apos;t seen your payment come through yet. If you just paid, give it a minute and refresh. Your agreement is saved, so nothing is lost.</p>
      <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
        {t && <Link href={`/join/membership-sign-up?resume=${encodeURIComponent(t)}`} className="nf-btn">Finish payment</Link>}
        <a href={`mailto:${MEMBER_SERVICES}`} className="font-medium text-nf-blue underline underline-offset-4">Email Member Services</a>
      </div>
    </>
  );
}

export default function ThankYouScreen({ view, name, fullName, planLabel, email, portalReady, t, pending, banner }: {
  view: View;
  /** First (or preferred) name, for the headline. */
  name: string;
  /** Name engraved on the badge. */
  fullName: string;
  /** Plan, course or group shown on the badge and in the first step. */
  planLabel: string;
  email: string;
  /** Whether portal sign-in works for this email today (email connected, or demo codes). */
  portalReady: boolean;
  t?: string;
  /** Replaces the "not paid yet" text, e.g. with a "Confirming…" message that refreshes itself. */
  pending?: React.ReactNode;
  /** Extra content above the page (the demo page's switcher). */
  banner?: React.ReactNode;
}) {
  const welcome = view === "member" || view === "course" || view === "group" || view === "subtenant";
  const steps = welcome ? stepsFor(view, planLabel) : [];
  const role = view === "course" ? "Student" : view === "subtenant" ? "Workshop" : "Member";

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-white">
      <SiteHeader solid />
      <main className="relative flex flex-1 flex-col px-4 py-3 sm:px-6 sm:py-8">
        {banner && <div className="mx-auto mb-4 flex w-full max-w-6xl justify-center">{banner}</div>}

        {view === "unknown" ? (
          <div className="mx-auto my-auto w-full max-w-xl py-10">
            <h1 className="font-display text-[clamp(34px,6vw,52px)] font-semibold leading-[1.02] text-nf-navy">Thanks for joining NextFab</h1>
            <p className="mt-4 text-[17px] leading-7 text-[#3d5360]">We couldn&apos;t find that sign-up link. If you just signed up, email <a className="text-nf-blue underline underline-offset-4" href={`mailto:${MEMBER_SERVICES}`}>{MEMBER_SERVICES}</a> and we&apos;ll sort it out.</p>
            <div className="mt-7"><Link href="/" className="nf-btn">Back to home</Link></div>
          </div>
        ) : (
          <div className="mx-auto my-auto grid w-full max-w-6xl items-center gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:gap-12">
            {/* The badge first on phones, beside the text on wider screens. */}
            <div className="wl-in md:order-2">
              <LaserBed state={welcome ? "engrave" : pending ? "idle" : "blank"} fullName={fullName} planLabel={planLabel} role={role} />
            </div>

            <div className="md:order-1">
              {view === "pending" ? (
                pending ?? <NotYet name={name} t={t} />
              ) : (
                <>
                  <h1 className="wl-in font-display text-[clamp(34px,6vw,58px)] font-semibold leading-[1.0] text-nf-navy" style={{ animationDelay: ".15s" }}>
                    {view === "course" ? "You're in the class" : "Welcome to the shop"}{name && `, ${name}`}.
                  </h1>
                  <p className="wl-in mt-2 max-w-[40ch] text-[16px] leading-6 sm:mt-3 sm:leading-7 text-[#3d5360] sm:text-[17px]" style={{ animationDelay: ".3s" }}>
                    {view === "course" ? "You're enrolled and your agreement is signed." : view === "member" ? "Your membership is active and your agreement is signed." : "Your agreement is signed. One quick check, then you're set."}{view !== "group" && view !== "subtenant" && <span className="hidden sm:inline"> Here&apos;s what happens next.</span>}
                  </p>

                  <ol className="wl-in mt-4 sm:mt-6" style={{ animationDelay: ".45s" }}>
                    {steps.map((s, i) => (
                      <li key={s.title} className={`relative grid grid-cols-[22px_1fr] gap-x-4 pb-3.5 last:pb-0 ${steps.length > 3 ? "sm:pb-3" : "sm:pb-4"}`}>
                        {i < steps.length - 1 && <span aria-hidden className="absolute bottom-0 left-[10px] top-[22px] w-px bg-[#c9d8e0]" />}
                        <span aria-hidden className={`relative mt-[3px] grid h-[22px] w-[22px] place-items-center rounded-full ${s.done ? "bg-nf-blue text-white" : "border-2 border-[#9fb6c2] bg-white"}`}>
                          {s.done && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>}
                        </span>
                        <div>
                          <p className="text-[13px] font-medium text-nf-blue">{s.when}</p>
                          <p className="font-display text-[20px] font-semibold leading-tight text-nf-navy">{s.title}{s.done && <span className="sr-only"> (done)</span>}</p>
                          {/* On phones the done step skips its detail: the badge above already shows it. */}
                          {s.body && <p className={`mt-0.5 max-w-[46ch] text-[13px] leading-5 text-[#4a5f6b] sm:text-[14px] sm:leading-6 ${s.done ? "hidden sm:block" : ""}`}>{s.body}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>

                  <div className="wl-in mt-4 sm:mt-7" style={{ animationDelay: ".6s" }}>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                      {portalReady ? <Link href="/portal/login" className="nf-btn">Open your member portal</Link> : <Link href="/" className="nf-btn">Back to home</Link>}
                      {view === "member" && <Link href="/join/junior" className="hidden font-medium text-nf-blue underline underline-offset-4 sm:inline">Add a junior member</Link>}
                    </div>
                    <p className="mt-3 text-[13px] leading-5 text-[#5b6f7a]">
                      {portalReady ? <>Sign in with <span className="break-words font-medium text-nf-navy">{email}</span> to see your plan, card and requests. </> : <>Member sign-in by email is coming soon. </>}
                      {view === "member" && <span className="sm:hidden"><Link href="/join/junior" className="text-nf-blue underline underline-offset-4">Add a junior member</Link>. </span>}
                      Questions? <a className="text-nf-blue underline underline-offset-4" href={`mailto:${MEMBER_SERVICES}`}>Email Member Services</a>.
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
