"use server";
// Member portal server actions. Every action that touches an account starts with
// requireMember(): who the member is comes from the session cookie, never from the form.
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/rate-limit";
import { endSession, sendLoginCode, verifyLoginCode } from "@/lib/portal-auth";
import { billingPortalUrl, requireMember, groupRoster, memberBilling, memberRequests, type PortalMember } from "@/lib/portal-member";
import { createRequest, PortalApiError, type NewRequest } from "@/lib/portal-api";
import { CANCEL_REASONS, PLAN_CHOICES, ADDON_CHOICES } from "@/lib/requests";

const LOGIN_EMAIL = "nf_portal_login";
const ip = async () => clientIp(await headers());

// ---------- sign-in ----------
export async function sendCodeAction(fd: FormData) {
  const email = String(fd.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const result = await sendLoginCode(email, await ip());
  if (result === "unavailable") redirect("/portal/login?error=unavailable");
  if (result === "slow") redirect("/portal/login?error=slow");
  (await cookies()).set(LOGIN_EMAIL, email, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/portal", maxAge: 15 * 60 });
  redirect("/portal/login?step=code");
}

export async function verifyCodeAction(fd: FormData) {
  const jar = await cookies();
  const email = jar.get(LOGIN_EMAIL)?.value;
  if (!email) redirect("/portal/login?error=expired");
  const result = await verifyLoginCode(email, String(fd.get("code") ?? ""), await ip());
  if (result === "ok") {
    jar.delete(LOGIN_EMAIL);
    jar.delete("nf_portal_demo");
    redirect("/portal");
  }
  redirect(result === "bad" ? "/portal/login?step=code&error=bad" : `/portal/login?error=${result}`);
}

export async function signOutAction() {
  await endSession();
  (await cookies()).delete("nf_portal_demo");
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

// ---------- account requests (go to staff through the console API) ----------
export type ActionResult = { ok: true } | { ok: false, error: string };

async function send(r: NewRequest): Promise<ActionResult> {
  const me = await requireMember();
  if (me.demo) return { ok: true }; // demo personas have no record to attach a request to
  try {
    await createRequest(me.email, r);
    return { ok: true };
  } catch (err) {
    if (err instanceof PortalApiError) return { ok: false, error: err.message };
    console.error("[portal] request failed", err);
    return { ok: false, error: "Something went wrong sending your request. Please try again." };
  }
}

/** One live request of each kind: the console only blocks a second *open* cancellation. */
async function alreadyPending(me: PortalMember, type: NewRequest["type"]) {
  const reqs = await memberRequests(me);
  return Boolean(reqs?.some((r) => r.type === type && (r.status === "open" || r.status === "waiting_member")));
}
const PENDING_MSG = "You already have a request like this with Member Services. They'll reply on your home page.";

const note = (v: unknown) => String(v ?? "").trim().slice(0, 2000) || undefined;

export async function requestCancelAction(input: { reason: string; note?: string }): Promise<ActionResult> {
  const me = await requireMember();
  if (me.kind !== "individual") return { ok: false, error: "Your membership is through your group. Ask to leave the group instead." };
  if (me.storage.some((s) => s.held)) return { ok: false, error: "Please return your hold tags before cancelling." };
  if (!CANCEL_REASONS.includes(input.reason)) return { ok: false, error: "Please pick a reason." };
  if (await alreadyPending(me, "cancel")) return { ok: false, error: PENDING_MSG };
  const ends = (await memberBilling(me))?.endsOn;
  if (ends) return { ok: false, error: "Your membership is already set to end. Contact Member Services if you want to change that." };
  return send({ type: "cancel", reason: input.reason, note: note(input.note) });
}

export async function requestPlanChangeAction(fd: FormData) {
  const me = await requireMember();
  if (me.kind !== "individual") redirect("/portal");
  const plan = String(fd.get("plan") ?? "");
  const addons = fd.getAll("addons").map(String).filter((a) => ADDON_CHOICES.some((x) => x.id === a));
  if (!PLAN_CHOICES.some((p) => p.key === plan)) redirect("/portal/membership/change?error=plan");
  if (await alreadyPending(me, "plan_change")) redirect(`/portal/membership/change?error=${encodeURIComponent(PENDING_MSG)}`);
  const res = await send({ type: "plan_change", plan, addons, note: note(fd.get("note")) });
  if (!res.ok) redirect(`/portal/membership/change?error=${encodeURIComponent(res.error)}`);
  redirect("/portal/billing?requested=plan_change");
}

export async function requestLeaveGroupAction(fd: FormData) {
  const me = await requireMember();
  if (me.kind !== "group") redirect("/portal");
  if (await alreadyPending(me, "group_remove")) redirect(`/portal/membership/cancel?error=${encodeURIComponent(PENDING_MSG)}`);
  const res = await send({ type: "group_remove", note: note(fd.get("note")) });
  if (!res.ok) redirect(`/portal/membership/cancel?error=${encodeURIComponent(res.error)}`);
  redirect("/portal?requested=group_remove");
}

/** Group contact asks staff to remove someone from the group. */
export async function requestRemoveFromGroupAction(fd: FormData) {
  const me = await requireMember();
  if (!me.isGroupContact) redirect("/portal");
  const roster = await groupRoster(me);
  const who = roster.find((r) => r.id === String(fd.get("who") ?? "") && r.id !== me.memberId)?.name;
  if (!who) redirect("/portal/group?error=pick");
  const res = await send({ type: "other", note: `Group contact asks to remove ${who} from ${me.groupName}.${note(fd.get("note")) ? `\n${note(fd.get("note"))}` : ""}` });
  if (!res.ok) redirect(`/portal/group?error=${encodeURIComponent(res.error)}`);
  redirect("/portal/group?requested=1");
}
