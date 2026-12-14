// Copies Zoho groups, members and leads into the app's database (src/lib/zoho-import.ts).
// Reads Zoho only; writes only the app database. Safe to re-run: existing rows are skipped.
//
//   node --env-file=<db env> --env-file=<zoho env> scripts/zoho-import.mjs --preview   # counts only
//   node --env-file=<db env> --env-file=<zoho env> scripts/zoho-import.mjs             # import
//
// The db env needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; the zoho env the
// usual ZOHO_* settings. Leave ZOHO_ALLOW_LIVE_WRITES unset: the import never writes to Zoho.
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const jiti = createJiti(import.meta.url, {
  alias: { "server-only": path.join(root, "node_modules/server-only/empty.js"), "@": path.join(root, "src") },
});

if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the target database).");
  process.exit(1);
}
const { importFromZoho, importPreview } = await jiti.import(path.join(root, "src/lib/zoho-import.ts"));
const zoho = await jiti.import(path.join(root, "src/lib/zoho.ts"));
console.log(`Zoho: ${(await zoho.isSandbox()) ? "sandbox" : "PRODUCTION (read only)"}; database: ${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host}`);

if (process.argv.includes("--preview")) {
  console.log(await importPreview());
} else {
  const report = await importFromZoho({ log: (s) => console.log(s) });
  console.log(JSON.stringify(report, null, 2));
}
