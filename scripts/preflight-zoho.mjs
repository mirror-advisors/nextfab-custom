#!/usr/bin/env node
// Read-only go-live check: does a Zoho org have every field, and every picklist option, the app
// writes? Compares a target org (production) with a reference org the app is known to work
// against (the sandbox). Never writes. Field names and values are read from the app's source, so
// the check stays in step with the code.
//
//   node scripts/preflight-zoho.mjs --target .env.zoho-prod-readonly --reference .env.local
//
// Each env file needs ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN (and optionally
// ZOHO_ACCOUNTS_URL, ZOHO_API_DOMAIN). The token needs ZohoCRM.settings.fields.READ.
import fs from "node:fs";
import path from "node:path";

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const src = (f) => fs.readFileSync(path.join(root, f), "utf8");
const loadEnv = (p) => Object.fromEntries(fs.readFileSync(p, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));

async function connect(file) {
  const env = loadEnv(file);
  const acc = env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com";
  const tok = await fetch(`${acc}/oauth/v2/token`, { method: "POST", body: new URLSearchParams({ refresh_token: env.ZOHO_REFRESH_TOKEN, client_id: env.ZOHO_CLIENT_ID, client_secret: env.ZOHO_CLIENT_SECRET, grant_type: "refresh_token" }) }).then((r) => r.json());
  if (!tok.access_token) throw new Error(`${file}: no access token (${tok.error ?? "unknown"})`);
  const api = env.ZOHO_API_DOMAIN || tok.api_domain;
  const H = { Authorization: `Zoho-oauthtoken ${tok.access_token}` };
  const cache = new Map();
  return {
    label: api.includes("sandbox") ? "sandbox" : "production",
    async fields(module) {
      if (!cache.has(module)) {
        const r = await fetch(`${api}/crm/v8/settings/fields?module=${module}`, { headers: H }).then((r) => r.json());
        cache.set(module, new Map((r.fields ?? []).map((f) => [f.api_name, f])));
      }
      return cache.get(module);
    },
  };
}

// ---- what the app writes, read from its source ----
const sync = src("src/lib/zoho-sync.ts"), subs = src("src/lib/zoho-subscriptions.ts");
// A const's literal: one line (`= { ... };`) or several (closed by `};` / `];` at the line start).
const block = (name) => {
  const one = sync.match(new RegExp(`const ${name}[^=\\n]*=\\s*([\\[{][^\\n]*[\\]}]);\\n`));
  if (one) return one[1];
  const m = sync.match(new RegExp(`const ${name}[^=]*=\\s*([\\[{][\\s\\S]*?\\n[\\]}]);`));
  return m ? m[1] : "";
};
const zohoNames = (s) => [...s.matchAll(/zoho: "([A-Za-z0-9_]+)"([^}]*)/g)].filter((m) => !/pullOnly: true/.test(m[2])).map((m) => m[1]);
const values = (s) => [...s.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]);
const details = sync.slice(sync.indexOf("export async function pushSignupDetails"), sync.indexOf("// ---------- catch-up"));

