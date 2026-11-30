import { NextResponse } from "next/server";
import { stripe, markPaid } from "@/lib/integration";
import { db } from "@/lib/store";
import { onSubscriptionEnded } from "@/lib/requests";

export const runtime = "nodejs";

// Configure in Stripe: endpoint /api/stripe/webhook, events checkout.session.completed,
// checkout.session.async_payment_succeeded and customer.subscription.deleted. Locally: stripe listen --forward-to localhost:3005/api/stripe/webhook
// The thank-you page also confirms with Stripe, so the webhook is a backstop, not a requirement.
export async function POST(req: Request) {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return NextResponse.json({ error: "Stripe not configured" }, { status: 400 });
  const body = await req.text();
  let event;
  try {
    event = stripe.webhooks.constructEvent(body, req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  // Card payments complete at once; bank debits complete later (async_payment_succeeded).
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object;
    const id = session.metadata?.signup_id;
    const signup = id ? await db.get("signups", id) : null;
    // Only the session this sign-up is waiting for; an old, replaced session must not mark it paid.
    if (signup && signup.stripe_session_id === session.id && session.payment_status !== "unpaid") await markPaid(id!);
    else if (signup) console.warn("[webhook] completed session doesn't match the sign-up's current session", session.id, id);
  }
  // An approved cancellation runs to the end of the paid period; when Stripe ends it, the member becomes Cancelled.
  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object;
    const cus = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
    await onSubscriptionEnded(cus);
  }
  return NextResponse.json({ received: true });
}
