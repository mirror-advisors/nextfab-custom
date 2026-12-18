// Zoho CRM client (REST API v8). Zoho CRM is the master record for Leads, Members
// (Contacts) and Groups (Accounts); this app keeps a synced copy for the staff console.
//
// Env (server only):
//   ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN   server-based OAuth client
//   ZOHO_ACCOUNTS_URL   https://accounts.zoho.com (US, default) | .eu | .in | .com.au | ...
//   ZOHO_API_DOMAIN     optional; default is the api_domain Zoho returns with the token.
//                       A CRM sandbox uses https://sandbox.zohoapis.com (or the region's).
//   ZOHO_ALLOW_LIVE_WRITES=1   needed for any write to a non-sandbox (live) org. Set it at go-live only.
//   ZOHO_TRIGGERS       workflow,approval,blueprint: what our writes may set off in Zoho.
//                       Default none, so Zoho's own automations (e.g. its old Stripe
//                       function) don't run twice on our records until they're reviewed.
//
// Docs: https://www.zoho.com/crm/developer/docs/api/v8/
// - Access tokens last an hour. Zoho allows only 10 new tokens per refresh token per
//   10 minutes and 15 active at once, so every server instance shares one token through
//   the zoho_token table (migration 0010), with an in-memory copy in front of it.
// - Dedupe with upsert (duplicate_check_fields), never search-then-create: Search API
//   results lag behind new records ("204 due to indexing delays"); COQL does not.
// - Upsert/insert/update: max 100 records per call. Rate limit → TOO_MANY_REQUESTS.
import "server-only";
import crypto from "node:crypto";
import { db, DuplicateError } from "./store";

const VERSION = "v8";
const RETRIES = 4;

