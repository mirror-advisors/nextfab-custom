import { redirect } from "next/navigation";
import { login } from "@/lib/auth";
import { Logo } from "@/components/SiteHeader";

export const metadata = { title: "NextFab Staff Login" };

const ERR: Record<string, string> = {
  bad: "Email or password is wrong.",
  inactive: "This staff account is switched off. Ask a manager.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; e?: string; email?: string }> }) {
  const { next, e, email } = await searchParams;
  async function act(fd: FormData) {
    "use server";
    const em = String(fd.get("email") ?? "");
    const res = await login(em, String(fd.get("password") ?? ""));
    const dest = String(fd.get("next") || "/admin");
    if (res !== "ok") redirect(`/admin/login?e=${res}&email=${encodeURIComponent(em)}&next=${encodeURIComponent(dest)}`);
    redirect(dest.startsWith("/admin") && !dest.startsWith("/admin/login") ? dest : "/admin");
  }
  return (
    <main className="grid min-h-screen place-items-center bg-nf-navy px-4">
      <form action={act} className="w-full max-w-sm space-y-4 bg-white p-8 shadow-xl">
        <div className="-mx-8 -mt-8 mb-6 bg-nf-navy px-8 py-5"><Logo className="h-6" /><span className="mt-1 block text-[10px] uppercase tracking-[0.3em] text-nf-ice">Staff console</span></div>
        <h1 className="text-xl font-medium">Staff sign in</h1>
        <input type="hidden" name="next" value={next ?? "/admin"} />
        <div>
          <label className="nf-label" htmlFor="email">Work email</label>
          <input id="email" type="email" name="email" required defaultValue={email} placeholder="you@nextfab.com" className="nf-input" autoFocus />
        </div>
        <div>
          <label className="nf-label" htmlFor="password">Password</label>
          <input id="password" type="password" name="password" required className="nf-input" />
        </div>
        {e && <p className="nf-err">{ERR[e] ?? ERR.bad}</p>}
        <button className="nf-btn w-full py-2.5">Sign in</button>
        <div className="rounded bg-gray-50 p-3 text-xs text-gray-600">
          <p className="font-medium">Prototype sign-in</p>
          <p className="mt-1">Use a demo account with the staff password (ADMIN_PASSWORD, default &quot;nextfab&quot;). Production uses Google sign-in instead.</p>
          <ul className="mt-2 space-y-0.5 font-mono text-[11px]">
            <li>manager@nextfab.test</li>
            <li>memberservices@nextfab.test</li>
            <li>frontdesk@nextfab.test</li>
            <li>it@nextfab.test · readonly@nextfab.test</li>
          </ul>
        </div>
      </form>
    </main>
  );
}
