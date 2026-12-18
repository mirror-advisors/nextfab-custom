// Two-way sync between the app's members / leads / groups and Zoho CRM (Contacts / Leads /
// Accounts). Off unless ZOHO_SYNC=1 (and the ZOHO_* credentials are set), so merging this
// changes nothing until it's switched on.
//
// App → Zoho: the store calls queueZohoPush after every staff or sign-up save. The push runs
//   after the response (next/server `after`), sends only the fields that changed, never sends
//   empty values, and never sends fields Zoho owns (MM3, NFAS, SSS score, membership status).
// Zoho → app: the webhook (/api/zoho/webhook) and the catch-up (/api/zoho/sync) read the record
//   from Zoho and write the app's copy with rawInsert/rawUpdate, which don't call the push, so
//   nothing echoes back.
// Bookkeeping lives in zoho_links / zoho_state (migration 0011), never on the app's own rows, so
// app saves keep working even if that migration hasn't run.
import "server-only";
import { db, DuplicateError, normEmail, readStoredFile, type Row, type Table } from "./store";
import { agreementUrl } from "./agreement-link";
import { agreementFileName, agreementPdf } from "./agreement-pdf";
import * as zoho from "./zoho";
import { ensureMm3Member, mm3Attempted, mm3Enabled, waitForMm3 } from "./mm3";

export type SyncTable = "members" | "leads" | "groups";
export const SYNCED: SyncTable[] = ["members", "leads", "groups"];
const MODULE: Record<SyncTable, string> = { members: "Contacts", leads: "Leads", groups: "Accounts" };
const TABLE_OF: Record<string, SyncTable> = { Contacts: "members", Leads: "leads", Accounts: "groups" };

export const syncEnabled = () => process.env.ZOHO_SYNC === "1" && zoho.zohoConfigured();

/** One line for the staff console sidebar. From env only (no network call): which Zoho org, and whether sync is on. */
export function zohoLabel(): string {
  if (!zoho.zohoConfigured()) return "not connected";
  const org = (process.env.ZOHO_API_DOMAIN ?? "").includes("sandbox") ? "sandbox" : "live CRM";
  return `${org} · sync ${syncEnabled() ? "on" : "off"}`;
}
export const isSynced = (t: string): t is SyncTable => (SYNCED as string[]).includes(t);

// ---------- value mapping ----------
// Zoho stores picklist *labels* (what production data holds, e.g. "Active (Policy Holder)").
const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
const COUNTRY: Record<string, string> = { us: "United States", usa: "United States", "united states": "United States", "united states of america": "United States" };

/** App plan label → Zoho Membership Type. Group members are "Collaborator" in Zoho (decided 2026-12-08). */
const PLAN_TO_ZOHO: Record<string, string> = {
  "Month-to-Month": "Month-to-Month", "Annual Contract": "Annual", "Six-Month Bundle": "Six Month",
  "Discounted Month-to-Month": "Discounted Month-to-Month", "Discounted Annual Contract": "Discounted Annual",
  "Maker Series": "Maker Series", "Subtenant": "Subtenant", Group: "Collaborator",
};
// Not a plain reverse: "Collaborator" is also used for members who aren't in a group, so it only
// becomes the app's "Group" plan for members linked to a group account (see fromZoho).
const PLAN_FROM_ZOHO = Object.fromEntries(Object.entries(PLAN_TO_ZOHO).filter(([a]) => a !== "Group").map(([a, z]) => [z, a]));

/** 24-hour access: app workflow stage ↔ Zoho status. Zoho's other values have no app stage. */
const A24_TO_ZOHO: Record<string, string> = { Requested: "Application Received", "In Onboarding": "In Progress", Approved: "Active (Policy Holder)", Denied: "Denied" };
const A24_FROM_ZOHO: Record<string, string> = {
  "Application Received": "Requested", "Under Review": "In Onboarding", "In Progress": "In Onboarding",
  "Active (Policy Holder)": "Approved", "Active (Partnership)": "Approved", "Active (Collaborator)": "Approved", Approved: "Approved",
  Denied: "Denied", Cancelled: "Not Requested",
};

/**
 * Zoho's membership status (derived there from Subscriptions) → the app's status, used only
 * when a member first arrives from Zoho. After that the app manages its own status.
 */
export const STATUS_FROM_ZOHO: Record<string, string> = {
  Active: "Active", Trialing: "Active", "Past Due": "Unpaid", Unpaid: "Unpaid",
  Cancelled: "Cancelled", Expired: "Cancelled", Ended: "Cancelled",
};

// Zoho's picklists take any text and store it as sent; only the option's visible label selects
// it (an internal value like "Group" is stored as a stray value). So the app sends labels, which
// are production's: the app's lead types are those labels. Older names (the app's before, and
// internal values earlier versions sent) are mapped on the way out and on the way in.
const LEAD_TYPE_OLD: Record<string, string> = {
  "Annual Contract Membership": "Annual Membership", "Discounted Annual Contract Membership": "Discounted Annual Membership",
  Group: "Group Membership", Member: "Month-to-Month Membership",
};

// Lead sources: Zoho's labels for the app's sources (the same in production and the sandbox).
// A source Zoho has no label for ("Phone Call", "Membership Sign-Up Form") stays app-only.
const LEAD_SOURCES_ZOHO = new Set(["Contact Us Form", "Space Inquiry Form", "Feedback Form", "Visited a Member", "Member Referral",
  "Artisan Accelerator Application", "Event Registration", "Event Attendance", "Eventbrite", "Instagram", "Facebook", "X (Twitter)",
  "Other Social Media", "Google", "Organic Search (Google/Bing SEO)", "Newsletters", "Chatbot", "Google AdWords", "Gift Card"]);
const SOURCE_TO_ZOHO: Record<string, string> = { Twitter: "X (Twitter)", "Paid Search (Google Ads)": "Google" };
// Back to the app's names; also the internal values earlier versions sent.
const SOURCE_FROM_ZOHO: Record<string, string> = {
  "X (Twitter)": "Twitter", Google: "Paid Search (Google Ads)", Newsletter: "Newsletters", Referral: "Member Referral", "Gravity Form": "Contact Us Form",
};
const CONTACT_SOURCES_ZOHO = new Set(["Chat", "Facebook", "Google", "Meta", "Eventbrite", "Newsletters", "Chatbot", "Gravity Form", "Staff", "Member", "Google AdWords", "Twitter"]);

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const date = (v: unknown) => (str(v) ? str(v).slice(0, 10) : "");
const state = (v: unknown) => US_STATES[str(v).toUpperCase()] ?? str(v);
const country = (v: unknown) => COUNTRY[str(v).toLowerCase()] ?? str(v);

