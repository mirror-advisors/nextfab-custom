import { NextResponse } from "next/server";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { startGiftCheckout, validateGift } from "@/lib/gift-cards";
import { UserFacingError } from "@/lib/integration";
import { safeEmbedReturn } from "@/lib/embed-origins";

// The gift card form: saves the gift and returns the Stripe payment page.
export async function POST(req: Request) {
  if (!rateLimit(`gift:${clientIp(req)}`, 6, 10 * 60_000)) {
    return NextResponse.json({ ok: false, errors: { _form: "Too many attempts. Wait a few minutes and try again." } }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as Record<string, string> | null;
  if (!body) return NextResponse.json({ ok: false, errors: { _form: "Something went wrong sending the form. Please try again." } }, { status: 400 });
  const { errors, input } = validateGift(body);
  if (Object.keys(errors).length) return NextResponse.json({ ok: false, errors }, { status: 422 });
  try {
    // From the form embedded on nextfab.com: Stripe returns to that page (back link and confirmation).
    const url = await startGiftCheckout(input, new URL(req.url).origin, safeEmbedReturn(body.embed_return));
    return NextResponse.json({ ok: true, url });
  } catch (e) {
    console.error("[gift] checkout", e);
    const msg = e instanceof UserFacingError ? e.message : "We couldn't open the payment page. Please try again.";
    return NextResponse.json({ ok: false, errors: { _form: msg } }, { status: 500 });
  }
}
