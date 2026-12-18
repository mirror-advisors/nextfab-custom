// Data access layer. Uses Supabase when NEXT_PUBLIC_SUPABASE_URL +
// SUPABASE_SERVICE_ROLE_KEY are set; otherwise falls back to a local JSON file
// (.data/db.json) so the prototype runs with zero setup.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";

export type Row = Record<string, unknown> & { id: string; created_at: string };
export type Table =
  | "groups"
  | "courses"
  | "coupons"
  | "signups"
  | "members"
  | "junior_members"
  | "leads"
  | "lead_visits"
  | "lead_status_history"
  | "access24_requests"
  | "access24_safety_calls"
  | "staff"
  | "audit_log"
  | "inbox_state"
  | "member_requests"
  | "ai_notes"
  | "ai_calls"
  | "portal_login_codes"
  | "site_banner"
  | "zoho_token"
  | "zoho_links"
  | "zoho_state"
  | "gift_cards";

type ListOpts = { eq?: Record<string, unknown>; order?: string; ascending?: boolean; limit?: number };

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const usingSupabase = Boolean(SB_URL && SB_KEY);

let sb: SupabaseClient | null = null;
function supabase() {
  if (!sb) sb = createClient(SB_URL!, SB_KEY!, { auth: { persistSession: false } });
  return sb;
}

export class DuplicateError extends Error {}

// ---------- local JSON fallback ----------
const DATA_DIR = path.join(process.cwd(), ".data");
const DB_FILE = path.join(DATA_DIR, "db.json");
export type LocalDb = Partial<Record<Table, Row[]>>;
let cache: LocalDb | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<LocalDb> {
  if (cache) return cache;
  try {
    cache = JSON.parse(await fs.readFile(DB_FILE, "utf8"));
  } catch {
    cache = {};
    const { seed } = await import("./seed");
    for (const [t, rows] of Object.entries(seed)) {
      cache[t as Table] = rows.map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }) as Row);
    }
    await persist();
  }
  return cache!;
}
async function persist() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DB_FILE, JSON.stringify(cache, null, 2));
}
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}
const matches = (r: Row, eq?: Record<string, unknown>) =>
  !eq || Object.entries(eq).every(([k, v]) => (r[k] ?? null) === (v ?? null));

// Unique keys enforced in both backends (Postgres has the same unique indexes).
const UNIQUE: Partial<Record<Table, string[]>> = { members: ["email"], leads: ["email"], courses: ["slug"], coupons: ["code"], staff: ["email"], inbox_state: ["item_key"], ai_notes: ["cache_key"], zoho_token: ["name"], zoho_state: ["name"] };

// ---------- automatic audit of staff writes ----------
// Any insert/update/delete made while a staff member is signed in (admin pages and
// their server actions) is written to audit_log with the changed fields. Public
// flows (sign-up form, portal) have no staff session and are not logged here.
const NOT_AUDITED: Table[] = ["audit_log", "inbox_state", "staff", "ai_notes", "ai_calls", "portal_login_codes", "zoho_token", "zoho_links", "zoho_state"];
async function autoAudit(op: "create" | "update" | "delete", table: Table, row: Row | null, before: Row | null, patch?: Record<string, unknown>) {
  if (NOT_AUDITED.includes(table)) return;
  try {
    const { currentStaff } = await import("./auth");
    const staff = await currentStaff().catch(() => null);
    if (!staff) return;
    const after: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
    if (op === "update" && patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (k === "updated_at") continue;
        if (JSON.stringify(before?.[k] ?? null) !== JSON.stringify(v ?? null)) { after[k] = v ?? null; prev[k] = before?.[k] ?? null; }
      }
      if (!Object.keys(after).length) return;
    }
    const target = row ?? before;
    const label = target ? String(target.name ?? `${target.first_name ?? ""} ${target.last_name ?? ""}`.trim() ?? "") : "";
    const memberId = table === "members" ? target?.id : (target?.member_id as string | undefined);
    const what = table.replace(/_/g, " ").replace(/s$/, "");
    await db.insert("audit_log", {
      staff_id: staff.id, staff_name: staff.name, action: `${table}.${op}`,
      summary: op === "update" ? `Changed ${what}${label ? ` ${label}` : ""}: ${Object.keys(after).join(", ")}` : `${op === "create" ? "Created" : "Deleted"} ${what}${label ? ` ${label}` : ""}`,
      target_type: table, target_id: target?.id ?? null, member_id: memberId ?? null,
      before: op === "update" ? prev : op === "delete" ? before : null,
      after: op === "update" ? after : op === "create" ? row : null,
    });
  } catch (err) {
    console.error("[audit] auto-audit failed", table, op, err);
  }
}

