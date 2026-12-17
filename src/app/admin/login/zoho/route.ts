import { NextResponse, type NextRequest } from "next/server";
import { STATE_COOKIE, startUrl, zohoLoginEnabled } from "@/lib/staff-zoho-login";

// Step 1 of "Sign in with Zoho": send the browser to Zoho with a one-time state.
export async function GET(req: NextRequest) {
  if (!zohoLoginEnabled()) return NextResponse.redirect(new URL("/admin/login?e=zoho_off", req.url));
  const next = req.nextUrl.searchParams.get("next") ?? "/admin";
  const { url, state } = startUrl(req.nextUrl.origin);
  const res = NextResponse.redirect(url);
  res.cookies.set(STATE_COOKIE, `${state}|${encodeURIComponent(next)}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/admin/login/zoho", maxAge: 600,
  });
  return res;
}
