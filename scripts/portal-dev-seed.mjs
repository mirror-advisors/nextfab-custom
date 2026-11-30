// Test members for the member portal, with real Stripe TEST subscriptions.
//
//   node --env-file=.env.local scripts/portal-dev-seed.mjs
//
// Writes to Supabase when NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set,
// otherwise to the local store (.data/db.json). For the local store, STOP the dev server
// first: it keeps the file in memory and would overwrite these rows.
//
// Safe to re-run: members that already exist (by email) are skipped. Every Stripe object
// is tagged metadata.nf_seed = "portal-dev" so it can be found and removed later.
//
// Members (sign in at /portal/login with these emails; the code prints in the dev console):
//   maria.chen.portaldev@example.com   individual, failed renewal, 1 hold tag out (cancel blocked)
//   alex.kim.portaldev@example.com     individual, Annual + Adobe, healthy (try cancel / plan change)
//   devon.price.portaldev@example.com  group contact, Kensington Woodworks (dev), $0 group sub
//   priya.nair.portaldev@example.com   group member, same group (try "leave group")
//   sam.ortiz.portaldev@example.com    subtenant, no Stripe billing
//
// Remove everything it created (Stripe customers + subscriptions + open invoices, and the
// members, groups, requests and login codes):
//   node --env-file=.env.local scripts/portal-dev-seed.mjs --clean
// Paid test charges can't be deleted in Stripe, so they stay in reports' 90-day windows.
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";

const key = process.env.STRIPE_SECRET_KEY;
if (!key) throw new Error("STRIPE_SECRET_KEY is not set (run with --env-file=.env.local).");
if (!key.startsWith("sk_test_")) throw new Error("Refusing to run: this script only creates TEST-mode data.");
const stripe = new Stripe(key);
const TAG = { nf_seed: "portal-dev" };

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const sb = SB_URL && SB_KEY ? createClient(SB_URL, SB_KEY, { auth: { persistSession: false } }) : null;
const DB_FILE = path.join(process.cwd(), ".data", "db.json");

if (!sb) {
  const running = await fetch("http://localhost:3005/", { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
  if (running) throw new Error("The dev server is running on :3005. Stop it first: it would overwrite .data/db.json.");
}

// ---------- tiny store (Supabase or local JSON) ----------
let local = null;
async function loadLocal() {
  if (local) return local;
  try { local = JSON.parse(await fs.readFile(DB_FILE, "utf8")); }
  catch { throw new Error("No .data/db.json yet. Start the dev server once (it creates it), stop it, then run this."); }
  return local;
}
async function findOne(table, eq) {
  if (sb) {
    const { data, error } = await sb.from(table).select("*").match(eq).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }
  return ((await loadLocal())[table] ?? []).find((r) => Object.entries(eq).every(([k, v]) => r[k] === v)) ?? null;
}
async function insert(table, row) {
  if (sb) {
    const { data, error } = await sb.from(table).insert(row).select("*").single();
    if (error) throw new Error(`${table}: ${error.message}`);
    return data;
  }
  const d = await loadLocal();
  const r = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row };
  (d[table] ??= []).push(r);
  return r;
}
async function update(table, id, patch) {
  if (sb) {
    const { error } = await sb.from(table).update(patch).eq("id", id);
    if (error) throw new Error(`${table}: ${error.message}`);
    return;
  }
  const r = ((await loadLocal())[table] ?? []).find((x) => x.id === id);
  if (r) Object.assign(r, patch);
}
async function save() {
  if (!sb && local) await fs.writeFile(DB_FILE, JSON.stringify(local, null, 2));
}

// ---------- Stripe helpers ----------
const prices = new Map();
async function price(lookup) {
  if (!prices.size) {
    for await (const p of stripe.prices.list({ active: true, limit: 100 })) if (p.lookup_key) prices.set(p.lookup_key, p);
  }
  const p = prices.get(`nf_${lookup}`);
  if (!p) throw new Error(`No Stripe price with lookup key nf_${lookup}. Run scripts/stripe-seed.mjs first.`);
  return p.id;
}

async function customerFor(m) {
  const found = (await stripe.customers.list({ email: m.email, limit: 1 })).data[0];
  if (found) return found;
  return stripe.customers.create({ email: m.email, name: `${m.first_name} ${m.last_name}`, metadata: TAG });
}

async function subscribe(customer, lookups, card = "pm_card_visa") {
  const existing = await stripe.subscriptions.list({ customer: customer.id, status: "active", limit: 1 });
  if (existing.data.length) return existing.data[0];
  const pm = await stripe.paymentMethods.attach(card, { customer: customer.id });
  await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pm.id } });
  return stripe.subscriptions.create({
    customer: customer.id,
    items: await Promise.all(lookups.map(async (l) => ({ price: await price(l) }))),
    payment_behavior: "error_if_incomplete",
    metadata: TAG,
  });
}

/** Swap to a card that declines and try to collect one more month: leaves a failed, open invoice. */
async function failedRenewal(customer, sub) {
  const open = await stripe.invoices.list({ customer: customer.id, status: "open", limit: 1 });
  if (open.data.length) return;
  const bad = await stripe.paymentMethods.attach("pm_card_chargeCustomerFail", { customer: customer.id });
  await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: bad.id } });
  await stripe.subscriptions.update(sub.id, { default_payment_method: bad.id });
  const monthly = sub.items.data.reduce((s, i) => s + (i.price.unit_amount ?? 0) * (i.quantity ?? 1), 0);
  const inv = await stripe.invoices.create({ customer: customer.id, collection_method: "charge_automatically", auto_advance: false, metadata: TAG, description: "Membership renewal (test failed payment)" });
  await stripe.invoiceItems.create({ customer: customer.id, invoice: inv.id, amount: monthly, currency: "usd", description: "Membership + add-ons renewal", metadata: TAG });
  await stripe.invoices.finalizeInvoice(inv.id);
  await stripe.invoices.pay(inv.id).catch(() => {}); // declines by design
}