// ---------- public API ----------
// Staff and sign-up saves of members, leads and groups are sent on to Zoho CRM (when ZOHO_SYNC=1).
// raw* writes skip this on purpose: the Zoho → app sync uses them, so nothing echoes back.
const ZOHO_SYNCED: Table[] = ["members", "leads", "groups"];
async function syncToZoho(table: Table, id: string, patch: Record<string, unknown> | null) {
  if (!ZOHO_SYNCED.includes(table) || process.env.ZOHO_SYNC !== "1") return;
  try {
    const { queueZohoPush } = await import("./zoho-sync");
    await queueZohoPush(table as "members" | "leads" | "groups", id, patch);
  } catch (e) {
    console.error("[zoho-sync] couldn't queue", table, id, (e as Error).message);
  }
}

export const db = {
  async list(table: Table, opts: ListOpts = {}): Promise<Row[]> {
    const order = opts.order ?? "created_at";
    const asc = opts.ascending ?? false;
    if (usingSupabase) {
      let q = supabase().from(table).select("*");
      if (opts.eq) q = q.match(opts.eq as Record<string, string>);
      q = q.order(order, { ascending: asc });
      if (opts.limit) q = q.limit(opts.limit);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data as Row[];
    }
    const all = (await load())[table] ?? [];
    const rows = all.filter((r) => matches(r, opts.eq));
    rows.sort((a, b) => {
      const x = String(a[order] ?? ""), y = String(b[order] ?? "");
      return asc ? x.localeCompare(y) : y.localeCompare(x);
    });
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  },

  /** Rows created at or after `since` (ISO time). */
  async countSince(table: Table, since: string): Promise<number> {
    if (usingSupabase) {
      const { count, error } = await supabase().from(table).select("id", { count: "exact", head: true }).gte("created_at", since);
      if (error) throw new Error(error.message);
      return count ?? 0;
    }
    return ((await load())[table] ?? []).filter((r) => String(r.created_at) >= since).length;
  },

  async get(table: Table, id: string): Promise<Row | null> {
    if (!id) return null;
    return this.findOne(table, { id });
  },

  async findOne(table: Table, eq: Record<string, unknown>): Promise<Row | null> {
    if (usingSupabase) {
      const { data, error } = await supabase().from(table).select("*").match(eq as Record<string, string>).limit(1).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as Row) ?? null;
    }
    return ((await load())[table] ?? []).find((r) => matches(r, eq)) ?? null;
  },

  async insert(table: Table, data: Record<string, unknown>): Promise<Row> {
    const row = await this.rawInsert(table, data);
    await autoAudit("create", table, row, null);
    await syncToZoho(table, row.id, null);
    return row;
  },

  async rawInsert(table: Table, data: Record<string, unknown>): Promise<Row> {
    if (usingSupabase) {
      const { data: row, error } = await supabase().from(table).insert(data).select("*").single();
      if (error) {
        if (error.code === "23505") throw new DuplicateError(error.message);
        throw new Error(error.message);
      }
      return row as Row;
    }
    return locked(async () => {
      const d = await load();
      const rows = (d[table] ??= []);
      for (const k of UNIQUE[table] ?? []) {
        if (data[k] && rows.some((r) => r[k] === data[k])) throw new DuplicateError(`${table}.${k} already exists`);
      }
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...data } as Row;
      rows.push(row);
      await persist();
      return row;
    });
  },

  async update(table: Table, id: string, patch: Record<string, unknown>): Promise<Row> {
    const before = NOT_AUDITED.includes(table) ? null : await this.get(table, id);
    const row = await this.rawUpdate(table, id, patch);
    if (!NOT_AUDITED.includes(table)) await autoAudit("update", table, row, before, patch);
    await syncToZoho(table, id, patch);
    return row;
  },

  async rawUpdate(table: Table, id: string, patch: Record<string, unknown>): Promise<Row> {
    const p = { ...patch, updated_at: new Date().toISOString() };
    if (usingSupabase) {
      const { data, error } = await supabase().from(table).update(p).eq("id", id).select("*").single();
      if (error) {
        if (error.code === "23505") throw new DuplicateError(error.message);
        throw new Error(error.message);
      }
      return data as Row;
    }
    return locked(async () => {
      const rows = (await load())[table] ?? [];
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) throw new Error(`${table} ${id} not found`);
      for (const k of UNIQUE[table] ?? []) {
        if (p[k as keyof typeof p] && rows.some((r) => r.id !== id && r[k] === p[k as keyof typeof p]))
          throw new DuplicateError(`${table}.${k} already exists`);
      }
      rows[i] = { ...rows[i], ...p };
      await persist();
      return rows[i];
    });
  },

  async remove(table: Table, id: string) {
    const before = NOT_AUDITED.includes(table) ? null : await this.get(table, id);
    await this.rawRemove(table, id);
    if (before) await autoAudit("delete", table, null, before);
  },

  async rawRemove(table: Table, id: string) {
    if (usingSupabase) {
      const { error } = await supabase().from(table).delete().eq("id", id);
      if (error) throw new Error(error.message);
      return;
    }
    await locked(async () => {
      const d = await load();
      d[table] = (d[table] ?? []).filter((r) => r.id !== id);
      await persist();
    });
  },
};

