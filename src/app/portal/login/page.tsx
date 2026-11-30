import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Logo } from "@/components/SiteHeader";

export const metadata: Metadata = { title: "Member Login | NextFab" };

// Prototype sign-in. Real build: look the email up in Zoho CRM Members, email a 6-digit code
// (10 min, 5 tries, rate-limited), then set a signed HTTP-only session cookie.
export default async function Login({ searchParams }: { searchParams: Promise<{ step?: string; email?: string }> }) {
  const { step, email } = await searchParams;

  async function sendCode(form: FormData) {
    "use server";
    redirect(`/portal/login?step=code&email=${encodeURIComponent(String(form.get("email") ?? ""))}`);
  }
  async function verify() {
    "use server";
    redirect("/portal");
  }

  return (
    <main className="flex min-h-screen flex-col bg-nf-navy">
      <div className="flex h-16 items-center px-6"><Link href="/"><Logo className="h-6" /></Link></div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm rounded-xl bg-white p-7 shadow-xl">
          <p className="text-xs uppercase tracking-[.16em] text-nf-blue">Member Portal</p>
          {step === "code" ? (
            <form action={verify} className="mt-2 space-y-4">
              <h1 className="text-2xl font-semibold text-nf-navy">Check your email</h1>
              <p className="text-sm text-[#5b6b73]">If {email || "that address"} belongs to a NextFab member, we sent a 6-digit code. It expires in 10 minutes.</p>
              <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" className="nf-input text-center text-2xl tracking-[.5em]" />
              <button className="nf-btn w-full py-3">Sign in</button>
              <p className="text-center text-xs text-[#5b6b73]">Prototype: any code works.</p>
              <Link href="/portal/login" className="block text-center text-sm text-nf-blue">Use a different email</Link>
            </form>
          ) : (
            <form action={sendCode} className="mt-2 space-y-4">
              <h1 className="text-2xl font-semibold text-nf-navy">Sign in</h1>
              <p className="text-sm text-[#5b6b73]">Use the email on your membership. We&apos;ll send you a one-time code. No password needed.</p>
              <input name="email" type="email" required placeholder="you@example.com" className="nf-input" />
              <button className="nf-btn w-full py-3">Email me a code</button>
              <Link href="/portal/help/new" className="block text-center text-sm text-nf-blue">Can&apos;t sign in?</Link>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
