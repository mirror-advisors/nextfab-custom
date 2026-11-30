import { NextResponse } from "next/server";
import { PERSONAS, type PersonaId } from "@/lib/portal-mock";

// Prototype only: switch which mock member you are viewing as.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const as = url.searchParams.get("as") as PersonaId | null;
  const back = url.searchParams.get("back") || "/portal";
  const res = NextResponse.redirect(new URL(back.startsWith("/portal") ? back : "/portal", url));
  if (as && as in PERSONAS) res.cookies.set("nf_portal_demo", as, { path: "/portal", sameSite: "lax", httpOnly: true });
  return res;
}