/**
 * A step that must be atomic: a Postgres function on Supabase (see supabase/migrations),
 * or `local` run against the JSON store under the same lock as every other write.
 */
export async function atomic<T>(fn: string, args: Record<string, unknown>, local: (d: LocalDb) => T): Promise<T> {
  if (usingSupabase) {
    const { data, error } = await supabase().rpc(fn, args);
    if (error) throw new Error(error.message);
    return data as T;
  }
  return locked(async () => {
    const out = local(await load());
    await persist();
    return out;
  });
}

// ---------- file storage ----------
const BUCKET = "member-files";
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

export async function saveFile(folder: string, file: Blob, name: string): Promise<string> {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  const key = `${folder}/${crypto.randomUUID()}-${safe}`;
  const buf = Buffer.from(await file.arrayBuffer());
  if (usingSupabase) {
    const { error } = await supabase().storage.from(BUCKET).upload(key, buf, { contentType: file.type || undefined });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    return key;
  }
  const full = path.join(UPLOAD_DIR, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buf);
  return key;
}

/** URL staff can open (signed for Supabase, admin-protected route locally). */
export async function fileUrl(key: unknown): Promise<string | null> {
  if (!key || typeof key !== "string") return null;
  if (usingSupabase) {
    const { data } = await supabase().storage.from(BUCKET).createSignedUrl(key, 60 * 60);
    return data?.signedUrl ?? null;
  }
  return `/api/files/${key}`;
}

/** The bytes of an uploaded file (server only), e.g. to have the AI read a document. */
export async function readStoredFile(key: string): Promise<{ bytes: Buffer; type: string }> {
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  const guess = ({ pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic" } as Record<string, string>)[ext] ?? "application/octet-stream";
  if (usingSupabase) {
    const { data, error } = await supabase().storage.from(BUCKET).download(key);
    if (error || !data) throw new Error(`Couldn't read the file: ${error?.message ?? "not found"}`);
    return { bytes: Buffer.from(await data.arrayBuffer()), type: data.type || guess };
  }
  return { bytes: await readLocalFile(key), type: guess };
}

export async function readLocalFile(key: string) {
  const full = path.join(UPLOAD_DIR, key);
  if (!full.startsWith(UPLOAD_DIR + path.sep)) throw new Error("bad path");
  return fs.readFile(full);
}

export const newToken = () => crypto.randomBytes(24).toString("base64url");
export const normEmail = (e: unknown) => String(e ?? "").trim().toLowerCase();
