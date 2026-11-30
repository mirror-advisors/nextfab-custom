// Append-only audit log. Every staff write and every money action goes through here.
import { db } from "./store";
import type { Staff } from "./auth";

export type AuditEntry = {
  action: string; // e.g. "refund", "coupon.create", "member.update"
  summary: string; // one line a person can read
  target_type?: string;
  target_id?: string;
  member_id?: string | null;
  amount?: number | null;
  stripe_id?: string | null;
  before?: unknown;
  after?: unknown;
};

export async function audit(staff: Staff, e: AuditEntry) {
  try {
    await db.insert("audit_log", {
      staff_id: staff.id,
      staff_name: staff.name,
      action: e.action,
      summary: e.summary,
      target_type: e.target_type ?? null,
      target_id: e.target_id ?? null,
      member_id: e.member_id ?? null,
      amount: e.amount ?? null,
      stripe_id: e.stripe_id ?? null,
      before: e.before ?? null,
      after: e.after ?? null,
    });
  } catch (err) {
    // Never lose the action because logging failed, but make it loud.
    console.error("[audit] failed to write", e.action, err);
  }
}

/** Only the fields that changed, for before/after columns. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    if (k === "updated_at") continue;
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) {
      b[k] = before[k] ?? null;
      a[k] = after[k] ?? null;
    }
  }
  return { before: b, after: a, changed: Object.keys(a) };
}