type FieldMap = { app: string; zoho: string; push?: (v: unknown, row: Row) => unknown; pull?: (v: unknown) => unknown; pushOnly?: true; pullOnly?: true };

const MEMBER_FIELDS: FieldMap[] = [
  { app: "first_name", zoho: "First_Name" },
  { app: "last_name", zoho: "Last_Name" },
  { app: "preferred_name", zoho: "Preferred_Name" },
  { app: "email", zoho: "Email", pull: (v) => normEmail(v) || null },
  { app: "phone", zoho: "Phone" },
  { app: "dob", zoho: "Date_of_Birth", push: date },
  { app: "membership_type", zoho: "MembersType", push: (v) => PLAN_TO_ZOHO[str(v)] ?? "", pull: (v) => PLAN_FROM_ZOHO[str(v)] ?? (str(v) || null) },
  { app: "membership_start_date", zoho: "Membership_Start_Date", push: date },
  { app: "orientation_date", zoho: "New_Member_Orientation_Completion_Date", push: date },
  { app: "ec_first_name", zoho: "Emergency_Contact_First_Name" },
  { app: "ec_last_name", zoho: "Emergency_Contact_Last_Name" },
  { app: "ec_phone", zoho: "Emergency_Contact_Phone_Number" },
  { app: "address_line1", zoho: "Address_1_Street_Address", push: (v, r) => [str(v), str(r.address_line2)].filter(Boolean).join(", ") },
  { app: "city", zoho: "Address_1_City" },
  { app: "state", zoho: "Address_1_State_Province", push: state },
  { app: "postal_code", zoho: "Address_1_Zip_Postal_Code" },
  { app: "country", zoho: "Address_1_Country_Region", push: country },
  { app: "business_name", zoho: "Business_Name" },
  { app: "business_website", zoho: "Business_Website" },
  { app: "business_social", zoho: "Business_Social_Handles" },
  { app: "coi_end_date", zoho: "COI_End_Date", push: date },
  { app: "hazmat_training_date", zoho: "Hazardous_Materials_Training_Completion_Date", push: date },
  { app: "compressed_gas_training_date", zoho: "Compressed_Gas_Training_Completion_Date", push: date },
  { app: "paint_booth_training_date", zoho: "Paint_Booth_Safety_Training_Completion_Date", push: date },
  { app: "access24_status", zoho: "Hour_Access_Status", push: (v) => A24_TO_ZOHO[str(v)] ?? "", pull: (v) => A24_FROM_ZOHO[str(v)] ?? undefined },
  { app: "access24_response_date", zoho: "Hour_Access_Form_Submission_Date", push: date },
  { app: "access24_onboarding_date", zoho: "Hour_Access_Onboarding_Completion_Date", push: date },
  { app: "lead_source", zoho: "Lead_Source", push: (v) => (CONTACT_SOURCES_ZOHO.has(str(v)) ? str(v) : "") },
  { app: "lead_date", zoho: "Lead_Date", push: date },
  { app: "tour_date", zoho: "Tour_Date", push: date },
  { app: "stripe_customer_id", zoho: "Stripe_ID" },
  { app: "bio", zoho: "Member_Bio" },
  // Owned by Zoho and the systems feeding it (MM3, NFAS): read, never written.
  { app: "mmid", zoho: "MM3_ID", pullOnly: true },
  { app: "badge_number", zoho: "Badge_Number", pullOnly: true },
  { app: "access_level", zoho: "Access_Level", pullOnly: true, pull: (v) => (Array.isArray(v) ? v.join(", ") : str(v)) || null },
  { app: "last_visit", zoho: "Last_time_in_the_studio", pullOnly: true },
  { app: "eoc_rating", zoho: "SSS_Rating", pullOnly: true, pull: (v) => (v === null || v === undefined ? null : String(v)) },
];

const LEAD_FIELDS: FieldMap[] = [
  { app: "first_name", zoho: "First_Name" },
  { app: "last_name", zoho: "Last_Name" },
  { app: "preferred_name", zoho: "Preferred_Name" },
  { app: "email", zoho: "Email", pull: (v) => normEmail(v) || null },
  { app: "phone", zoho: "Phone" },
  { app: "dob", zoho: "Date_of_Birth", push: date },
  { app: "lead_status", zoho: "Lead_Status" },
  { app: "lead_source", zoho: "Lead_Source", push: (v) => { const s = SOURCE_TO_ZOHO[str(v)] ?? str(v); return LEAD_SOURCES_ZOHO.has(s) ? s : ""; }, pull: (v) => SOURCE_FROM_ZOHO[str(v)] ?? (str(v) || null) },
  { app: "lead_type", zoho: "Lead_Type", push: (v) => LEAD_TYPE_OLD[str(v)] ?? str(v), pull: (v) => LEAD_TYPE_OLD[str(v)] ?? (str(v) || null) },
  { app: "lead_date", zoho: "Google_Ads", push: date },
  { app: "tour_date", zoho: "Tour_Date", push: date },
  { app: "ec_first_name", zoho: "Emergency_Contact_First_Name" },
  { app: "ec_last_name", zoho: "Emergency_Contact_Last_Name" },
  { app: "ec_phone", zoho: "Emergency_Contact_Phone_Number" },
  { app: "business_name", zoho: "Business_Name" },
  { app: "business_website", zoho: "Business_Website" },
  { app: "business_social", zoho: "Business_Social_Handles" },
  { app: "address_line1", zoho: "Street", push: (v, r) => [str(v), str(r.address_line2)].filter(Boolean).join(", ") },
  { app: "city", zoho: "City" },
  { app: "state", zoho: "State" },
  { app: "postal_code", zoho: "Zip_Code" },
  { app: "country", zoho: "Country" },
];

