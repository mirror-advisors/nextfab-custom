import { NextResponse } from "next/server";
import { stripe, markPaid } from "@/lib/integration";
import { db } from "@/lib/store";
import { onSubscriptionEnded } from "@/lib/requests";
import { splitAddOns, startMonthlyAddOns } from "@/lib/member-subs";
import { syncSubscriptionToZoho, RetryLater } from "@/lib/zoho-subscriptions";
import { fulfilGift } from "@/lib/gift-cards";
import { startMakerTrial } from "@/lib/maker-trial";

export const runtime = "nodejs";

// Configure in Stripe: endpoint /api/stripe/webhook, events
//   checkout.session.completed, checkout.session.async_payment_succeeded,
//   customer.subscription.created, .updated, .paused, .resumed, .deleted
// Locally: stripe listen --forward-to localhost:3005/api/stripe/webhook
// The thank-you page also confirms with Stripe, so the checkout events are a backstop. The
// subscription events split add-ons onto their own subscriptions (STRIPE_SPLIT_ADDONS) and
// write Zoho's Subscription records (ZOHO_SUBSCRIPTIONS). If the split fails, or Zoho is missing
// the Contact or Product, we answer 500 and Stripe resends the event (with backoff, for up to
// 3 days); both steps are safe to repeat. Other Zoho errors are logged, not retried.
const SUB_EVENTS = new Set([
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.paused",
  "customer.subscription.resumed", "customer.subscription.deleted",
]);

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
    // A gift card: put the credit on the recipient's account (once; the thank-you page does it too).
    if (session.metadata?.gift_id) {
      try {
        await fulfilGift(session.id);
      } catch (e) {
        console.error("[webhook] gift card", session.id, e);
        return NextResponse.json({ received: true, retry: "gift card" }, { status: 500 });
      }
      return NextResponse.json({ received: true });
    }
    const id = session.metadata?.signup_id;
    const signup = id ? await db.get("signups", id) : null;
    // Only the session this sign-up is waiting for; an old, replaced session must not mark it paid.
    if (signup && signup.stripe_session_id === session.id && session.payment_status !== "unpaid") {
      await markPaid(id!);
      // A Maker Series course's included membership: retried by Stripe until it exists.
      if (signup.type === "maker-series") {
        try {
          const r = await startMakerTrial(id!);
          if ("skipped" in r) console.warn("[webhook] Maker Series membership not started:", id, r.skipped);
        } catch (e) {
          console.error("[webhook] Maker Series membership", id, e);
          return NextResponse.json({ received: true, retry: "maker series membership" }, { status: 500 });
        }
      }
    } else if (signup) console.warn("[webhook] completed session doesn't match the sign-up's current session", session.id, id);
  }

  const failures: string[] = [];
  if (SUB_EVENTS.has(event.type)) {
    const sub = event.data.object as { id: string; customer: string | { id: string } };
    if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated") {
      await splitAddOns(sub.id).catch((e) => failures.push(`split: ${(e as Error).message}`));
      await startMonthlyAddOns(sub.id).catch((e) => failures.push(`monthly add-ons: ${(e as Error).message}`));
    }
    await syncSubscriptionToZoho(sub.id).catch((e) => {
      // Only "not there yet" is worth Stripe resending; anything else needs a person, and a
      // webhook that keeps failing gets disabled by Stripe (taking the checkout backstop with it).
      if (e instanceof RetryLater) failures.push(`zoho: ${(e as Error).message}`);
      else console.error("[webhook] Zoho subscription write failed (not retried)", sub.id, e);
    });
    // An approved cancellation runs to the end of the paid period; when Stripe ends it, the member becomes Cancelled.
    if (event.type === "customer.subscription.deleted") {
      await onSubscriptionEnded(typeof sub.customer === "string" ? sub.customer : sub.customer.id);
    }
  }
  if (failures.length) {
    console.warn("[webhook]", event.type, event.id, failures.join("; "));
    return NextResponse.json({ received: true, retry: failures }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
