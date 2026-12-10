// Writes Stripe subscriptions into Zoho's Subscriptions module, the job the old MM3-Zoho bridge
// does today. Zoho derives each member's Membership Status (and Membership Type) from these
// records with its own workflow rules, so the shape must match what those rules read:
//   - one record per Stripe subscription: Stripe_ID (the sub_ ID) is unique in Zoho;
//   - Product: a lookup to Zoho's Product with the same Stripe_Product_ID. Zoho only counts
//     records whose Product name contains "Membership", so we never write one without it;
//   - Status: Zoho's picklist labels (Active, Trialing, Past Due, ...);
//   - Members_Name: the Contact whose Stripe_ID is the subscription's customer.
// Written with trigger ["workflow"] so those rules run (the default for our writes is none).
//
// ZOHO_SUBSCRIPTIONS:
//   unset  off
//   app    only subscriptions from this app's sign-ups (metadata signup_id or member_id), while
//          the bridge still writes everything else
//   all    every subscription, once the bridge's five customer.subscription.* events are off
import "server-only";
import Stripe from "stripe";
import { stripe } from "./integration";
import { isMembershipItem } from "./member-subs";
import { db } from "./store";
import * as zoho from "./zoho";
import { pushRow, syncEnabled } from "./zoho-sync";

type Mode = "app" | "all";
export function subsMode(): Mode | null {
  const v = process.env.ZOHO_SUBSCRIPTIONS;
  return (v === "app" || v === "all") && zoho.zohoConfigured() ? v : null;
}

/** Stripe status → the label Zoho stores (checked in the sandbox: labels round-trip as-is). */
const STATUS: Record<Stripe.Subscription.Status, string> = {
  active: "Active", trialing: "Trialing", past_due: "Past Due", unpaid: "Unpaid", canceled: "Cancelled",
  paused: "Paused", incomplete: "Incomplete", incomplete_expired: "Expired",
};

/** Not written yet, but worth retrying (the Stripe webhook returns 500 so Stripe resends). */
export class RetryLater extends Error {}

// Zoho Product by Stripe product ID, cached: there are a few hundred and they rarely change.
const products = new Map<string, { id: string; name: string; at: number }>();
async function zohoProduct(stripeProductId: string) {
  const hit = products.get(stripeProductId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit;
  const { data } = await zoho.coql(
    `select id, Product_Name, Product_Status from Products where Stripe_Product_ID = ${zoho.coqlValue(stripeProductId)} limit 10`,
  );
  // Archived duplicates exist (e.g. "Month-to-month" next to "Month-to-Month"): prefer a live one.
  const best = data.find((p) => p.Product_Status !== "Archived") ?? data[0];
  const out = best ? { id: String(best.id), name: String(best.Product_Name ?? ""), at: Date.now() } : null;
  if (out) products.set(stripeProductId, out);
  return out;
}

/** The Zoho Contact for a Stripe customer: by Contacts.Stripe_ID, else the app member's sync link. */
async function zohoContact(customerId: string): Promise<string | null> {
  const { data } = await zoho.coql(`select id from Contacts where Stripe_ID = ${zoho.coqlValue(customerId)} limit 2`);
  if (data[0]?.id) return String(data[0].id);
  const member = await db.findOne("members", { stripe_customer_id: customerId });
  if (!member || !syncEnabled()) return null;
  const pushed = await pushRow("members", member.id); // links (or creates) the Contact, with Stripe_ID
  return pushed.ok ? pushed.zohoId ?? null : null;
}

const inScope = (sub: Stripe.Subscription, mode: Mode) =>
  mode === "all" || Boolean(sub.metadata.signup_id || sub.metadata.member_id);

/**
 * Create or update the Zoho record for one Stripe subscription. Reads the subscription from
 * Stripe (never the webhook payload), so events arriving out of order still write the latest
 * state. Throws RetryLater when a needed record isn't there yet.
 */
export async function syncSubscriptionToZoho(subscriptionId: string): Promise<{ skipped?: string; id?: string }> {
  const mode = subsMode();
  if (!mode || !stripe) return { skipped: "off" };
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  if (!inScope(sub, mode)) return { skipped: "not an app subscription" };
  const items = sub.items.data;
  if (!items.length) return { skipped: "no items" };

  // The membership item if there is one (that's what Zoho's status rules look at), else the first.
  let item = items[0];
  for (const i of items) if (await isMembershipItem(i)) { item = i; break; }
  const productId = typeof item.price.product === "string" ? item.price.product : item.price.product.id;
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;

  const [product, contactId] = await Promise.all([zohoProduct(productId), zohoContact(customerId)]);
  if (!product) throw new RetryLater(`No Zoho Product with Stripe_Product_ID ${productId}`);
  if (!contactId) throw new RetryLater(`No Zoho Contact with Stripe_ID ${customerId} yet`);

  const record: zoho.ZohoRecord = {
    Name: product.name,
    Members_Name: { id: contactId },
    Product: { id: product.id },
    Status: STATUS[sub.status] ?? "Incomplete",
    Quantity: item.quantity ?? 1,
    Stripe_ID: sub.id,
    Stripe_Subscription_Item_ID: item.id,
    Stripe_Price_ID: item.price.id,
  };
  const [res] = await zoho.upsertRecords("Subscriptions", [record], ["Stripe_ID"], { trigger: ["workflow"] });
  if (!res.ok) {
    // e.g. MULTIPLE_OR_MULTI_ERRORS for the few old subscriptions Zoho holds twice: needs a person.
    throw new Error(`Zoho Subscriptions upsert for ${sub.id}: ${res.code} ${res.message}${res.details ? ` ${JSON.stringify(res.details)}` : ""}`.slice(0, 500));
  }
  return { id: res.id };
}