// ---------- --clean ----------
const SEED_GROUPS = ["KWW-DEV", "STUDIO4B-DEV"];
const isSeedEmail = (e) => typeof e === "string" && e.endsWith(".portaldev@example.com");

if (process.argv.includes("--clean")) {
  for await (const c of stripe.customers.search({ query: "metadata['nf_seed']:'portal-dev'", limit: 100 })) {
    for await (const inv of stripe.invoices.list({ customer: c.id, status: "open", limit: 100 })) await stripe.invoices.voidInvoice(inv.id);
    await stripe.customers.del(c.id); // also cancels its subscriptions
    console.log(`stripe  deleted ${c.id} ${c.email}`);
  }
  if (sb) {
    const { data: members } = await sb.from("members").select("id,email").like("email", "%.portaldev@example.com");
    const ids = (members ?? []).map((m) => m.id);
    if (ids.length) {
      await sb.from("member_requests").delete().in("member_id", ids);
      await sb.from("groups").update({ contact_member_id: null }).in("contact_member_id", ids);
      await sb.from("members").delete().in("id", ids);
    }
    await sb.from("portal_login_codes").delete().like("email", "%.portaldev@example.com");
    await sb.from("groups").delete().in("group_code", SEED_GROUPS);
    console.log(`supabase removed ${ids.length} members`);
  } else {
    const d = await loadLocal();
    const ids = new Set((d.members ?? []).filter((m) => isSeedEmail(m.email)).map((m) => m.id));
    const groupIds = new Set((d.groups ?? []).filter((g) => SEED_GROUPS.includes(g.group_code)).map((g) => g.id));
    d.members = (d.members ?? []).filter((m) => !ids.has(m.id));
    d.member_requests = (d.member_requests ?? []).filter((r) => !ids.has(r.member_id));
    d.portal_login_codes = (d.portal_login_codes ?? []).filter((r) => !isSeedEmail(r.email));
    d.groups = (d.groups ?? []).filter((g) => !groupIds.has(g.id));
    d.audit_log = (d.audit_log ?? []).filter((r) => !ids.has(r.member_id));
    await save();
    console.log(`local   removed ${ids.size} members`);
  }
  process.exit(0);
}

// ---------- data ----------
const monthsAgo = (n) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d.toISOString().slice(0, 10); };

async function group(name, code, isSubtenant) {
  return (await findOne("groups", { group_code: code })) ?? insert("groups", { name, group_code: code, is_subtenant: isSubtenant, seats: isSubtenant ? 1 : 10 });
}

const kensington = await group("Kensington Woodworks (dev)", "KWW-DEV", false);
const studio = await group("Studio 4B · Ortiz Ceramics (dev)", "STUDIO4B-DEV", true);

const people = [
  { first_name: "Maria", last_name: "Chen", email: "maria.chen.portaldev@example.com", mmid: "97412", membership_type: "Month-to-Month", start: monthsAgo(3), hold_tags_out: 1,
    phone: "(215) 555-0142", address_line1: "1820 N American St", city: "Philadelphia", state: "PA", postal_code: "19122", ec_first_name: "Leo", ec_last_name: "Chen", ec_phone: "(215) 555-0199",
    stripe: ["plan_month_to_month", "addon_credits", "addon_adobe"], fail: true },
  { first_name: "Alex", last_name: "Kim", email: "alex.kim.portaldev@example.com", mmid: "97413", membership_type: "Annual Contract", start: monthsAgo(1), hold_tags_out: 0,
    phone: "(215) 555-0177", address_line1: "500 S Broad St", city: "Philadelphia", state: "PA", postal_code: "19146",
    stripe: ["plan_annual", "addon_adobe"] },
  { first_name: "Devon", last_name: "Price", email: "devon.price.portaldev@example.com", mmid: "97088", membership_type: "Group", start: monthsAgo(6), group: kensington, contact: true, access24_status: "Approved",
    phone: "(267) 555-0110", stripe: ["group_membership"] },
  { first_name: "Priya", last_name: "Nair", email: "priya.nair.portaldev@example.com", mmid: "97089", membership_type: "Group", start: monthsAgo(6), group: kensington,
    phone: "(267) 555-0111", stripe: ["group_membership"] },
  { first_name: "Sam", last_name: "Ortiz", email: "sam.ortiz.portaldev@example.com", mmid: "97350", membership_type: "Subtenant", start: monthsAgo(8), group: studio, access24_status: "Approved",
    phone: "(215) 555-0163" },
];

for (const p of people) {
  if (await findOne("members", { email: p.email })) { console.log(`skip   ${p.email} (already exists)`); continue; }
  let customerId = null;
  if (p.stripe) {
    const customer = await customerFor(p);
    const sub = await subscribe(customer, p.stripe);
    if (p.fail) await failedRenewal(customer, sub);
    customerId = customer.id;
  }
  const fields = { ...p };
  for (const k of ["stripe", "fail", "start", "group", "contact"]) delete fields[k];
  const { start, group: g, contact } = p;
  const row = await insert("members", {
    ...fields, membership_status: "Active", membership_start_date: start, group_id: g?.id ?? null, stripe_customer_id: customerId,
  });
  if (contact && g) await update("groups", g.id, { contact_member_id: row.id });
  console.log(`added  ${p.email}${customerId ? `  ${customerId}` : ""}`);
}
await save();
console.log(`\nDone (${sb ? "Supabase" : ".data/db.json"}). Start the dev server and sign in at /portal/login.`);
