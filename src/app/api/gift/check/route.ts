import { NextResponse } from "next/server";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { checkGiftCode, giftAmount } from "@/lib/gift-cards";

// The sign-up form checks a gift card code before submitting. Says only the amount, never who it's for.
export async function POST(req: Request) {
  if (!rateLimit(`giftcode:${clientIp(req)}`, 10, 60_000)) return NextResponse.json({ valid: false, error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  const { code, email } = await req.json().catch(() => ({ code: "", email: "" }));
  if (!code || typeof code !== "string" || code.length > 32) return NextResponse.json({ valid: false, error: "Enter the code from the gift card" });
  const r = await checkGiftCode(code, { email: typeof email === "string" ? email.slice(0, 254) : null });
  return NextResponse.json(r.ok ? { valid: true, code: r.gift.code, amount: giftAmount(r.gift) } : { valid: false, error: r.error });
}