export class ZohoError extends Error {
  readonly code?: string;
  readonly status?: number;
  readonly details?: unknown;
  constructor(message: string, code?: string, status?: number, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function zohoConfigured(): boolean {
  return Boolean(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET && process.env.ZOHO_REFRESH_TOKEN);
}

// ---------- access token ----------
type Token = { value: string; apiDomain: string; expiresAt: number };
// One row per refresh token, so a sandbox token is never handed to a production setup that
// shares the database (or the other way round).
const tokenRow = () => "crm:" + crypto.createHash("sha256").update(process.env.ZOHO_REFRESH_TOKEN ?? "").digest("hex").slice(0, 16);
const MARGIN = 5 * 60_000; // treat a token as expired 5 minutes early, so it never expires mid-request
let token: Token | null = null;
let refreshing: Promise<Token> | null = null;
const fresh = (t: Token | null): t is Token => Boolean(t && t.expiresAt - MARGIN > Date.now());

async function refreshToken(): Promise<Token> {
  if (!zohoConfigured()) throw new ZohoError("Zoho is not configured (ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN).");
  const accounts = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").replace(/\/+$/, "");
  const body = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN!,
    client_id: process.env.ZOHO_CLIENT_ID!,
    client_secret: process.env.ZOHO_CLIENT_SECRET!,
    grant_type: "refresh_token",
  });
  const res = await fetch(`${accounts}/oauth/v2/token`, { method: "POST", body, cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; api_domain?: string; expires_in?: number; error?: string };
  if (!res.ok || !json.access_token) throw new ZohoError(`Zoho token refresh failed: ${json.error ?? res.status}`, json.error, res.status);
  return {
    value: json.access_token,
    apiDomain: (process.env.ZOHO_API_DOMAIN || json.api_domain || "https://www.zohoapis.com").replace(/\/+$/, ""),
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
}

// Shared copy in the database. If the table is missing (migration not run) the client still
// works, with one token per instance, and says so once.
let sharedWarned = false;
async function readShared(): Promise<Token | null> {
  try {
    const row = await db.findOne("zoho_token", { name: tokenRow() });
    if (!row) return null;
    return { value: String(row.access_token), apiDomain: String(row.api_domain), expiresAt: Date.parse(String(row.expires_at)) };
  } catch (e) {
    if (!sharedWarned) console.warn("[zoho] shared token store unavailable, using a per-instance token:", (e as Error).message);
    sharedWarned = true;
    return null;
  }
}
async function writeShared(t: Token) {
  const data = { name: tokenRow(), access_token: t.value, api_domain: t.apiDomain, expires_at: new Date(t.expiresAt).toISOString() };
  try {
    const row = await db.findOne("zoho_token", { name: tokenRow() });
    if (row) await db.rawUpdate("zoho_token", row.id, data);
    else await db.rawInsert("zoho_token", data).catch((e) => { if (!(e instanceof DuplicateError)) throw e; });
  } catch (e) {
    if (!sharedWarned) console.warn("[zoho] couldn't save the shared token:", (e as Error).message);
    sharedWarned = true;
  }
}

/**
 * The current access token. `failed` is a token Zoho just rejected: another instance may
 * already have replaced it, so the shared copy is checked before asking Zoho for a new one.
 */
async function getToken(failed?: string): Promise<Token> {
  if (fresh(token) && token.value !== failed) return token;
  refreshing ??= (async () => {
    const shared = await readShared();
    if (fresh(shared) && shared.value !== failed) return shared;
    const t = await refreshToken();
    await writeShared(t);
    return t;
  })().finally(() => { refreshing = null; });
  token = await refreshing;
  return token;
}

/** The org we're talking to is a sandbox (safe for tests) — judged by the API domain. */
export async function isSandbox(): Promise<boolean> {
  return (await getToken()).apiDomain.includes("sandbox");
}

// Writes to the live org need an explicit switch, wherever the app runs: Vercel previews
// are production builds too, and nextfab-custom.vercel.app is still a test site.
async function assertWritable() {
  if (process.env.ZOHO_ALLOW_LIVE_WRITES === "1") return;
  if (!(await isSandbox())) {
    throw new ZohoError("Refusing to write to NextFab's live Zoho CRM. Point ZOHO_API_DOMAIN at a sandbox, or set ZOHO_ALLOW_LIVE_WRITES=1 at go-live.");
  }
}

// ---------- requests ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ZohoBody = { code?: string; message?: string; details?: unknown; status?: string } & Record<string, unknown>;

/** Low-level call to /crm/v8{path}. Retries rate limits and server errors; refreshes an expired token once. */
export async function zohoFetch<T = ZohoBody>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T | null> {
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const t = await getToken();
    const url = new URL(`${t.apiDomain}/crm/${VERSION}${path}`);
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers: { Authorization: `Zoho-oauthtoken ${t.value}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
    if (res.status === 204) return null; // no records
    const json = (await res.json().catch(() => ({}))) as ZohoBody;
    const code = json.code;

    // Expired, or invalidated because a 16th token was issued (Zoho keeps 15 per refresh token).
    if (res.status === 401 && (code === "INVALID_TOKEN" || code === "INVALID_OAUTHTOKEN") && !refreshed) { refreshed = true; await getToken(t.value); continue; }
    const retryable = res.status === 429 || code === "TOO_MANY_REQUESTS" || res.status >= 500;
    if (retryable && attempt < RETRIES) { await sleep(500 * 2 ** attempt + Math.random() * 250); continue; }
    // 207 = some records failed. When every record fails Zoho answers 400 but still lists
    // each record's reason in `data`; return that too so callers get per-record results.
    if (!res.ok && res.status !== 207 && !Array.isArray(json.data)) throw new ZohoError(`Zoho ${init.method ?? "GET"} ${path}: ${json.message ?? res.status}`, code, res.status, json.details);
    return json as T;
  }
}

// ---------- files ----------
/** A multipart POST to /crm/v8{path}. Refreshes an expired token once; no other retries. */
async function zohoUpload(path: string, file: { bytes: Buffer; name: string; type: string }): Promise<ZohoBody> {
  await assertWritable();
  let t = await getToken();
  for (let attempt = 0; attempt < 2; attempt++) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
    const res = await fetch(`${t.apiDomain}/crm/${VERSION}${path}`, { method: "POST", headers: { Authorization: `Zoho-oauthtoken ${t.value}` }, body: form, cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as ZohoBody;
    if (res.status === 401 && (json.code === "INVALID_TOKEN" || json.code === "INVALID_OAUTHTOKEN") && attempt === 0) { t = await getToken(t.value); continue; }
    if (!res.ok) throw new ZohoError(`Zoho upload ${path}: ${json.message ?? res.status}`, json.code, res.status, json.details);
    return json;
  }
  throw new ZohoError(`Zoho upload ${path}: token rejected`);
}

/**
 * Upload a file to Zoho's file store; returns its ID, for a file or image upload field as
 * [{ File_Id__s: id }]. Needs the ZohoCRM.Files.CREATE scope on the refresh token.
 */
export async function uploadFile(file: { bytes: Buffer; name: string; type: string }): Promise<string> {
  const json = await zohoUpload("/files", file);
  const id = (json.data as { details?: { id?: string } }[] | undefined)?.[0]?.details?.id;
  if (!id) throw new ZohoError(`Zoho upload /files: no file ID in the answer`);
  return id;
}

/** Add a file to a record's Attachments related list. Returns the attachment's ID. */
export async function uploadAttachment(module: string, id: string, file: { bytes: Buffer; name: string; type: string }): Promise<string | null> {
  const json = await zohoUpload(`/${module}/${id}/Attachments`, file);
  return (json.data as { details?: { id?: string } }[] | undefined)?.[0]?.details?.id ?? null;
}

/** Set a record's own picture (the image shown at the top of the record). */
export async function uploadRecordImage(module: string, id: string, file: { bytes: Buffer; name: string; type: string }) {
  await zohoUpload(`/${module}/${id}/photo`, file);
}

// ---------- records ----------
export type ZohoRecord = Record<string, unknown> & { id?: string };
export type WriteResult = { ok: true; id: string; action: "insert" | "update" } | { ok: false; code: string; message: string; details?: unknown };
type WriteResponse = { data?: { code: string; status: string; message: string; action?: "insert" | "update"; details?: { id?: string } & Record<string, unknown> }[] };

function triggers(): string[] {
  return (process.env.ZOHO_TRIGGERS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Per-call override of ZOHO_TRIGGERS, e.g. ["workflow"] for Subscriptions (see zoho-subscriptions.ts). */
export type WriteOpts = { trigger?: string[] };

function results(res: WriteResponse | null, n: number): WriteResult[] {
  const rows = res?.data ?? [];
  return Array.from({ length: n }, (_, i) => {
    const r = rows[i];
    if (r?.status === "success" && r.details?.id) return { ok: true, id: String(r.details.id), action: r.action ?? "update" };
    return { ok: false, code: r?.code ?? "NO_RESPONSE", message: r?.message ?? "No result from Zoho", details: r?.details };
  });
}

/**
 * Create or update by the duplicate-check fields (e.g. ["Email"] for Leads and Contacts;
 * Accounts have no Email). The only safe way to avoid duplicates: Zoho matches at write
 * time, with no search-index delay. Zoho also matches on any field marked unique.
 */
export async function upsertRecords(module: string, records: ZohoRecord[], duplicateCheck: string[], opts: WriteOpts = {}): Promise<WriteResult[]> {
  if (!duplicateCheck.length) throw new ZohoError("upsertRecords needs at least one duplicate-check field");
  await assertWritable();
  const out: WriteResult[] = [];
  for (let i = 0; i < records.length; i += 100) {
    const batch = records.slice(i, i + 100);
    const res = await zohoFetch<WriteResponse>(`/${module}/upsert`, {
      method: "POST",
      body: { data: batch, duplicate_check_fields: duplicateCheck, trigger: opts.trigger ?? triggers() },
    });
    out.push(...results(res, batch.length));
  }
  return out;
}

/** Create records without a duplicate check (only when there's no unique field to match on). */
export async function insertRecords(module: string, records: ZohoRecord[], opts: WriteOpts = {}): Promise<WriteResult[]> {
  await assertWritable();
  const out: WriteResult[] = [];
  for (let i = 0; i < records.length; i += 100) {
    const batch = records.slice(i, i + 100);
    const res = await zohoFetch<WriteResponse>(`/${module}`, { method: "POST", body: { data: batch, trigger: opts.trigger ?? triggers() } });
    out.push(...results(res, batch.length));
  }
  return out;
}

/** Update records by Zoho ID (each record must include `id`). */
export async function updateRecords(module: string, records: (ZohoRecord & { id: string })[], opts: WriteOpts = {}): Promise<WriteResult[]> {
  await assertWritable();
  const out: WriteResult[] = [];
  for (let i = 0; i < records.length; i += 100) {
    const batch = records.slice(i, i + 100);
    const res = await zohoFetch<WriteResponse>(`/${module}`, { method: "PUT", body: { data: batch, trigger: opts.trigger ?? triggers() } });
    out.push(...results(res, batch.length));
  }
  return out;
}

/** A record's related list (e.g. a Lead's "Lead_Status_History"). */
export async function getRelated(module: string, id: string, related: string, fields: string[]): Promise<ZohoRecord[]> {
  if (!/^\d+$/.test(id)) throw new ZohoError(`Not a Zoho record ID: ${id}`);
  const res = await zohoFetch<{ data?: ZohoRecord[] }>(`/${module}/${id}/${related}`, { query: { fields: fields.join(",") } });
  return res?.data ?? [];
}

/**
 * Convert a Lead into an existing Contact, as NextFab's own "Lead conversion" function does
 * (no Account or Deal is named). overwrite=false keeps the Contact's values; Zoho only fills
 * the Contact's empty fields from the Lead.
 */
export async function convertLeadInto(leadId: string, contactId: string, overwrite = false): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!/^\d+$/.test(leadId) || !/^\d+$/.test(contactId)) throw new ZohoError("convertLeadInto needs Zoho record IDs");
  await assertWritable();
  const res = await zohoFetch<{ data?: (ZohoBody & { Contacts?: unknown })[] }>(`/Leads/${leadId}/actions/convert`, {
    method: "POST",
    body: { data: [{ overwrite, notify_lead_owner: false, notify_new_entity_owner: false, Contacts: { id: contactId } }] },
  });
  const r = res?.data?.[0];
  if (r && (r.status === "success" || r.Contacts)) return { ok: true };
  return { ok: false, message: `${r?.code ?? "NO_RESPONSE"}: ${r?.message ?? "no result from Zoho"}` };
}

/** A Note on a record (Notes related list): free text staff see on the record, no layout field needed. */
export async function addNote(module: string, id: string, title: string, content: string): Promise<WriteResult> {
  if (!/^\d+$/.test(id)) throw new ZohoError(`Not a Zoho record ID: ${id}`);
  await assertWritable();
  const res = await zohoFetch<WriteResponse>(`/${module}/${id}/Notes`, { method: "POST", body: { data: [{ Note_Title: title.slice(0, 120), Note_Content: content.slice(0, 30000) }] } });
  return results(res, 1)[0];
}

/**
 * Sends an email from Zoho CRM, filed under the record's Emails (so staff see it there). `from` must
 * be an address Zoho lets this user send as (their own, or a verified organization email). Needs the
 * ZohoCRM.send_mail.all.CREATE scope on the refresh token.
 */
export async function sendMail(module: string, id: string, mail: { from: { name: string; email: string }; to: { name?: string; email: string }[]; subject: string; html: string }): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!/^\d+$/.test(id)) throw new ZohoError(`Not a Zoho record ID: ${id}`);
  await assertWritable();
  const res = await zohoFetch<WriteResponse>(`/${module}/${id}/actions/send_mail`, {
    method: "POST",
    body: { data: [{ from: { user_name: mail.from.name, email: mail.from.email }, to: mail.to.map((t) => ({ user_name: t.name ?? "", email: t.email })), subject: mail.subject, content: mail.html, mail_format: "html" }] },
  });
  const r = res?.data?.[0];
  return r && r.status === "success" ? { ok: true } : { ok: false, message: `${r?.code ?? "NO_RESPONSE"}: ${r?.message ?? "no result from Zoho"}` };
}

export async function getRecord(module: string, id: string): Promise<ZohoRecord | null> {
  if (!/^\d+$/.test(id)) throw new ZohoError(`Not a Zoho record ID: ${id}`);
  const res = await zohoFetch<{ data?: ZohoRecord[] }>(`/${module}/${id}`);
  return res?.data?.[0] ?? null;
}

/**
 * Quote a value for a COQL WHERE clause. COQL escapes a quote by doubling it, as SQL does
 * (O'Neil → 'O''Neil'); a backslash is an ordinary character. Checked in the sandbox on
 * 2026-12-08, including a value ending in a backslash and a quote-injection attempt.
 * (Email dedupe goes through upsert, not COQL.)
 */
export function coqlValue(v: string | number | boolean | null): string {
  if (v === null) return "null";
  if (typeof v !== "string") return String(v);
  return `'${v.replace(/'/g, "''")}'`;
}

/** COQL query (SELECT ... FROM module WHERE ... LIMIT ...). Reads are immediate, unlike Search. */
export async function coql(query: string): Promise<{ data: ZohoRecord[]; more: boolean }> {
  const res = await zohoFetch<{ data?: ZohoRecord[]; info?: { more_records?: boolean } }>("/coql", { method: "POST", body: { select_query: query } });
  return { data: res?.data ?? [], more: Boolean(res?.info?.more_records) };
}

/** Field definitions for a module (API names, types, picklist values). Needs a settings READ scope. */
export async function listFields(module: string) {
  const res = await zohoFetch<{ fields?: Record<string, unknown>[] }>("/settings/fields", { query: { module } });
  return res?.fields ?? [];
}