const GROUP_FIELDS: FieldMap[] = [
  { app: "name", zoho: "Account_Name" },
  // Other groups keep the type staff gave them in Zoho (Space, Partnership, Other): "" isn't sent.
  { app: "is_subtenant", zoho: "Account_Type", push: (v) => (v ? "Subtenant" : ""), pull: (v) => str(v) === "Subtenant" },
  // Zoho numbers groups itself (autonumber, "0000" = Unassigned). Members type this number on the form.
  { app: "group_code", zoho: "Group_Id", pullOnly: true, pull: (v) => str(v) || undefined },
];

const FIELDS: Record<SyncTable, FieldMap[]> = { members: MEMBER_FIELDS, leads: LEAD_FIELDS, groups: GROUP_FIELDS };
const REQUIRED_APP: Record<SyncTable, string[]> = { members: ["first_name"], leads: ["first_name"], groups: ["name"] };

/** Zoho fields for one app row. `only`: just these app columns (an update); otherwise every field (first push). */
async function toZoho(table: SyncTable, row: Row, only: string[] | null): Promise<zoho.ZohoRecord> {
  const out: zoho.ZohoRecord = { App_Record_ID: row.id };
  for (const f of FIELDS[table]) {
    if (f.pullOnly || (only && !only.includes(f.app) && !(f.app === "address_line1" && only.includes("address_line2")))) continue;
    const v = f.push ? f.push(row[f.app], row) : str(row[f.app]);
    if (v !== "" && v !== null && v !== undefined) out[f.zoho] = v; // never send empties: an upsert would wipe Zoho's value
  }
  if (table !== "groups" && (!only || only.includes("last_name") || only.includes("first_name")) && !out.Last_Name) {
    out.Last_Name = str(row.last_name) || str(row.first_name) || "(no name)"; // required in Zoho
  }
  // Lookups only when the other side is already linked (groups are pushed before their members).
  if (table === "members" && row.group_id && (!only || only.includes("group_id"))) {
    const g = await linkFor("groups", String(row.group_id));
    if (g?.zoho_id) out.Account_Name = { id: g.zoho_id };
  }
  if (table === "groups" && row.contact_member_id && (!only || only.includes("contact_member_id"))) {
    const m = await linkFor("members", String(row.contact_member_id));
    if (m?.zoho_id) out.Billing_Contact = { id: m.zoho_id };
  }
  return out;
}

type Resolve = (table: SyncTable, zohoId: string) => Promise<string | null>;
const viaLinks: Resolve = async (t, zid) => (await rowForZoho(t, zid))?.id ?? null;

/**
 * App columns from a Zoho record. Only fields present in the record are returned.
 * `resolve` turns a Zoho lookup ID (group account, group leader) into an app row ID.
 */
export async function fromZoho(table: SyncTable, rec: zoho.ZohoRecord, resolve: Resolve = viaLinks): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS[table]) {
    if (f.pushOnly || !(f.zoho in rec)) continue;
    const raw = rec[f.zoho];
    const v = f.pull ? f.pull(raw) : raw === null || raw === "" ? null : String(raw);
    if (v === undefined) continue; // no app equivalent: keep the app's value
    if (v === null && REQUIRED_APP[table].includes(f.app)) continue;
    out[f.app] = v;
  }
  if (table === "members" && rec.First_Name == null && rec.Last_Name) out.first_name = String(rec.Last_Name); // app needs a first name
  if (table === "members" && out.membership_type === "Collaborator" && (rec.Account_Name as { id?: string } | null)?.id) out.membership_type = "Group";
  if (table === "members" && "Account_Name" in rec) {
    const acc = rec.Account_Name as { id?: string } | null;
    out.group_id = acc?.id ? (await resolve("groups", acc.id)) ?? undefined : null;
    if (out.group_id === undefined) delete out.group_id;
  }
  if (table === "groups" && "Billing_Contact" in rec) {
    const c = rec.Billing_Contact as { id?: string } | null;
    const m = c?.id ? await resolve("members", c.id) : null;
    if (m || !c) out.contact_member_id = m ?? null;
  }
  return out;
}

/** Fields the catch-up reads with COQL (max 50 per query). */
export const SELECT: Record<SyncTable, string[]> = {
  members: [...new Set([...MEMBER_FIELDS.filter((f) => !f.pushOnly).map((f) => f.zoho), "Account_Name", "Membership_Status", "App_Record_ID", "Modified_Time"])],
  leads: [...new Set([...LEAD_FIELDS.map((f) => f.zoho), "App_Record_ID", "Modified_Time"])],
  groups: ["Account_Name", "Account_Type", "Group_Id", "Billing_Contact", "App_Record_ID", "Modified_Time"],
};

/** `wanted` minus fields this org doesn't have (COQL rejects unknown columns). Cached per module. */
const fieldCache = new Map<string, Set<string>>();
export async function existingFields(module: string, wanted: string[]): Promise<string[]> {
  let have = fieldCache.get(module);
  if (!have) {
    have = new Set((await zoho.listFields(module)).map((f) => String((f as { api_name?: unknown }).api_name)));
    fieldCache.set(module, have);
  }
  return wanted.filter((f) => have!.has(f));
}

// ---------- bookkeeping (zoho_links / zoho_state) ----------
type Link = { id: string; zoho_id?: string | null; status?: string; error?: string | null };
let warned = false;
function warnOnce(e: unknown) {
  if (!warned) console.warn("[zoho-sync] bookkeeping table unavailable (run migration 0011):", (e as Error).message);
  warned = true;
}
async function linkFor(table: SyncTable, rowId: string): Promise<Link | null> {
  try { return (await db.findOne("zoho_links", { tbl: table, row_id: rowId })) as Link | null; } catch (e) { warnOnce(e); return null; }
}
/** The Zoho record ID a row is tied to, or null (not pushed yet, or the bookkeeping table is missing). */
export async function zohoIdFor(table: SyncTable, rowId: string): Promise<string | null> {
  return (await linkFor(table, rowId))?.zoho_id ?? null;
}
async function rowForZoho(table: SyncTable, zohoId: string): Promise<Row | null> {
  try {
    const l = await db.findOne("zoho_links", { tbl: table, zoho_id: zohoId });
    return l ? await db.get(table as Table, String(l.row_id)) : null;
  } catch (e) { warnOnce(e); return null; }
}
/** Ties an imported row to the Zoho record it came from (unless it's tied already), so later
 * edits update that record instead of creating a second one, and Zoho's changes find the row. */
