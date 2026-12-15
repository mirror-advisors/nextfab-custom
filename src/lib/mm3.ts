// MM3 (NextFab's member/badge system) through the MM3-Zoho bridge, the same two calls
// Zoho's own new-Contact function makes:
//   1. GET  {bridge}/new-member-number           → a new member number (PKID), plain text
//   2. POST {bridge}/new-mm3-member  {zoho_id, member_number} → { mm3_id, username }
// then Member_Number_PKID, MM3_ID and Login_Username go onto the Zoho Contact.
//
// The bridge talks to live MM3, so it's off unless MM3_ENABLED=1, MM3_BRIDGE_URL and
//   MM3_BRIDGE_KEY are set, and a non-local bridge also needs MM3_ALLOW_LIVE=1.
//   For local tests run scripts/fake-mm3-bridge.mjs.
// MM3_TESTING=1 adds "testing": true to new-mm3-member, which the bridge answers without
//   creating an MM3 member. The app then saves nothing from the answer (no MM3_ID, login or
//   mmid) and only records it in zoho_state. new-member-number is still a real call.
// The key goes in the URL (zproxy_key), as the bridge expects. Never log the URL.
//
// Safe to repeat: the PKID is saved on the Contact before MM3 is called and reused after,
// so a retry never asks for a second number (which would mean a second MM3 member).
import "server-only";
import { db, DuplicateError, type Row } from "./store";
import * as zoho from "./zoho";

const base = () => (process.env.MM3_BRIDGE_URL ?? "").replace(/\/+$/, "");
const isLocal = (u: string) => { try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(u).hostname); } catch { return false; } };

export const mm3Testing = () => process.env.MM3_TESTING === "1";

export function mm3Enabled(): boolean {
  if (process.env.MM3_ENABLED !== "1" || !base() || !process.env.MM3_BRIDGE_KEY || !zoho.zohoConfigured()) return false;
  return isLocal(base()) || process.env.MM3_ALLOW_LIVE === "1";
}

async function bridge(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<Response> {
  const url = new URL(`${base()}${path}`);
  url.searchParams.set("zproxy_key", process.env.MM3_BRIDGE_KEY!);
  return fetch(url, {
    method: init.method,
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
}

// One run per member at a time (the sync push can fire twice for one save), via a row in
// zoho_state; a lock older than five minutes is from a crashed run and is taken over.
async function withLock<T>(memberId: string, run: () => Promise<T>): Promise<T | null> {
  const name = `mm3-lock:${memberId}`;
  try {
    await db.rawInsert("zoho_state", { name, value: new Date().toISOString() });
  } catch (e) {
    if (!(e instanceof DuplicateError)) throw e;
    const held = await db.findOne("zoho_state", { name });
    if (held && Date.now() - Date.parse(String(held.value)) < 5 * 60_000) return null;
    if (held) await db.rawUpdate("zoho_state", held.id, { value: new Date().toISOString() });
  }
  try {
    return await run();
  } finally {
    const held = await db.findOne("zoho_state", { name }).catch(() => null);
    if (held) await db.remove("zoho_state", held.id).catch(() => {});
  }
}

/** Waits (up to `ms`) for another run's MM3 lock on this member to clear. */
export async function waitForMm3(memberId: string, ms = 90_000) {
  const name = `mm3-lock:${memberId}`;
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 1_000))) {
    const held = await db.findOne("zoho_state", { name }).catch(() => null);
    if (!held) return;
  }
}

/** Whether MM3 has ever been asked about this member (ok or error), from the note each run leaves. */
export async function mm3Attempted(memberId: string) {
  return Boolean(await db.findOne("zoho_state", { name: `mm3:${memberId}` }).catch(() => null));
}

async function remember(memberId: string, value: string) {
  const name = `mm3:${memberId}`;
  const r = await db.findOne("zoho_state", { name }).catch(() => null);
  if (r) await db.rawUpdate("zoho_state", r.id, { value });
  else await db.rawInsert("zoho_state", { name, value }).catch(() => {});
}

