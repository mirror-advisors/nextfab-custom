// One-time copy of Zoho records into the app (no writes to Zoho). Each row is linked to its
// Zoho record, so the sync updates that record later instead of creating a duplicate. Used to try
// the staff console on real data, and as the go-live backfill. Safe to run again: existing
// rows are found by email (members, leads) or Group ID (groups) and left as they are.
//
// Reads with COQL in pages of 2,000, ordered by Created_Time. Groups first, so members can be
// placed in their group. Writes are raw (no audit, no push back to Zoho).
import "server-only";
import { db, DuplicateError, normEmail } from "./store";
import * as zoho from "./zoho";
import { existingFields, fromZoho, linkImported, SELECT, STATUS_FROM_ZOHO } from "./zoho-sync";

type Counts = { read: number; inserted: number; existing: number; failed: number };
const PAGE = 2000;

/** Run `fn` over `items`, `n` at a time. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function* pages(module: string, fields: string[], where = "id is not null") {
  for (let offset = 0; ; offset += PAGE) {
    const { data, more } = await zoho.coql(`select ${fields.join(", ")} from ${module} where ${where} order by Created_Time asc limit ${offset}, ${PAGE}`);
    if (data.length) yield data;
    if (!more || !data.length) return;
  }
}

/** Counts only: what an import would read. */
export async function importPreview() {
  const out: Record<string, number> = {};
  for (const [label, q] of [
    ["members", "select COUNT(id) from Contacts where id is not null"],
    ["leads", "select COUNT(id) from Leads where id is not null"],
    ["groups", "select COUNT(id) from Accounts where id is not null"],
  ] as const) {
    const { data } = await zoho.coql(q);
    out[label] = Number(data[0]?.["COUNT(id)"] ?? 0);
  }
  return out;
}

export async function importFromZoho(opts: { members?: boolean; leads?: boolean; groups?: boolean; log?: (s: string) => void } = {}) {
  const log = opts.log ?? (() => {});
  const groupIds = new Map<string, string>(); // Zoho account id → app group id
  const report: Record<string, Counts> = {};
  const resolve = async (t: string, zid: string) => (t === "groups" ? groupIds.get(zid) ?? null : null);

  if (opts.groups !== false) {
    const c: Counts = (report.groups = { read: 0, inserted: 0, existing: 0, failed: 0 });
    // Every Group Account (Space, Subtenant, Partnership, Other, ...): members join any of them by Group ID.
    for await (const page of pages("Accounts", await existingFields("Accounts", [...SELECT.groups, "Created_Time"]))) {
      for (const rec of page) {
        c.read++;
        const oldCode = `Z${String(rec.id).slice(-6)}`; // what earlier imports used
        const code = String(rec.Group_Id ?? "").trim() || oldCode;
        try {
          const existing = (await db.findOne("groups", { group_code: code })) ?? (code !== oldCode ? await db.findOne("groups", { group_code: oldCode }) : null);
          if (existing) {
            if (existing.group_code !== code) await db.rawUpdate("groups", existing.id, { group_code: code });
            groupIds.set(String(rec.id), existing.id); await linkImported("groups", existing.id, String(rec.id)); c.existing++; continue;
          }
          const data = await fromZoho("groups", rec, resolve);
          const row = await db.rawInsert("groups", { ...data, group_code: code });
          groupIds.set(String(rec.id), row.id);
          await linkImported("groups", row.id, String(rec.id));
          c.inserted++;
        } catch (e) { c.failed++; log(`group ${rec.id}: ${(e as Error).message}`); }
      }
      log(`groups: ${JSON.stringify(c)}`);
    }
  }

  for (const [table, module, on] of [["members", "Contacts", opts.members], ["leads", "Leads", opts.leads]] as const) {
    if (on === false) continue;
    const c: Counts = (report[table] = { read: 0, inserted: 0, existing: 0, failed: 0 });
    const fields = await existingFields(module, [...new Set([...SELECT[table], "Created_Time"])]);
    for await (const page of pages(module, fields)) {
      await pool(page, 8, async (rec) => {
        c.read++;
        try {
          const email = normEmail(rec.Email);
          const data = await fromZoho(table, rec, resolve);
          if (!data.first_name) data.first_name = "(no name)";
          const byEmail = email ? await db.findOne(table, { email }) : null;
          if (byEmail) { await linkImported(table, byEmail.id, String(rec.id)); c.existing++; return; }
          if (!email) {
            // No email to match on: name (+ MM3 ID for members). Empty values are left out, as eq can't match NULL.
            const eq = Object.fromEntries(Object.entries({ first_name: data.first_name, last_name: data.last_name, mmid: table === "members" ? data.mmid : null }).filter(([, v]) => v));
            const byName = await db.findOne(table, eq);
            if (byName) { await linkImported(table, byName.id, String(rec.id)); c.existing++; return; }
          }
          if (table === "members") data.membership_status = STATUS_FROM_ZOHO[String(rec.Membership_Status ?? "")] ?? "Inactive";
          const row = await db.rawInsert(table, data);
          await linkImported(table, row.id, String(rec.id));
          c.inserted++;
        } catch (e) {
          if (e instanceof DuplicateError) c.existing++;
          else { c.failed++; log(`${table} ${rec.id}: ${(e as Error).message}`); }
        }
      });
      log(`${table}: ${JSON.stringify(c)}`);
    }
  }
  return report;
}
