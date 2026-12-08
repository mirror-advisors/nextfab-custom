// The welcome screen after sign-up, shared by the real page (/join/thank-you) and the demo
// page (/join/thank-you/demo), so the demo always shows exactly what new members see.
//
// The one moment: the member's door badge being laser-engraved in a laser bed, the way
// NextFab makes things (components/onboarding/BadgeStage). Everything else stays quiet: what happens next, as a short timeline
// with real times, and one button to the member portal.
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import BadgeStage from "@/components/onboarding/BadgeStage";
import { mainResumeUrl, mainUrl } from "@/lib/main-site";

export const MEMBER_SERVICES = "member-services@nextfab.com";

export type View = "member" | "group" | "subtenant" | "course" | "pending" | "unknown";

/** "nate" / "NATE" → "Nate"; leaves mixed case ("McKenzie") alone. */
export function niceName(v: unknown) {
  const s = String(v ?? "").trim();
  if (!s || (s !== s.toLowerCase() && s !== s.toUpperCase())) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

const joinDate = () => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }).format(new Date());

type Step = { when: string; title: string; body?: React.ReactNode; done?: boolean };

// Copy from NextFab (Member Services), Dec 2026. Orientation is self-guided: the welcome
// email has the instructions.
const ORIENTATION: Step = {
  when: "Before you come into the shops",
  title: "Complete New Member Orientation",
  body: "You’ll soon receive a welcome email with instructions for our self-guided orientation, which covers navigating the facility, scheduling classes and private training sessions, reserving equipment, and accessing other member resources.",
};
const FIRST_CLASS: Step = {
  when: "After completing orientation",
  title: "Schedule Your First Class",
  body: "Book your first class or private training to start using the shops!",
};

function stepsFor(view: View, planLabel: string): Step[] {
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
      ORIENTATION,
      { ...FIRST_CLASS, body: undefined },
    ];
  return [{ when: "Today", title: "Membership Active", body: `${planLabel || "Your membership"}, starting today.`, done: true }, ORIENTATION, FIRST_CLASS];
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
        {t && <a href={mainResumeUrl(t)} className="nf-btn">Finish payment</a>}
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
      {/* Members arrive here from the form on nextfab.com, so every link goes back there. */}
      <SiteHeader solid mainSite />
      <main className="relative flex flex-1 flex-col px-4 pb-2 pt-3 sm:px-6 sm:py-3">
        {banner && <div className="mx-auto mb-4 flex w-full max-w-6xl justify-center">{banner}</div>}

        {view === "unknown" ? (
          <div className="mx-auto my-auto w-full max-w-xl py-10">
            <h1 className="font-display text-[clamp(34px,6vw,52px)] font-semibold leading-[1.02] text-nf-navy">Thanks for joining NextFab</h1>
            <p className="mt-4 text-[17px] leading-7 text-[#3d5360]">We couldn&apos;t find that sign-up link. If you just signed up, email <a className="text-nf-blue underline underline-offset-4" href={`mailto:${MEMBER_SERVICES}`}>{MEMBER_SERVICES}</a> and we&apos;ll sort it out.</p>
            <div className="mt-7"><a href={mainUrl("home")} className="nf-btn">Back to home</a></div>
          </div>
        ) : (
          <div className="mx-auto my-auto grid w-full max-w-6xl items-center gap-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:gap-10">
            {/* The badge first on phones, beside the text on wider screens. */}
            <div className="wl-in md:order-2">
              <BadgeStage state={welcome ? "engrave" : pending ? "idle" : "blank"} fullName={fullName} planLabel={planLabel} role={role} joined={joinDate()} />
            </div>

            <div className="md:order-1">
              {view === "pending" ? (
                pending ?? <NotYet name={name} t={t} />
              ) : (
                <>
                  <h1 className="wl-in font-display text-[clamp(34px,6vw,58px)] font-semibold leading-[1.0] text-nf-navy" style={{ animationDelay: ".15s" }}>
                    {view === "course" ? "You're in the class" : "Welcome to the shop"}{name && `, ${name}`}.
                  </h1>
                  <p className="wl-in mt-2 hidden max-w-[40ch] text-[16px] sm:block leading-6 sm:mt-3 sm:leading-7 text-[#3d5360] sm:text-[17px]" style={{ animationDelay: ".3s" }}>
                    {view === "course" ? "You're enrolled and your agreement is signed." : view === "member" ? "Your membership is active and your agreement is signed." : "Your agreement is signed. One quick check, then you're set."}{view !== "group" && view !== "subtenant" && <span className="hidden sm:inline"> Here&apos;s what happens next.</span>}
                  </p>

                  <ol className="wl-in mt-4 sm:mt-5" style={{ animationDelay: ".45s" }}>
                    {steps.map((s, i) => (
                      // With four steps there's no room on a phone for the done one too; the badge above shows it.
                      <li key={s.title} className={`relative grid-cols-[22px_1fr] gap-x-4 pb-2 last:pb-0 ${steps.length > 3 ? `sm:pb-3 ${s.done ? "hidden sm:grid" : "grid"}` : "grid sm:pb-4"}`}>
                        {i < steps.length - 1 && <span aria-hidden className="absolute bottom-0 left-[10px] top-[22px] w-px bg-[#c9d8e0]" />}
                        <span aria-hidden className={`relative mt-[3px] grid h-[22px] w-[22px] place-items-center rounded-full ${s.done ? "bg-nf-blue text-white" : "border-2 border-[#9fb6c2] bg-white"}`}>
                          {s.done && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>}
                        </span>
                        <div>
                          <p className="text-[13px] font-medium text-nf-blue">{s.when}</p>
                          <p className="font-display text-[20px] font-semibold leading-tight text-nf-navy">{s.title}{s.done && <span className="sr-only"> (done)</span>}</p>
                          {/* On phones the done step skips its detail: the badge above already shows it. */}
                          {s.body && <p className={`mt-0.5 max-w-[60ch] text-[13px] leading-5 text-[#4a5f6b] sm:text-[14px] sm:leading-[1.45] ${s.done ? "hidden sm:block" : ""}`}>{s.body}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>

                  <div className="wl-in mt-4 sm:mt-6" style={{ animationDelay: ".6s" }}>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                      {portalReady ? <Link href="/portal/login" className="nf-btn">Open your member portal</Link> : <a href={mainUrl("home")} className="nf-btn">Back to home</a>}
                      {view === "member" && <a href={mainUrl("junior")} className="hidden font-medium text-nf-blue underline underline-offset-4 sm:inline">Add a junior member</a>}
                    </div>
                    <p className="mt-2.5 text-[13px] leading-5 text-[#5b6f7a]">
                      {portalReady ? <>Sign in with <span className="break-words font-medium text-nf-navy">{email}</span> to see your plan, card and requests. </> : <>Member sign-in by email is coming soon. </>}
                      {view === "member" && <span className="sm:hidden"><a href={mainUrl("junior")} className="text-nf-blue underline underline-offset-4">Add a junior member</a>. </span>}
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