export type Mm3Result =
  | { ok: true; mm3Id: string; created: boolean }
  | { ok: false; error: string }
  | { ok: true; skipped: string }
  | { ok: true; testing: string };

/** Give a member an MM3 member and number, if they don't have one. `zohoId`: their Contact. */
export async function ensureMm3Member(member: Row, zohoId: string): Promise<Mm3Result> {
  if (!mm3Enabled()) return { ok: true, skipped: "MM3 is off" };
  const res = await withLock(String(member.id), async (): Promise<Mm3Result> => {
    const contact = await zoho.getRecord("Contacts", zohoId);
    if (!contact) return { ok: false, error: `Zoho Contact ${zohoId} not found` };
    if (contact.MM3_ID) {
      if (!member.mmid) await db.rawUpdate("members", member.id, { mmid: String(contact.MM3_ID) });
      return { ok: true, mm3Id: String(contact.MM3_ID), created: false };
    }

    let pkid = contact.Member_Number_PKID ? Number(contact.Member_Number_PKID) : null;
    if (!pkid) {
      const r = await bridge("/new-member-number", { method: "GET" });
      const text = (await r.text()).trim();
      if (!r.ok || !/^\d{1,5}$/.test(text)) return { ok: false, error: `Bridge new-member-number: HTTP ${r.status} ${text.slice(0, 120)}` };
      pkid = Number(text);
      // Saved before MM3 is called, so a retry reuses this number.
      const [w] = await zoho.updateRecords("Contacts", [{ id: zohoId, Member_Number_PKID: pkid }], { trigger: [] });
      if (!w.ok) return { ok: false, error: `Saving member number ${pkid} on the Contact: ${w.code} ${w.message}` };
    }

    const testing = mm3Testing();
    // As text, like NextFab's Zoho function (it passes the bridge's plain-text reply straight
    // back) and Matt's example; a number got HTTP 500 "New member failed" in production.
    const r = await bridge("/new-mm3-member", { method: "POST", body: { zoho_id: zohoId, member_number: String(pkid), ...(testing && { testing: true }) } });
    const text = await r.text();
    // MM3 answers 409 when a member with exactly this name and email already exists.
    if (r.status === 409) return { ok: false, error: `MM3 already has a member with this name and email (409). Link them by hand. ${text.slice(0, 200)}` };
    // Test call: nothing was created in MM3, so nothing is saved.
    if (testing) return r.ok ? { ok: true, testing: `HTTP ${r.status} ${text.slice(0, 300)}` } : { ok: false, error: `Bridge new-mm3-member (testing): HTTP ${r.status} ${text.slice(0, 200)}` };
    let body: { mm3_id?: string | number; username?: string } = {};
    try { body = JSON.parse(text); } catch { /* reported below */ }
    if (!r.ok || !body.mm3_id) return { ok: false, error: `Bridge new-mm3-member: HTTP ${r.status} ${text.slice(0, 200)}` };

    const mm3Id = String(body.mm3_id);
    const [w] = await zoho.updateRecords("Contacts", [{ id: zohoId, MM3_ID: mm3Id, ...(body.username && { Login_Username: body.username }) }], { trigger: [] });
    if (!w.ok) return { ok: false, error: `MM3 member ${mm3Id} created, but saving it on the Contact failed: ${w.code} ${w.message}` };
    await db.rawUpdate("members", member.id, { mmid: mm3Id });
    return { ok: true, mm3Id, created: true };
  });
  const out: Mm3Result = res ?? { ok: true, skipped: "already running" };
  if (!("skipped" in out)) {
    const note = !out.ok ? `error ${out.error}` : "testing" in out ? `testing ${out.testing}` : `ok ${out.mm3Id}`;
    await remember(String(member.id), note.slice(0, 500));
  }
  if (!out.ok) console.error("[mm3]", member.id, out.error);
  return out;
}