export async function linkImported(table: SyncTable, rowId: string, zohoId: string) {
  if (await linkFor(table, rowId)) return;
  await saveLink(table, rowId, { zoho_id: zohoId, status: "ok" });
}
async function saveLink(table: SyncTable, rowId: string, patch: { zoho_id?: string | null; status: string; error?: string | null }) {
  try {
    const l = await linkFor(table, rowId);
    const data = { ...patch, error: patch.error ?? null, synced_at: patch.status === "ok" ? new Date().toISOString() : undefined };
    if (data.synced_at === undefined) delete data.synced_at;
    if (l) await db.rawUpdate("zoho_links", l.id, data);
    else await db.rawInsert("zoho_links", { tbl: table, row_id: rowId, ...data });
  } catch (e) { warnOnce(e); }
}
async function getState(name: string): Promise<string | null> {
  try { return ((await db.findOne("zoho_state", { name }))?.value as string) ?? null; } catch (e) { warnOnce(e); return null; }
}
async function setState(name: string, value: string) {
  try {
    const r = await db.findOne("zoho_state", { name });
    if (r) await db.rawUpdate("zoho_state", r.id, { value });
    else await db.rawInsert("zoho_state", { name, value });
  } catch (e) { warnOnce(e); }
}

// ---------- push: app → Zoho ----------
/**
 * Called by the store after an insert/update of a synced table. `patch` is what changed
 * (null = new row). Never throws: a failed push is recorded and retried by the catch-up.
 */
export async function queueZohoPush(table: SyncTable, rowId: string, patch: Record<string, unknown> | null) {
  if (!syncEnabled()) return;
  const run = () => pushRow(table, rowId, patch ? Object.keys(patch) : null).catch((e) => console.error("[zoho-sync] push", table, rowId, e));
  try {
    const { after } = await import("next/server");
    after(run); // after the response, so staff and members never wait on Zoho
  } catch {
    void run(); // outside a request (scripts): run now, unawaited
  }
}

/** Run after the response when inside a request; otherwise now, unawaited. Errors are logged. */
async function runAfter(fn: () => Promise<void>) {
  const run = () => fn().catch((e) => console.error("[zoho-sync] background", e));
  try {
    const { after } = await import("next/server");
    after(run);
  } catch {
    void run();
  }
}

/**
 * MM3 is only for members from a paid app sign-up. Zoho's own flow made the MM3 member when a
 * Contact was created, so older members already have one (or were left without on purpose).
 *
 * Group members get theirs at sign-up too, while still "Pending Approval" (staff confirming they
 * belong to the group): the old form gave every new member a number and login straight away, and
 * NextFab's staff approve in Zoho, not in the app (Dec 2026, the first live group sign-up had no
 * PKID or login).
 */
const MM3_STATUSES = ["Active", "Pending Approval"];

async function mm3Due(row: Row | null): Promise<boolean> {
  if (!row || row.mmid || !MM3_STATUSES.includes(String(row.membership_status)) || !mm3Enabled()) return false;
  return joinedThroughApp(String(row.id));
}

/** A member who joined through the app needs an MM3 member and number. That needs their Contact, so it runs after a push; never on the caller's time. */
async function queueMm3(table: SyncTable, row: Row, zohoId: string) {
  if (table !== "members" || !(await mm3Due(row))) return;
  runAfter(() => ensureMm3Member(row, zohoId).then(() => undefined));
}

/**
 * Before a new member's Stage is set (which sends Zoho's welcome email with their login): give
 * them their MM3 member, or wait for the run already doing it. Goes on either way afterwards;
 * an MM3 failure is in zoho_state and the sync status, and staff link those by hand.
 */
async function mm3BeforeWelcome(memberId: string, zohoId: string) {
  const member = await db.get("members", memberId).catch(() => null);
  if (!(await mm3Due(member))) return;
  const r = await ensureMm3Member(member!, zohoId);
  if ("skipped" in r && r.skipped === "already running") await waitForMm3(memberId);
}

async function joinedThroughApp(memberId: string) {
  const signups = await db.list("signups", { eq: { member_id: memberId } }).catch(() => []);
  return signups.some((s) => s.status === "paid" || s.status === "complete");
}

/**
 * One push per row at a time. A sign-up saves the member and then its Stripe customer ID, and
 * each save queues a push: run together, both find no Zoho record yet and both create one
 * (two Contacts). The second waits here, then sees the first's record and updates it. The lock is
 * a zoho_state row (name is unique); one older than a minute is from a crashed run.
 */
