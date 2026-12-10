// Sandbox only: create a Zoho Product for each product in the app's Stripe TEST catalog, so the
// Subscription writer (src/lib/zoho-subscriptions.ts) can link test subscriptions. A Zoho sandbox
// is a config-only copy with no Products; production already has NextFab's real ones.
//
//   node --env-file=.env.local scripts/zoho-sandbox-products.mjs
//
// Refuses to run against a live Zoho org or a live Stripe key. Safe to re-run (skips existing).
import Stripe from "stripe";
import catalog from "../src/lib/stripe-catalog.json" with { type: "json" };

const { ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, STRIPE_SECRET_KEY } = process.env;
if (!STRIPE_SECRET_KEY?.startsWith("sk_test")) throw new Error("Needs a Stripe TEST key (sk_test_...).");
const accounts = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").replace(/\/+$/, "");
const tok = await fetch(`${accounts}/oauth/v2/token`, {
  method: "POST",
  body: new URLSearchParams({ refresh_token: ZOHO_REFRESH_TOKEN, client_id: ZOHO_CLIENT_ID, client_secret: ZOHO_CLIENT_SECRET, grant_type: "refresh_token" }),
}).then((r) => r.json());
if (!tok.access_token) throw new Error(`Zoho token refresh failed: ${tok.error}`);
const api = (process.env.ZOHO_API_DOMAIN || tok.api_domain).replace(/\/+$/, "");
if (!api.includes("sandbox")) throw new Error(`Refusing: ${api} is not a Zoho sandbox.`);
const H = { Authorization: `Zoho-oauthtoken ${tok.access_token}`, "Content-Type": "application/json" };

const stripe = new Stripe(STRIPE_SECRET_KEY);
const keys = Object.keys(catalog.prices).map((k) => `nf_${k}`);
const products = new Map();
for (let i = 0; i < keys.length; i += 10) {
  const res = await stripe.prices.list({ lookup_keys: keys.slice(i, i + 10), active: true, limit: 10, expand: ["data.product"] });
  for (const p of res.data) products.set(p.product.id, p.product.name);
}

const existing = await fetch(`${api}/crm/v8/coql`, { method: "POST", headers: H, body: JSON.stringify({ select_query: "select Stripe_Product_ID from Products where Stripe_Product_ID is not null limit 200" }) })
  .then(async (r) => (r.status === 204 ? [] : (await r.json()).data ?? []));
const have = new Set(existing.map((p) => p.Stripe_Product_ID));
const todo = [...products].filter(([id]) => !have.has(id)).map(([id, name]) => ({ Product_Name: name, Stripe_Product_ID: id, Product_Status: "Active" }));
if (!todo.length) { console.log(`All ${products.size} products already in the sandbox.`); process.exit(0); }
const res = await fetch(`${api}/crm/v8/Products`, { method: "POST", headers: H, body: JSON.stringify({ data: todo, trigger: [] }) }).then((r) => r.json());
res.data.forEach((r, i) => console.log(`${r.status === "success" ? "created" : `FAILED ${r.code}`}: ${todo[i].Product_Name}`));
