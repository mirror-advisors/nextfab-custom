import { NextResponse, type NextRequest } from "next/server";

// Gate for everything under /admin, including server actions (they POST to the page URL).
// Verifies the staff cookie's HMAC signature and expiry with Web Crypto, so a made-up
// cookie never reaches a page or action. Role checks happen in requireStaff().
const enc = new TextEncoder();
let keyPromise: Promise<CryptoKey> | null = null;
function key() {
  const secret = process.env.ADMIN_SECRET || (process.env.NODE_ENV === "production" ? "" : process.env.ADMIN_PASSWORD || "nextfab-dev-secret");
  if (!secret) throw new Error("ADMIN_SECRET is required in production");
  keyPromise ??= crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return keyPromise;
}
const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function valid(cookie: string | undefined) {
  if (!cookie) return false;
  const [id, exp, sig] = cookie.split(".");
  const expMs = Number(exp);
  if (!id || !sig || !Number.isFinite(expMs) || expMs < Date.now() || expMs > Date.now() + 12 * 3600_000 + 60_000) return false;
  let want: string;
  try { want = b64url(await crypto.subtle.sign("HMAC", await key(), enc.encode(`${id}.${exp}`))); } catch { return false; }
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

export async function middleware(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/admin/login")) return NextResponse.next();
  if (!(await valid(req.cookies.get("nf_staff")?.value))) {
    const url = req.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    url.searchParams.set("next", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/admin/:path*"] };
