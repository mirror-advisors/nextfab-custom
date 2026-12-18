import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { finishZohoLogin, roleLabel, STATE_COOKIE, zohoLoginEnabled } from "@/lib/staff-zoho-login";
import { sessionCookie } from "@/lib/auth";
import { db } from "@/lib/store";
import { audit } from "@/lib/audit";

const safeNext = (n: string) => (n.startsWith("/admin") && !n.startsWith("/admin/login") && !n.startsWith("//") ? n : "/admin");

// Step 2: Zoho sends the browser back here. Check the state, then who they are.
export async function GET(req: NextRequest) {
  const fail = (e: string) => {
    const res = NextResponse.redirect(new URL(`/admin/login?e=${e}`, req.url));
    res.cookies.delete({ name: STATE_COOKIE, path: "/admin/login/zoho" });
    return res;
  };
  if (!zohoLoginEnabled()) return fail("zoho_off");
  const p = req.nextUrl.searchParams;
  const [want = "", nextEnc = ""] = (req.cookies.get(STATE_COOKIE)?.value ?? "").split("|");
  const got = p.get("state") ?? "";
  const same = want.length > 0 && want.length === got.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
  if (!same) return fail("zoho");
  if (p.get("error")) return fail(p.get("error") === "access_denied" ? "zoho_cancelled" : "zoho");
  const code = p.get("code");
  if (!code) return fail("zoho");

  let r;
  try {
    r = await finishZohoLogin(code, req.nextUrl.origin, p.get("accounts-server"));
  } catch (e) {
    console.error("[zoho-login]", e);
    return fail("zoho");
  }
  if (!r.ok) return fail(r.error);

  await db.update("staff", r.staffId, { last_sign_in_at: new Date().toISOString() });
  if (r.created) {
    await audit({ id: r.staffId, email: "", name: r.name, role: r.role, refund_limit: 0 }, {
      action: "staff.add_zoho", target_type: "staff", target_id: r.staffId,
      summary: `Added on first Zoho sign-in as ${roleLabel(r.role)}${r.crmRole ? ` (Zoho role: ${r.crmRole})` : ""}`,
    });
  }
  const res = NextResponse.redirect(new URL(safeNext(decodeURIComponent(nextEnc || "/admin")), req.url));
  res.cookies.delete({ name: STATE_COOKIE, path: "/admin/login/zoho" });
  const c = sessionCookie(r.staffId);
  res.cookies.set(c.name, c.value, c.options);
  return res;
}
