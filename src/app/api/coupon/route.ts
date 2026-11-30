import { NextResponse } from "next/server";
import { lookupCoupon } from "@/lib/integration";
import { rateLimit, clientIp } from "@/lib/rate-limit";

export async function POST(req: Request) {
  // Stops anyone from guessing codes in a loop.
  if (!rateLimit(`coupon:${clientIp(req)}`, 15, 60_000)) return NextResponse.json({ valid: false, error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  const { code } = await req.json().catch(() => ({ code: "" }));
  if (!code || typeof code !== "string" || code.length > 64) return NextResponse.json({ valid: false });
  const coupon = await lookupCoupon(code).catch(() => null);
  return NextResponse.json(coupon ? { valid: true, coupon } : { valid: false });
}
