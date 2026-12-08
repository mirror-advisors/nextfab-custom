// Read-only: lists NextFab's Zoho CRM modules and saves each module's fields (API name,
// label, type, picklist values) so docs/zoho-field-map.md can be filled in with real names.
// Safe to run against the live org: it only reads settings, never records.
//
//   node --env-file=.env.local scripts/zoho-fields.mjs                 # Leads, Contacts, Accounts
//   node --env-file=.env.local scripts/zoho-fields.mjs Leads Contacts Members_Agreements
//
// Writes .data/zoho-fields/<Module>.csv (git-ignored) and prints the module list.
// Needs scopes ZohoCRM.settings.modules.READ and ZohoCRM.settings.fields.READ.
import { mkdir, writeFile } from "node:fs/promises";

const { ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN } = process.env;
if (!ZOHO_CLIENT_ID || !ZOHO_CLIENT_SECRET || !ZOHO_REFRESH_TOKEN) {
  throw new Error("Set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET and ZOHO_REFRESH_TOKEN (use --env-file=.env.local).");
}
const accounts = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").replace(/\/+$/, "");

const tokenRes = await fetch(`${accounts}/oauth/v2/token`, {
  method: "POST",
  body: new URLSearchParams({ refresh_token: ZOHO_REFRESH_TOKEN, client_id: ZOHO_CLIENT_ID, client_secret: ZOHO_CLIENT_SECRET, grant_type: "refresh_token" }),
});
const tok = await tokenRes.json();
if (!tok.access_token) throw new Error(`Token refresh failed: ${tok.error ?? tokenRes.status}`);
const api = (process.env.ZOHO_API_DOMAIN || tok.api_domain).replace(/\/+$/, "");
console.log(`Org API: ${api}${api.includes("sandbox") ? " (sandbox)" : " (LIVE org, read-only calls)"}`);

async function get(path) {
  const res = await fetch(`${api}/crm/v8${path}`, { headers: { Authorization: `Zoho-oauthtoken ${tok.access_token}` } });
  if (res.status === 204) return {};
  const json = await res.json();
  if (!res.ok) throw new Error(`${path}: ${json.code ?? res.status} ${json.message ?? ""}`);
  return json;
}

const { modules = [] } = await get("/settings/modules");
console.log("\nModules (API name → label):");
for (const m of modules.filter((m) => m.api_supported)) console.log(`  ${m.api_name.padEnd(28)} ${m.plural_label}`);

const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ["Leads", "Contacts", "Accounts"];
await mkdir(".data/zoho-fields", { recursive: true });
for (const mod of wanted) {
  const { fields = [] } = await get(`/settings/fields?module=${encodeURIComponent(mod)}`);
  const rows = [["api_name", "label", "data_type", "custom", "length", "lookup_module", "picklist_values"]];
  for (const f of fields) {
    rows.push([
      f.api_name, f.display_label ?? f.field_label, f.data_type, f.custom_field ? "yes" : "", f.length ?? "",
      f.lookup?.module?.api_name ?? "", (f.pick_list_values ?? []).map((p) => p.actual_value).join(" | "),
    ]);
  }
  const file = `.data/zoho-fields/${mod}.csv`;
  await writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
  console.log(`\n${mod}: ${fields.length} fields → ${file}`);
}
