"use server";
// Member portal server actions. Every action that touches an account starts with
// requireMember(): who the member is comes from the session cookie, never from the form.
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/rate-limit";
import { endSession, sendLoginCode, verifyLoginCode } from "@/lib/portal-auth";
import { billingPortalUrl, requireMember, groupRoster, memberBilling, memberRequests, type PortalMember, type RequestType, type MemberRequest } from "@/lib/portal-member";
import { demoRequest, readDemoState, writeDemoState } from "@/lib/portal-demo";
import { createRequest, CANCEL_REASONS, PLAN_CHOICES, ADDON_CHOICES } from "@/lib/requests";
import { REQUEST_ERRORS, type RequestErrorCode } from "@/lib/portal-errors";

const LOGIN_EMAIL = "nf_portal_login";
const DEMO_CODE = "nf_portal_demo_code";
const ip = async () => clientIp(await headers());

// ---------- sign-in ----------
export async function sendCodeAction(fd: FormData) {
  const email = String(fd.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const result = await sendLoginCode(email, await ip());
  if (result.status === "unavailable") redirect("/portal/login?error=unavailable");
  if (result.status === "slow") redirect("/portal/login?error=slow");
  const jar = await cookies();
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/portal", maxAge: 10 * 60 };
  jar.set(LOGIN_EMAIL, email, { ...opts, maxAge: 15 * 60 });
  // Demo only (codesOnScreen): the login page shows the code instead of an email.
  if (result.demoCode) jar.set(DEMO_CODE, result.demoCode, opts);
  else jar.delete({ name: DEMO_CODE, path: "/portal" });
  redirect("/portal/login?step=code");
}

export async function verifyCodeAction(fd: FormData) {
  const jar = await cookies();
  const email = jar.get(LOGIN_EMAIL)?.value;
  if (!email) redirect("/portal/login?error=expired");
  const result = await verifyLoginCode(email, String(fd.get("code") ?? ""), await ip());
  if (result === "ok") {
    jar.delete({ name: LOGIN_EMAIL, path: "/portal" });
    jar.delete({ name: DEMO_CODE, path: "/portal" });
    jar.delete("nf_portal_demo");
    jar.delete("nf_portal_demo_state");
    redirect("/portal");
  }
  redirect(result === "bad" ? "/portal/login?step=code&error=bad" : `/portal/login?error=${result}`);
}

export async function signOutAction() {
  await endSession();
  const jar = await cookies();
  jar.delete("nf_portal_demo");
  jar.delete("nf_portal_demo_state");
  redirect("/portal/login");
}

// ---------- billing ----------
export async function openBillingPortalAction() {
  const me = await requireMember();
  let url: string;
  try {
    url = await billingPortalUrl(me);
  } catch (err) {
    console.error("[portal] billing portal failed", err);
    redirect("/portal/billing?error=stripe");
  }
  redirect(url);
}

// ---------- account requests (staff approve them in /admin/requests) ----------
export type ActionResult = { ok: true } | { ok: false; error: string };
type SendResult = { ok: true } | { ok: false; code: RequestErrorCode };
type NewRequest = { type: RequestType; reason?: string; note?: string; details?: Record<string, unknown> };

async function send(me: PortalMember, r: NewRequest): Promise<SendResult> {
  if (me.demo) {
    // Demo: keep the request in this browser's demo cookie so the pages show it back.
    const state = await readDemoState(me.id);
    state.requests = [demoRequest(r.type, { reason: r.reason, note: r.note, details: (r.details as MemberRequest["details"]) ?? null }), ...state.requests];
    await writeDemoState(me.id, state);
    return { ok: true };
  }
  if (!me.memberId) return { ok: true };
  try {
    await createRequest({ memberId: me.memberId, type: r.type, reason: r.reason ?? null, note: r.note ?? null, details: r.details ?? null, source: "portal" });
    return { ok: true };
  } catch (err) {
    // createRequest refuses a second open cancellation; anything else is unexpected.
    if (r.type === "cancel" && /already an open cancellation/i.test((err as Error).message)) return { ok: false, code: "pending" };
    console.error("[portal] request failed", err);
    return { ok: false, code: "failed" };
  }
}

/** One live request of each kind: the console itself only blocks a second *open* cancellation. */
async function alreadyPending(me: PortalMember, type: RequestType) {
  const reqs = await memberRequests(me);
  return Boolean(reqs?.some((r) => r.type === type && (r.status === "open" || r.status === "waiting_member")));
}

const note = (v: unknown) => String(v ?? "").trim().slice(0, 2000) || undefined;

export async function requestCancelAction(input: { reason: string; note?: string }): Promise<ActionResult> {
  const me = await requireMember();
  if (me.kind !== "individual") return { ok: false, error: "Your membership is through your group. Ask to leave the group instead." };
  if (me.storage.some((s) => s.held)) return { ok: false, error: "Please return your hold tags before cancelling." };
  if (!CANCEL_REASONS.includes(input?.reason)) return { ok: false, error: "Please pick a reason." };
  if (await alreadyPending(me, "cancel")) return { ok: false, error: REQUEST_ERRORS.pending };
  if ((await memberBilling(me))?.endsOn) return { ok: false, error: "Your membership is already set to end. Contact Member Services if you want to change that." };
  const res = await send(me, { type: "cancel", reason: input.reason, note: note(input.note) });
  return res.ok ? res : { ok: false, error: REQUEST_ERRORS[res.code] };
}

export async function requestPlanChangeAction(fd: FormData) {
  const me = await requireMember();
  if (me.kind !== "individual") redirect("/portal");
  const plan = String(fd.get("plan") ?? "");
  const addons = [...new Set(fd.getAll("addons").map(String))].filter((a) => a !== "access24" && ADDON_CHOICES.some((x) => x.id === a));
  if (!PLAN_CHOICES.some((p) => p.key === plan)) redirect("/portal/membership/change?error=plan");
  if (await alreadyPending(me, "plan_change")) redirect("/portal/membership/change?error=pending");
  const res = await send(me, { type: "plan_change", note: note(fd.get("note")), details: { plan, addons } });
  if (!res.ok) redirect(`/portal/membership/change?error=${res.code}`);
  redirect("/portal/billing?requested=plan_change");
}

export async function requestLeaveGroupAction(fd: FormData) {
  const me = await requireMember();
  if (me.kind !== "group") redirect("/portal");
  if (await alreadyPending(me, "group_remove")) redirect("/portal/membership/cancel?error=pending");
  const res = await send(me, { type: "group_remove", note: note(fd.get("note")) });
  if (!res.ok) redirect(`/portal/membership/cancel?error=${res.code}`);
  redirect("/portal?requested=group_remove");
}

/** Group contact asks staff to remove someone from the group. */
export async function requestRemoveFromGroupAction(fd: FormData) {
  const me = await requireMember();
  if (!me.isGroupContact) redirect("/portal");
  const roster = await groupRoster(me);
  const who = roster.find((r) => r.id === String(fd.get("who") ?? "") && r.id !== me.memberId)?.name;
  if (!who) redirect("/portal/group?error=pick");
  const extra = note(fd.get("note"));
  const res = await send(me, { type: "other", note: `Group contact asks to remove ${who} from ${me.groupName}.${extra ? `\n${extra}` : ""}`.slice(0, 2000) });
  if (!res.ok) redirect(`/portal/group?error=${res.code}`);
  redirect("/portal/group?requested=1");
}
