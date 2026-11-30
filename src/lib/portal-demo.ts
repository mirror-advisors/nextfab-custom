// Demo mode (PORTAL_DEMO=1): the scenario a presenter is showing, kept in a cookie so each
// viewer's clicks only change their own browser. Nothing here touches Stripe or the database.
//
// The demo panel (src/components/portal/DemoPanel.tsx) flips these switches; portal pages
// read the persona with them applied, so the real pages show each state.
import "server-only";
import { cookies } from "next/headers";
import { PERSONAS, type Persona, type PersonaId } from "./portal-mock";
import type { MemberRequest, RequestType } from "./portal-member";

export const DEMO_PERSONA_COOKIE = "nf_portal_demo";
const STATE_COOKIE = "nf_portal_demo_state";

export type DemoState = {
  failed: boolean;   // last renewal declined (individual only)
  noCard: boolean;   // no card on file (individual only)
  holdTags: boolean; // hold tags out: blocks cancelling
  ends: boolean;     // a cancellation was approved: membership has an end date
  requests: MemberRequest[];
};

/** The scenario each persona starts in. */
export function demoDefaults(id: PersonaId): DemoState {
  const p = PERSONAS[id];
  return {
    failed: p.billing?.alert === "failed",
    noCard: p.billing?.alert === "no-card",
    holdTags: p.storage.some((s) => s.held),
    ends: false,
    requests: [],
  };
}

export async function readDemoState(id: PersonaId): Promise<DemoState> {
  const raw = (await cookies()).get(STATE_COOKIE)?.value;
  if (raw) {
    try {
      const s = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (s && s.persona === id) return { ...demoDefaults(id), ...s.state, requests: Array.isArray(s.state?.requests) ? s.state.requests.slice(0, 6) : [] };
    } catch { /* fall through to defaults */ }
  }
  return demoDefaults(id);
}

export async function writeDemoState(id: PersonaId, state: DemoState) {
  // Notes are trimmed so the cookie stays well under the browser's 4 KB limit.
  const slim = { ...state, requests: state.requests.slice(0, 6).map((r) => ({ ...r, note: r.note?.slice(0, 200) ?? null, reply: r.reply?.slice(0, 200) ?? null })) };
  (await cookies()).set(STATE_COOKIE, Buffer.from(JSON.stringify({ persona: id, state: slim })).toString("base64url"), {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24,
  });
}

export async function clearDemoState() {
  (await cookies()).delete(STATE_COOKIE);
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d.slice(0, 10)}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** The persona as the pages should show it, with the demo switches applied. */
export function applyDemoState(p: Persona, s: DemoState): Persona {
  const out: Persona = { ...p, storage: p.storage.map((x) => ({ ...x, held: s.holdTags })) };
  if (s.holdTags && !out.storage.length) out.storage = [{ label: "Hold tag #204 · Shared rack C", held: true }];
  if (!s.holdTags) out.storage = [];
  if (p.billing) {
    const b = { ...p.billing, invoices: p.billing.invoices.map((i) => ({ ...i })) };
    const latest = b.invoices[0];
    if (latest) latest.status = s.failed ? "Failed" : "Paid";
    b.card = s.noCard ? undefined : p.billing.card ?? { brand: "visa", last4: "4242", exp: "08/28" };
    b.alert = s.noCard ? "no-card" : s.failed ? "failed" : undefined;
    b.endsOn = s.ends && b.nextCharge ? b.nextCharge.date : null;
    out.billing = b;
  }
  return out;
}

/** A request the demo member just "sent", shown back on their pages. */
export function demoRequest(type: RequestType, fields: { reason?: string | null; note?: string | null; details?: MemberRequest["details"] }): MemberRequest {
  return {
    id: `demo-${Date.now().toString(36)}`, type, status: "open",
    reason: fields.reason ?? null, note: fields.note ?? null, details: fields.details ?? null,
    reply: null, effective_date: null, created_at: new Date().toISOString(), decided_at: null,
  };
}

/** What "staff" do to the newest live request when the presenter clicks a reply button. */
export function demoStaffDecision(r: MemberRequest, p: Persona, op: "approve" | "ask" | "reject"): MemberRequest {
  const today = new Date().toISOString().slice(0, 10);
  const effective = r.type === "cancel" || r.type === "group_remove" ? p.billing?.nextCharge?.date ?? addDays(today, 30) : today;
  const reply = {
    approve: r.type === "cancel" ? "Done. Your membership ends at the end of your paid period. Thanks for making things with us!"
      : r.type === "plan_change" ? "Approved. Your new plan starts today and Stripe has updated your next charge."
      : "Done, we've taken care of it.",
    ask: "Quick question before we go ahead: can you stop by the front desk or call us this week?",
    reject: "We can't do this one as asked. Please contact Member Services so we can find another option.",
  }[op];
  return { ...r, status: op === "approve" ? "approved" : op === "ask" ? "waiting_member" : "rejected", reply, decided_at: op === "ask" ? null : new Date().toISOString(), effective_date: op === "approve" ? effective : null };
}