async function withPushLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const name = `push-lock:${key}`;
  for (let i = 0; ; i++) {
    try {
      await db.rawInsert("zoho_state", { name, value: new Date().toISOString() });
      break;
    } catch (e) {
      if (!(e instanceof DuplicateError)) throw e;
      const held = await db.findOne("zoho_state", { name }).catch(() => null);
      if (held && Date.now() - Date.parse(String(held.value)) > 60_000) {
        await db.remove("zoho_state", held.id).catch(() => {});
        continue;
      }
      if (i >= 100) throw new Error(`Zoho push for ${key} still busy after 30s`);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  try {
    return await run();
  } finally {
    const held = await db.findOne("zoho_state", { name }).catch(() => null);
    if (held) await db.remove("zoho_state", held.id).catch(() => {});
  }
}

/** Push one row. `only`: the changed app columns (ignored on the first push of a row). */
export async function pushRow(table: SyncTable, rowId: string, only: string[] | null = null): Promise<{ ok: boolean; zohoId?: string; error?: string }> {
  if (table === "members") {
    const row = await db.get(table as Table, rowId);
    if (row?.group_id) {
      const g = await linkFor("groups", String(row.group_id));
      if (!g?.zoho_id) await pushRow("groups", String(row.group_id));
    }
  }
  return withPushLock(`${table}:${rowId}`, () => pushRowNow(table, rowId, only));
}

async function pushRowNow(table: SyncTable, rowId: string, only: string[] | null): Promise<{ ok: boolean; zohoId?: string; error?: string }> {
  const row = await db.get(table as Table, rowId);
  if (!row) return { ok: false, error: "Row not found" };
  const mod = MODULE[table];
  try {
    const link = await linkFor(table, rowId);
    const first = !link?.zoho_id;
    const rec = await toZoho(table, row, first ? null : only);
    if (!first && Object.keys(rec).length <= 1) {
      // Nothing Zoho cares about changed, e.g. staff approving a group subtenant (status is
      // Zoho's). MM3 may still be due.
      await queueMm3(table, row, String(link!.zoho_id));
      return { ok: true, zohoId: String(link!.zoho_id) };
    }
    await saveLink(table, rowId, { zoho_id: link?.zoho_id ?? null, status: "pending" });

    let res: zoho.WriteResult;
    if (!first) [res] = await zoho.updateRecords(mod, [{ ...rec, id: String(link!.zoho_id) }]);
    else if (table === "members") [res] = rec.Email ? await zoho.upsertRecords(mod, [rec], ["Email"]) : await zoho.insertRecords(mod, [rec]);
    else if (table === "leads") [res] = await zoho.upsertRecords(mod, [rec], rec.Email ? ["App_Record_ID", "Email"] : ["App_Record_ID"]);
    else [res] = await zoho.upsertRecords(mod, [rec], ["App_Record_ID"]);

    if (res.ok) {
      await saveLink(table, rowId, { zoho_id: res.id, status: "ok" });
      if (first && table === "groups") await adoptGroupId(rowId, res.id);
      await queueMm3(table, row, res.id);
      return { ok: true, zohoId: res.id };
    }
    const error = `${res.code}: ${res.message}${res.details ? ` ${JSON.stringify(res.details)}` : ""}`.slice(0, 500);
    await saveLink(table, rowId, { zoho_id: link?.zoho_id ?? null, status: "error", error });
    return { ok: false, error };
  } catch (e) {
    const error = String((e as Error).message ?? e).slice(0, 500);
    await saveLink(table, rowId, { status: "error", error });
    return { ok: false, error };
  }
}

/** A group made in the app takes the Group ID Zoho gave it, so the number members type matches Zoho. */
async function adoptGroupId(rowId: string, zohoId: string) {
  const rec = await zoho.getRecord("Accounts", zohoId).catch(() => null);
  const code = str(rec?.Group_Id);
  if (!code) return;
  const clash = await db.findOne("groups", { group_code: code });
  if (!clash) await db.rawUpdate("groups", rowId, { group_code: code });
}

// ---------- pull: Zoho → app ----------
/** Write one Zoho record into the app's copy (insert or update). Writes raw, so it isn't pushed back. */
export async function pullRecord(module: string, recOrId: zoho.ZohoRecord | string): Promise<{ table: SyncTable; rowId: string; action: "insert" | "update" | "none" } | null> {
  const table = TABLE_OF[module];
  if (!table) return null;
  const rec = typeof recOrId === "string" ? await zoho.getRecord(module, recOrId) : recOrId;
  if (!rec?.id) return null;
  const zohoId = String(rec.id);

  let row = await rowForZoho(table, zohoId);
  const appId = String(rec.App_Record_ID ?? "");
  if (!row && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(appId)) row = await db.get(table as Table, appId);
  const email = table !== "groups" ? normEmail(rec.Email) : "";
  if (!row && email) row = await db.findOne(table as Table, { email });

  const data = await fromZoho(table, rec);
  let action: "insert" | "update" | "none" = "none";
  if (row) {
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => (row![k] ?? null) !== (v ?? null)));
    if (Object.keys(changed).length) { row = await db.rawUpdate(table as Table, row.id, changed); action = "update"; }
  } else {
    if (table === "groups" && !data.group_code) data.group_code = `Z${zohoId.slice(-6)}`; // no Group ID in Zoho: a code of our own
    if (table !== "groups" && !data.first_name) data.first_name = "(no name)";
    // Status is app-managed after this; Zoho's (derived from Subscriptions) only seeds new rows.
    if (table === "members") data.membership_status = STATUS_FROM_ZOHO[String(rec.Membership_Status ?? "")] ?? "Inactive";
    row = await db.rawInsert(table as Table, data);
    action = "insert";
  }
  await saveLink(table, row.id, { zoho_id: zohoId, status: "ok" });
  return { table, rowId: row.id, action };
}

// ---------- a paid sign-up's details on the member's Contact ----------
// Zoho's picklist labels for the form's discount types.
const DISCOUNT_TO_ZOHO: Record<string, string> = {
  Student: "Student or Recent Graduate", Military: "Military or Veteran", Educator: "Educator", Senior: "Senior", "First Responder": "First Responder", Artisan: "Artisan",
};
const zohoDateTime = (iso: unknown) => (iso ? new Date(String(iso)).toISOString().replace(/\.\d{3}Z$/, "+00:00") : null);
type DetailsDone = { fields?: boolean; image?: boolean; photo?: boolean; proof?: boolean; lead?: boolean; pdf?: boolean; enroll?: boolean; note?: string };
// `pdf` was added after go-live: sign-ups finished before it get their PDF on the next catch-up.
const detailsComplete = (d: DetailsDone, s: Row) => Boolean(d.fields && d.lead && (!s.photo_path || (d.image && d.photo)) && (!s.discount_proof_path || d.proof) && (!s.signed_at || d.pdf) && (!wantsEnrollEmail(s) || d.enroll));

