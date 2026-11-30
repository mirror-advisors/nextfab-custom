"use server";
// Server actions behind the AI buttons in the staff console. Every one checks the staff
// member's role, rate-limits per person, and returns a plain result the page can show.
import { can, requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/store";
import { rateLimit } from "@/lib/rate-limit";
import { aiEnabled, AiError, type Saved } from "@/lib/ai";
import { draftRequestReply, loadMemberFacts, memberBrief, weeklySummary, type MemberBrief, type RequestDraft, type WeeklySummary } from "@/lib/ai-features";
import { weekLabel, weeklyFacts } from "@/lib/weekly";

export type AiResult<T> = { ok: true; data: Saved<T> } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function guard(perm: Parameters<typeof requireStaff>[0]) {
  const staff = await requireStaff(perm);
  if (!aiEnabled()) throw new AiError("AI is switched off.");
  if (!rateLimit(`ai:${staff.id}`, 20, 60_000) || !rateLimit(`ai-hour:${staff.id}`, 200, 3_600_000)) throw new AiError("That's a lot of AI requests. Wait a minute and try again.");
  return staff;
}
const fail = (err: unknown): { ok: false; error: string } => {
  if (!(err instanceof AiError)) console.error("[ai] action failed", err);
  return { ok: false, error: err instanceof AiError ? err.message : "Something went wrong asking the AI. Try again." };
};

export async function aiMemberBrief(memberId: string, fresh = false): Promise<AiResult<MemberBrief>> {
  try {
    await guard("view_members");
    if (!UUID.test(memberId)) throw new AiError("Unknown member.");
    return { ok: true, data: await memberBrief(memberId, await loadMemberFacts(memberId), fresh) };
  } catch (err) { return fail(err); }
}

export async function aiRequestDraft(requestId: string, fresh = false): Promise<AiResult<RequestDraft>> {
  try {
    await guard("approve_requests");
    if (!UUID.test(requestId)) throw new AiError("Unknown request.");
    const req = await db.get("member_requests", requestId);
    const member = req ? await db.get("members", String(req.member_id)) : null;
    if (!req || !member) throw new AiError("Request not found.");
    return { ok: true, data: await draftRequestReply(req, member, fresh) };
  } catch (err) { return fail(err); }
}

export async function aiWeekly(fresh = false): Promise<AiResult<WeeklySummary>> {
  try {
    const staff = await guard("reports");
    const money = can(staff, "view_revenue");
    const facts = await weeklyFacts(money);
    // Summaries with money in them are saved separately from ones without.
    return { ok: true, data: await weeklySummary(facts, `${weekLabel()}${money ? ":money" : ""}`, fresh) };
  } catch (err) { return fail(err); }
}

/** Logged when staff copy or use an AI draft, so the audit log shows AI was involved. */
export async function aiLogUse(what: "member_message" | "weekly_summary", targetId: string, memberId?: string) {
  const staff = await requireStaff();
  if (!rateLimit(`ai-log:${staff.id}`, 30, 60_000)) return;
  // Server actions can be called with anything; only log the two known events.
  if ((what !== "member_message" && what !== "weekly_summary") || typeof targetId !== "string") return;
  const label = what === "member_message" ? "Copied the AI-drafted message to the member" : "Copied the AI weekly summary";
  await audit(staff, { action: `ai.${what}.copied`, summary: label, target_type: what === "member_message" ? "member" : "report", target_id: targetId.slice(0, 64), member_id: memberId && UUID.test(memberId) ? memberId : null });
}
