// Seeds Stripe TEST mode with NextFab's products, prices, coupons and promotion codes.
// Safe to run more than once: anything that already exists is left alone.
//   node --env-file=.env.local scripts/stripe-seed.mjs
import Stripe from "stripe";
import { readFileSync } from "node:fs";

const key = process.env.STRIPE_SECRET_KEY;
if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
if (!key.startsWith("sk_test_")) throw new Error("Refusing to seed: this script only runs against a test-mode key");

const stripe = new Stripe(key);
const catalog = JSON.parse(readFileSync(new URL("../src/lib/stripe-catalog.json", import.meta.url), "utf8"));

for (const [k, p] of Object.entries(catalog.prices)) {
  const lookup = `nf_${k}`;
  const found = await stripe.prices.list({ lookup_keys: [lookup], limit: 1 });
  if (found.data[0]) { console.log(`price  ${lookup.padEnd(28)} exists`); continue; }
  const product = await stripe.products.create({ name: p.name, metadata: { nf_key: k } });
  await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: p.amount,
    lookup_key: lookup,
    metadata: { nf_key: k },
    ...(p.interval && { recurring: { interval: p.interval, interval_count: p.interval_count ?? 1 } }),
  });
  console.log(`price  ${lookup.padEnd(28)} created`);
}

for (const c of catalog.coupons) {
  let exists = true;
  try { await stripe.coupons.retrieve(c.id); } catch { exists = false; }
  if (!exists) {
    await stripe.coupons.create({
      id: c.id, name: c.name, duration: c.duration,
      ...(c.duration_in_months && { duration_in_months: c.duration_in_months }),
      ...(c.amount_off ? { amount_off: c.amount_off, currency: "usd" } : { percent_off: c.percent_off }),
    });
  }
  const promos = await stripe.promotionCodes.list({ code: c.id, limit: 1 });
  if (!promos.data[0]) await stripe.promotionCodes.create({ promotion: { type: "coupon", coupon: c.id }, code: c.id });
  console.log(`coupon ${c.id.padEnd(28)} ${exists ? "exists" : "created"} (+ promotion code)`);
}
