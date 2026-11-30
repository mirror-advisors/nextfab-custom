import { NextResponse } from "next/server";
import { PERSONAS, demoEnabled, type PersonaId } from "@/lib/portal-mock";

// Demo only (PORTAL_DEMO=1): view the portal as one of the mock members.
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!demoEnabled()) return NextResponse.redirect(new URL("/portal/login", url));
  const as = url.searchParams.get("as") as PersonaId | null;
  const back = url.searchParams.get("back") || "/portal";
  const res = NextResponse.redirect(new URL(back.startsWith("/portal") ? back : "/portal", url));
  if (as && as in PERSONAS) res.cookies.set("nf_portal_demo", as, { path: "/", sameSite: "lax", httpOnly: true });
  return res;
}