// ---------- Maker Series: tell staff to enroll the member in QReserve ----------
// NextFab enrolls Maker Series participants in QReserve by hand (Dec 2026), so each paid course
// sign-up emails the addresses in MAKER_ENROLL_NOTIFY_TO, through Zoho so it's filed on the member.
// MAKER_ENROLL_SHEET_URL is their enrollments spreadsheet (kept out of the code). Sent once.
const enrollTo = () => (process.env.MAKER_ENROLL_NOTIFY_TO ?? "").split(",").map((e) => normEmail(e)).filter((e) => e.includes("@"));
const wantsEnrollEmail = (s: Row) => s.type === "maker-series" && enrollTo().length > 0 && Boolean(process.env.GIFT_EMAIL_FROM);
const escHtml = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function sendEnrollEmail(s: Row, zohoId: string): Promise<string | null> {
  const { siteUrl } = await import("./main-site");
  const course = s.course_id ? await db.get("courses", String(s.course_id)).catch(() => null) : null;
  const courseName = String(course?.name ?? s.course_name ?? "a Maker Series course");
  const name = [s.first_name, s.last_name].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ") || String(s.email);
  const sheet = process.env.MAKER_ENROLL_SHEET_URL;
  const start = course?.start_date ? new Date(`${String(course.start_date).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : null;
  const html = `<p>Hi Member Services,</p>
<p>${escHtml(name)} recently signed up for ${escHtml(courseName)}. Please navigate to their QReserve account, add credits to their spending account, and enroll them in the Maker Series.</p>
<p>Please remember to update the ${sheet ? `<a href="${escHtml(sheet)}">Maker Series Enrollments spreadsheet</a>` : "Maker Series Enrollments spreadsheet"} as well.</p>
<p style="color:#555;font-size:13px">Member: ${escHtml(name)} (${escHtml(s.email)})<br>Course: ${escHtml(courseName)}${course?.level ? ` (${escHtml(course.level)})` : ""}${start ? `, starts ${escHtml(start)}` : ""}<br>
Paid: $${Number(s.total ?? 0).toLocaleString("en-US")}${s.coupon_code ? ` (coupon ${escHtml(s.coupon_code)})` : ""}<br>
<a href="${escHtml(`${siteUrl()}/admin/signups/${s.id}`)}">Sign-up in the staff console</a></p>`;
  const r = await zoho.sendMail("Contacts", zohoId, {
    from: { name: process.env.GIFT_EMAIL_FROM_NAME || "NextFab Member Services", email: String(process.env.GIFT_EMAIL_FROM) },
    to: enrollTo().map((email) => ({ email })),
    subject: `${name} Signed up for ${courseName}`,
    html,
  });
  return r.ok ? null : r.message;
}

/**
 * What the old Zoho form put on the Contact and the member sync doesn't carry: the agreement
 * (link to the signed copy, and when), the discount type, the Maker Series course, the member
 * photo (Member_Photo, which MM3's badge uses, and the record's own picture) and the discount
 * proof. Also the Stage the old form started every new member at ("Signed Membership Agreement
 * Form") and Payment_Method. Runs once a sign-up is paid; each part is recorded in zoho_state, so
 * the catch-up only retries what's missing (e.g. files, until the token has the Files scope).
 *
 * Setting the Stage is what sends Zoho's welcome email: NextFab's rule runs when a member is
 * created or edited to have Stage "Signed Membership Agreement Form" (so once), alerting Member
 * Services at once and emailing the member their login a few minutes later. So the update that
 * sets it runs Zoho's workflow rules (whatever ZOHO_TRIGGERS says), and only after the member has
 * their MM3 login. Checked Dec 2026: the other rules that can run on that edit are the ones
 * Zoho's own functions set off on every new member anyway; the old form's MM3 rule waits for a
 * field the app never writes. The Contact itself is created when the form is submitted, before payment, so the
 * Stage can't go on at creation: people who stop at Checkout would be welcomed too.
 *
 * Not written: Membership and Discounted_Membership. Zoho's "Stripe Subscription Creation - Live"
 * function bills from the Contact's membership and add-on fields, but only when Stripe calls it,
 * and live Stripe's endpoints for it are disabled (checked Dec 19 2026); no Members workflow rule
 * reacts to the add-on Yes/No fields, which the app does write for the new-member email to staff.
 * Re-check both before ever re-enabling that function.
 */
export async function pushSignupDetails(signupId: string): Promise<DetailsDone | null> {
  if (!syncEnabled()) return null;
  const s = await db.get("signups", signupId);
  if (!s?.member_id || !["paid", "complete"].includes(String(s.status))) return null;
  const key = `signup-zoho:${signupId}`;
  const done: DetailsDone = JSON.parse((await getState(key)) ?? "{}");
  const wantPhoto = Boolean(s.photo_path), wantProof = Boolean(s.discount_proof_path);
  if (detailsComplete(done, s)) return done;

  const memberId = String(s.member_id);
  let zohoId = (await linkFor("members", memberId))?.zoho_id ?? null;
  if (!zohoId) zohoId = (await pushRow("members", memberId)).zohoId ?? null;
  if (!zohoId) return null; // the member push failed; it's retried by the catch-up, and so is this
  // Outside the push lock: MM3 can take a while, and other pushes for this member wait on that lock.
  if (!done.fields) await mm3BeforeWelcome(memberId, zohoId);

  return withPushLock(`members:${memberId}`, async () => {
    const rec: zoho.ZohoRecord & { id: string } = { id: zohoId! };
    if (!done.fields) {
      // Zoho's website fields refuse localhost addresses; a local test run just goes without.
      const link = agreementUrl(signupId);
      if (link.startsWith("https://")) rec.Agreement_Link = link;
      if (s.signed_at) rec.Agreement_Signed_At = zohoDateTime(s.signed_at);
      if (s.plan === "discounted" && s.discount_type) rec.Apply_for_discounted_membership = DISCOUNT_TO_ZOHO[String(s.discount_type)] ?? String(s.discount_type);
      const current = await zoho.getRecord("Contacts", zohoId!).catch(() => null);
      if (current) {
        // A returning member keeps the Stage staff gave them.
        if (!current.Stage) rec.Stage = "Signed Membership Agreement Form";
        // Paid sign-ups went through Checkout, which always saves a card; subtenants don't pay here.
        if (s.status === "paid") { if (current.Payment_Method !== "Added") rec.Payment_Method = "Added"; }
        else if (!current.Payment_Method) rec.Payment_Method = "Not Added";
      }
      if (s.type === "maker-series" && s.course_id) {
        const course = await db.get("courses", String(s.course_id)).catch(() => null);
        const level = String(course?.level ?? "");
        if (/^beginner$/i.test(level)) rec.Course = "Beginner";
        else if (/^advanced$/i.test(level)) rec.Course = "Advanced";
        if (s.course_name) rec.Maker_Series_Course_Name = String(s.course_name);
      }
      // The add-ons picked on the form (the info@ "new member" email reads these). 24-hour access
      // is interest only, so it never turns an existing Yes (an approved member) into No.
      if (s.type === "membership") {
        const yn = (v: unknown) => (v ? "Yes" : "No");
        rec.Credit_Bundle = yn(s.addon_credits);
        rec.Adobe_Software = yn(s.addon_adobe);
        rec.Shipping_Purchasing = yn(s.addon_shipping);
        if (s.addon_access24) rec.Hour_Access = "Yes";
        else if (!current?.Hour_Access) rec.Hour_Access = "No";
      }
    }
    const file = async (path: unknown) => {
      const f = await readStoredFile(String(path));
      return { bytes: f.bytes, type: f.type, name: String(path).split("/").pop()!.replace(/^[0-9a-f-]{36}-/, "") };
    };
    const notes: string[] = [];
    if (wantPhoto && !done.image) {
      try { await zoho.uploadRecordImage("Contacts", zohoId!, await file(s.photo_path)); done.image = true; }
      catch (e) { notes.push(`record image: ${(e as Error).message}`); }
    }
    if (wantPhoto && !done.photo) {
      try { rec.Member_Photo = [{ File_Id__s: await zoho.uploadFile(await file(s.photo_path)) }]; done.photo = true; }
      catch (e) { notes.push(`member photo: ${(e as Error).message}`); }
    }
    if (wantProof && !done.proof) {
      try { rec.File_Upload = [{ File_Id__s: await zoho.uploadFile(await file(s.discount_proof_path)) }]; done.proof = true; }
      catch (e) { notes.push(`discount proof: ${(e as Error).message}`); }
    }
    if (Object.keys(rec).length > 1) {
      const [res] = await zoho.updateRecords("Contacts", [rec], rec.Stage ? { trigger: ["workflow"] } : {});
      if (res.ok) done.fields = true;
      else {
        // The files went up but the record didn't take them: upload again next time.
        if (rec.Member_Photo) done.photo = false;
        if (rec.File_Upload) done.proof = false;
        notes.push(`record: ${res.code} ${res.message}`);
      }
    }
    // The signed agreement as a PDF in the member's Attachments (NextFab asked, Dec 2026). Marked
    // done once uploaded, so a retry never attaches a second copy.
    if (s.signed_at && !done.pdf) {
      try {
        const sig = s.signature_path ? await readStoredFile(String(s.signature_path)).catch(() => null) : null;
        const group = s.group_id ? await db.get("groups", String(s.group_id)).catch(() => null) : null;
        const bytes = await agreementPdf({ ...s, group_name: group?.name ?? null }, sig);
        await zoho.uploadAttachment("Contacts", zohoId!, { bytes, name: agreementFileName(s), type: "application/pdf" });
        done.pdf = true;
      } catch (e) { notes.push(`agreement pdf: ${(e as Error).message}`); }
    }
    if (done.fields && !done.enroll && wantsEnrollEmail(s)) {
      const err = await sendEnrollEmail(s, zohoId!).catch((e) => (e as Error).message);
      if (err) notes.push(`enrollment email: ${err}`);
      else done.enroll = true;
    }
    if (done.fields && !done.lead) {
      const email = normEmail(s.email);
      let err = email ? await convertMatchingLeads(zohoId!, email).catch((e) => (e as Error).message) : null;
      // A gift card used with another email: the Lead made for the gift's email is this member too.
      const gift = !err && s.gift_code ? await db.findOne("gift_cards", { code: String(s.gift_code) }).catch(() => null) : null;
      const giftEmail = gift && gift.redeemed_signup_id === signupId ? normEmail(gift.recipient_email) : "";
      if (giftEmail && giftEmail !== email) err = await convertMatchingLeads(zohoId!, giftEmail).catch((e) => (e as Error).message);
      if (err) notes.push(`lead conversion: ${err}`);
      else done.lead = true;
      // The first live sign-up that converted a Lead (Dec 2026) ended up without these two on the
      // Contact; written again afterwards, they stay.
      const again: zoho.ZohoRecord = {};
      const link = agreementUrl(signupId);
      if (link.startsWith("https://")) again.Agreement_Link = link;
      if (s.signed_at) again.Agreement_Signed_At = zohoDateTime(s.signed_at);
      if (!err && Object.keys(again).length) {
        const [r] = await zoho.updateRecords("Contacts", [{ id: zohoId!, ...again }], { trigger: [] });
        if (!r.ok) notes.push(`agreement fields: ${r.code} ${r.message}`);
      }
    }
    done.note = notes.join("; ").slice(0, 400) || undefined;
    await setState(key, JSON.stringify(done));
    if (notes.length) console.warn("[zoho-sync] sign-up details", signupId, done.note);
    return done;
  });
}

// ---------- a matching Lead becomes the member ----------
// NextFab's "Lead conversion" rule converted a same-email Lead with overwrite on, so older Lead
// details replaced what the member had just entered; it doesn't run for the app's writes. NextFab
// asked (Dec 2026) that the form's details win, so: convert with overwrite off, then carry the
// Lead's status history onto the member as that rule's function did.
const LEAD_HISTORY_FIELDS = ["Lead_Status", "Modified_By", "Modified_Time", "Lead_Type", "Moved_To__s", "Duration_Days", "Lead_Source", "Lead_Owner"];
const userRef = (v: unknown) => (v && typeof v === "object" && "id" in v ? { id: String((v as { id: unknown }).id) } : null);

/** Converts every open Lead with this email into the Contact. Returns an error note, or null when done. */
export async function convertMatchingLeads(contactId: string, email: string): Promise<string | null> {
  const { data } = await zoho.coql(`select id from Leads where Email = ${zoho.coqlValue(email)} limit 10`);
  for (const lead of data) {
    const leadId = String(lead.id);
    const history = await zoho.getRelated("Leads", leadId, "Lead_Status_History", LEAD_HISTORY_FIELDS).catch(() => []);
    const r = await zoho.convertLeadInto(leadId, contactId, false);
    if (!r.ok) return `lead ${leadId}: ${r.message}`;
    // Mark the app's copy too (the sign-up already does when the Lead was in the app).
    const row = await rowForZoho("leads", leadId);
    if (row && !row.converted_at) await db.rawUpdate("leads", row.id, { converted_at: new Date().toISOString(), lead_status: "Closed Lead" });
    if (!history.length) continue;
    const rows = history.map((h) => ({
      Lead_Name: { id: leadId },
      Lead_Status: h.Lead_Status ?? null,
      Status_Modified_By: userRef(h.Modified_By),
      Status_Modified_Time: h.Modified_Time ?? null,
      Lead_Type: h.Lead_Type ?? null,
      Status_Moved_To: h.Moved_To__s ?? null,
      Duration_Days: h.Duration_Days === null || h.Duration_Days === undefined || h.Duration_Days === "" ? "-" : String(h.Duration_Days),
      Lead_Source: h.Lead_Source ?? null,
      Lead_Owner: userRef(h.Lead_Owner),
    }));
    // A subform is replaced as a whole: keep the member's existing rows (they carry their ids).
    const contact = await zoho.getRecord("Contacts", contactId).catch(() => null);
    const existing = Array.isArray(contact?.Leads_Status_History) ? (contact!.Leads_Status_History as zoho.ZohoRecord[]) : [];
    let [res] = await zoho.updateRecords("Contacts", [{ id: contactId, Leads_Status_History: [...rows, ...existing] }]);
    // Some orgs refuse a lookup to a Lead that has just been converted: keep the history without it.
    if (!res.ok) [res] = await zoho.updateRecords("Contacts", [{ id: contactId, Leads_Status_History: [...rows.map((r) => ({ ...r, Lead_Name: undefined })), ...existing] }]);
    if (!res.ok) console.warn("[zoho-sync] lead history", leadId, res.code, res.message); // the conversion itself went through
  }
  return null;
}

// ---------- catch-up ----------
/**
 * Retry failed/pending pushes, then pull every Zoho record modified since the last run.
 * The first run only records "now" as the starting point: copying the whole CRM in is a
 * separate backfill (pass `fullPull`), which needs a decision and, for production, a token.
 */
export async function catchUp(opts: { fullPull?: boolean; limit?: number } = {}) {
  if (!syncEnabled()) return { enabled: false };
  const limit = opts.limit ?? 200;
  const report: Record<string, unknown> = { enabled: true };

  let retried = 0, retryFailed = 0;
  for (const status of ["error", "pending"]) {
    let rows: Row[] = [];
    try { rows = await db.list("zoho_links", { eq: { status }, limit: 50 }); } catch (e) { warnOnce(e); }
    for (const l of rows) {
      if (status === "pending" && Date.now() - Date.parse(String(l.updated_at ?? l.created_at)) < 120_000) continue; // still in flight
      const r = await pushRow(l.tbl as SyncTable, String(l.row_id));
      if (r.ok) retried++; else retryFailed++;
    }
  }
  report.pushRetried = retried;
  report.pushStillFailing = retryFailed;

  // Paid sign-ups whose details (agreement, photo, proof…) haven't all reached Zoho yet.
  let details = 0;
  try {
    const paid = (await db.list("signups", { order: "created_at", ascending: false, limit: 200 })).filter((x) => ["paid", "complete"].includes(String(x.status)) && x.member_id);
    for (const x of paid.slice(0, 50)) {
      const st = JSON.parse((await getState(`signup-zoho:${x.id}`)) ?? "{}") as DetailsDone;
      if (!detailsComplete(st, x) && (await pushSignupDetails(String(x.id)))?.fields) details++;
    }
  } catch (e) { warnOnce(e); }
  report.signupDetails = details;

  // Members from an app sign-up whose MM3 member was never asked for (a group member while that
  // waited for approval, before Dec 2026). Never-asked only: a failed MM3 call is for staff to
  // check, since a retry could make a second MM3 member.
  let mm3 = 0;
  try {
    if (mm3Enabled()) {
      const recent = (await db.list("signups", { order: "created_at", ascending: false, limit: 50 })).filter((x) => ["paid", "complete"].includes(String(x.status)) && x.member_id);
      for (const x of recent) {
        const memberId = String(x.member_id);
        const member = await db.get("members", memberId).catch(() => null);
        const zohoId = (await linkFor("members", memberId))?.zoho_id;
        if (!zohoId || !(await mm3Due(member)) || (await mm3Attempted(memberId))) continue;
        const r = await ensureMm3Member(member!, String(zohoId));
        if (r.ok && "mm3Id" in r) mm3++;
      }
    }
  } catch (e) { warnOnce(e); }
  report.mm3Created = mm3;

  for (const table of SYNCED) {
    const mod = MODULE[table];
    const key = `pull:${mod}`;
    const since = opts.fullPull ? "1970-01-01T00:00:00+00:00" : await getState(key);
    if (!since) { await setState(key, new Date().toISOString().replace(/\.\d+Z$/, "+00:00")); report[mod] = "cursor started"; continue; }
    const fields = await existingFields(mod, SELECT[table]);
    const { data } = await zoho.coql(`select ${fields.join(", ")} from ${mod} where Modified_Time > ${zoho.coqlValue(since)} order by Modified_Time asc limit ${limit}`);
    const counts = { insert: 0, update: 0, none: 0, failed: 0 };
    let cursor = since;
    for (const rec of data) {
      try {
        const r = await pullRecord(mod, rec);
        if (r) counts[r.action]++;
      } catch (e) {
        counts.failed++; // e.g. an email already used by another app record; logged, and the run goes on
        console.error("[zoho-sync] pull", mod, rec.id, (e as Error).message);
      }
      if (rec.Modified_Time) cursor = String(rec.Modified_Time);
    }
    if (cursor !== since) await setState(key, cursor);
    report[mod] = { ...counts, more: data.length === limit };
  }
  return report;
}

/** Sync status of one app row, for the staff console. */
export async function syncStatus(table: SyncTable, rowId: string) {
  if (!syncEnabled()) return null;
  const l = await linkFor(table, rowId);
  return { status: (l?.status as string) ?? "not synced", zohoId: (l?.zoho_id as string) ?? null, error: (l?.error as string) ?? null, syncedAt: ((l as Row | null)?.synced_at as string) ?? null };
}
