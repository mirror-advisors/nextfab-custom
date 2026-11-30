import { NextResponse } from "next/server";
import { stripe, markPaid } from "@/lib/integration";

export const runtime = "nodejs";

// Configure in Stripe: endpoint /api/stripe/webhook, events checkout.session.completed and
// checkout.session.async_payment_succeeded. Locally: stripe listen --forward-to localhost:3005/api/stripe/webhook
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
    if (id && session.payment_status !== "unpaid") await markPaid(id);
  }
  return NextResponse.json({ received: true });
}