const WRITES = {
  Contacts: [...zohoNames(block("MEMBER_FIELDS")), "Account_Name", "App_Record_ID", ...[...details.matchAll(/rec\.([A-Za-z_]+)\s*=/g)].map((m) => m[1]), "Member_Number_PKID", "MM3_ID", "Login_Username"],
  Leads: [...zohoNames(block("LEAD_FIELDS")), "App_Record_ID"],
  Accounts: [...zohoNames(block("GROUP_FIELDS")), "Billing_Contact", "App_Record_ID"],
  Subscriptions: [...subs.matchAll(/^\s{4}([A-Z][A-Za-z_]+):/gm)].map((m) => m[1]),
  Products: ["Product_Name", "Product_Status", "Stripe_Product_ID"],
};
// Picklist values the app sends (module.field → values).
const SENDS = {
  "Contacts.MembersType": values(block("PLAN_TO_ZOHO")),
  "Contacts.Hour_Access_Status": values(block("A24_TO_ZOHO")),
  "Contacts.Apply_for_discounted_membership": values(block("DISCOUNT_TO_ZOHO")),
  "Contacts.Lead_Source": [...(sync.match(/CONTACT_SOURCES_ZOHO = new Set\(\[([^\]]+)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]),
  "Contacts.Stage": [...details.matchAll(/rec\.Stage = "([^"]+)"/g)].map((m) => m[1]),
  "Contacts.Payment_Method": [...details.matchAll(/rec\.Payment_Method = (?:[^;]*?)"([^"]+)"/g)].map((m) => m[1]).concat([...details.matchAll(/: "(Added|Not Added)"/g)].map((m) => m[1])),
  "Contacts.Course": [...details.matchAll(/rec\.Course = "([^"]+)"/g)].map((m) => m[1]),
  // The app's lead types and sources (picklists.ts), mapped as the sync maps them. Sources Zoho
  // doesn't know are left blank by the sync on purpose, so only those it would send are checked.
  "Leads.Lead_Type": (() => {
    const map = Object.fromEntries([...block("LEAD_TYPE_OLD").matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
    const types = [...(src("src/lib/picklists.ts").match(/LEAD_TYPES = \[([\s\S]*?)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    return types.map((t) => map[t] ?? t);
  })(),
  "Leads.Lead_Source": [...(sync.match(/LEAD_SOURCES_ZOHO = new Set\(\[([^\]]+)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]),
  "Accounts.Account_Type": [...block("GROUP_FIELDS").matchAll(/"([A-Za-z ]+)" :/g)].map((m) => m[1]).concat(["Subtenant"]),
  "Subscriptions.Status": values(subs.match(/const STATUS[^=]*=\s*({[\s\S]*?});/)?.[1] ?? ""),
};
for (const k of Object.keys(WRITES)) WRITES[k] = [...new Set(WRITES[k])];
for (const k of Object.keys(SENDS)) SENDS[k] = [...new Set(SENDS[k])];

// ---- compare ----
const target = await connect(arg("target", ".env.zoho-prod-readonly"));
const ref = await connect(arg("reference", ".env.local"));
const problems = [], notes = [];
// Zoho's picklists here take any text and store it as sent: only the visible label selects the
// option. An internal value (actual_value) is stored as a stray value. Checked in the sandbox.
const opts = (f) => new Set((f?.pick_list_values ?? []).map((v) => v.display_value).filter(Boolean));

for (const [module, names] of Object.entries(WRITES)) {
  const [t, r] = [await target.fields(module), await ref.fields(module)];
  if (!t.size) { problems.push(`${module}: module not readable in ${target.label}`); continue; }
  for (const name of names) {
    const tf = t.get(name), rf = r.get(name);
    if (!tf) { problems.push(`${module}.${name}: missing in ${target.label}${rf ? "" : ` (also missing in ${ref.label})`}`); continue; }
    if (rf && tf.data_type !== rf.data_type) problems.push(`${module}.${name}: type ${tf.data_type} in ${target.label}, ${rf.data_type} in ${ref.label}`);
    if (tf.read_only) notes.push(`${module}.${name}: read-only in ${target.label}`);
    if (tf.data_type === "picklist" && rf?.data_type === "picklist") {
      const missing = [...opts(rf)].filter((v) => !opts(tf).has(v));
      if (missing.length) notes.push(`${module}.${name}: ${ref.label} has options ${target.label} lacks: ${missing.join(" / ")}`);
    }
  }
}
for (const [key, vals] of Object.entries(SENDS)) {
  const [module, name] = key.split(".");
  const tf = (await target.fields(module)).get(name);
  if (!tf || tf.data_type !== "picklist") continue;
  const missing = vals.filter((v) => !opts(tf).has(v));
  if (missing.length) problems.push(`${key}: the app sends ${missing.map((v) => `"${v}"`).join(", ")}, not an option in ${target.label}`);
}
const subsStripe = (await target.fields("Subscriptions")).get("Stripe_ID");
if (subsStripe && !subsStripe.unique?.casesensitive && !subsStripe.unique) notes.push("Subscriptions.Stripe_ID isn't marked unique (the app upserts on it)");

const checked = Object.values(WRITES).flat().length, picks = Object.values(SENDS).flat().length;
console.log(`Checked ${checked} fields in ${Object.keys(WRITES).length} modules and ${picks} picklist values, ${target.label} against ${ref.label}.`);
console.log(problems.length ? `\nPROBLEMS (${problems.length}):\n- ${problems.join("\n- ")}` : "\nNo problems.");
if (notes.length) console.log(`\nNotes (${notes.length}):\n- ${notes.join("\n- ")}`);
process.exitCode = problems.length ? 1 : 0;
