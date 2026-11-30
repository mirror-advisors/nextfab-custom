import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Logo } from "@/components/SiteHeader";
import { sendCodeAction, verifyCodeAction } from "../actions";
import { codesOnScreen, demoCodesActive, demoDomain, signInAvailable } from "@/lib/portal-auth";
import { mailConfigured } from "@/lib/mailer";
import { cookies } from "next/headers";
import { currentMember } from "@/lib/portal-member";
import { demoEnabled, PERSONAS } from "@/lib/portal-mock";

export const metadata: Metadata = { title: "Member Login | NextFab" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  bad: "That code isn't right. Check the latest email and try again.",
  expired: "That code has expired or was tried too many times. Ask for a new one.",
  slow: "Too many tries. Please wait a few minutes and try again.",
  unavailable: "Member sign-in isn't available yet. Please contact Member Services.",
};

// Sign-in with a one-time code sent to the member's email (see src/lib/portal-auth.ts).
export default async function Login({ searchParams }: { searchParams: Promise<{ step?: string; error?: string }> }) {
  const { step, error } = await searchParams;
  if (await currentMember()) redirect("/portal");
  const available = signInAvailable();
  const jar = await cookies();
  const email = jar.get("nf_portal_login")?.value ?? "";
  // What the code step shows depends only on the address's domain, never on whether it's a member.
  const onScreen = step === "code" && codesOnScreen(email);
  const demoCode = onScreen ? jar.get("nf_portal_demo_code")?.value : undefined;
  const noDelivery = step === "code" && !onScreen && !mailConfigured(); // real address, no email provider yet
  const demoHint = demoCodesActive() && !mailConfigured();
  const message = error ? ERRORS[error] : null;

  return (
    <main className="flex min-h-screen flex-col bg-nf-navy">
      <div className="flex h-16 items-center px-6"><Link href="/"><Logo className="h-6" /></Link></div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm rounded-xl bg-white p-7 shadow-xl">
          <p className="text-xs uppercase tracking-[.16em] text-nf-blue">Member Portal</p>
          {message && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>}
          {!available ? (
            <div className="mt-2 space-y-4">
              <h1 className="text-2xl font-semibold text-nf-navy">Coming soon</h1>
              <p className="text-sm text-[#5b6b73]">Member sign-in isn&apos;t available yet. For anything about your membership, contact Member Services.</p>
            </div>
          ) : noDelivery ? (
            <div className="mt-2 space-y-4">
              <h1 className="text-2xl font-semibold text-nf-navy">Sign-in by email is coming soon</h1>
              <p className="text-sm text-[#5b6b73]">In this demo, sign-in works for <b>@{demoDomain()}</b> addresses only. For anything about your membership, contact Member Services.</p>
              <Link href="/portal/login" className="block text-center text-sm text-nf-blue">Use a different email</Link>
            </div>
          ) : step === "code" ? (
            <form action={verifyCodeAction} className="mt-2 space-y-4">
              <h1 className="text-2xl font-semibold text-nf-navy">{onScreen ? "Enter your code" : "Check your email"}</h1>
              <p className="text-sm text-[#5b6b73]">{onScreen ? "Demo address: the code is shown below instead of emailed. It expires in 10 minutes." : "If that email belongs to a NextFab member, we sent a 6-digit code. It expires in 10 minutes."}</p>
              <input name="code" required aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} placeholder="123456" className="nf-input text-center text-2xl tracking-[.5em]" />
              <button className="nf-btn w-full py-3">Sign in</button>
              {onScreen ? (
                demoCode ? (
                  <div className="rounded-lg border border-[#e5d39b] bg-[#fffaf0] px-3 py-2.5 text-center text-[#3d2f05]">
                    <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-[#8a7320]">Demo: no email is sent</p>
                    <p className="mt-1 font-mono text-2xl tracking-[.3em]">{demoCode}</p>
                  </div>
                ) : (
                  <p className="rounded-lg border border-[#e5d39b] bg-[#fffaf0] px-3 py-2 text-center text-xs text-[#5a4710]">Demo: there&apos;s no demo member with that address yet. Sign up with it first, then come back.</p>
                )
              ) : process.env.NODE_ENV !== "production" && <p className="text-center text-xs text-[#5b6b73]">Local development: the code is printed in the server console.</p>}
              <Link href="/portal/login" className="block text-center text-sm text-nf-blue">Use a different email</Link>
            </form>
          ) : (
            <form action={sendCodeAction} className="mt-2 space-y-4">
              <h1 className="text-2xl font-semibold text-nf-navy">Sign in</h1>
              <p className="text-sm text-[#5b6b73]">Use the email on your membership. We&apos;ll send you a one-time code. No password needed.</p>
              <input name="email" type="email" required aria-label="Email" autoComplete="email" placeholder="you@example.com" className="nf-input" />
              <button className="nf-btn w-full py-3">Email me a code</button>
              {demoHint && <p className="text-center text-xs text-[#5b6b73]">Demo: sign in with an <b>@{demoDomain()}</b> address (for example one you just signed up with).</p>}
            </form>
          )}
          {demoEnabled() && (
            <div className="mt-6 border-t border-[#eef2f4] pt-4 text-xs text-[#5b6b73]">
              <p className="font-semibold uppercase tracking-wider">Demo (mock data)</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {Object.values(PERSONAS).map((p) => (
                  <a key={p.id} href={`/portal/demo?as=${p.id}`} className="rounded border border-[#c9d3d9] px-2 py-1 hover:border-nf-sky">{p.first} · {p.label}</a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
