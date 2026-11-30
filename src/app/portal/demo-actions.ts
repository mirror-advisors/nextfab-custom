"use server";
// Demo panel actions (PORTAL_DEMO=1 only). They change this browser's demo cookies and
// nothing else: no database, no Stripe.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { demoEnabled, PERSONAS, type PersonaId } from "@/lib/portal-mock";
import { currentMember } from "@/lib/portal-member";
import { clearDemoState, DEMO_PERSONA_COOKIE, demoStaffDecision, readDemoState, writeDemoState, type DemoState } from "@/lib/portal-demo";

const back = (fd: FormData) => {
  const b = String(fd.get("back") ?? "/portal");
  return b.startsWith("/portal") && !b.startsWith("//") ? b : "/portal";
};

/** The demo persona being viewed, or a redirect away if demo mode isn't on. */
async function demoMe() {
  const me = await currentMember();
  if (!demoEnabled() || !me?.demo) redirect("/portal/login");
  return me;
}

export async function demoSwitchAction(fd: FormData) {
  if (!demoEnabled()) redirect("/portal/login");
  const id = String(fd.get("persona") ?? "") as PersonaId;
  if (!(id in PERSONAS)) redirect("/portal");
  const jar = await cookies();
  jar.set(DEMO_PERSONA_COOKIE, id, { path: "/", sameSite: "lax", httpOnly: true });
  await clearDemoState();
  redirect("/portal");
}

const TOGGLES = ["failed", "noCard", "holdTags", "ends"] as const;

export async function demoToggleAction(fd: FormData) {
  const me = await demoMe();
  const key = String(fd.get("key") ?? "") as (typeof TOGGLES)[number];
  if (!TOGGLES.includes(key)) redirect(back(fd));
  const s: DemoState = await readDemoState(me.id);
  s[key] = !s[key];
  if (key === "noCard" && s.noCard) s.failed = false; // one billing problem at a time
  if (key === "failed" && s.failed) s.noCard = false;
  await writeDemoState(me.id, s);
  redirect(back(fd));
}

/** Play the staff side: decide the member's newest live request. */
export async function demoStaffAction(fd: FormData) {
  const me = await demoMe();
  const op = String(fd.get("op") ?? "");
  if (op !== "approve" && op !== "ask" && op !== "reject") redirect(back(fd));
  const s = await readDemoState(me.id);
  const i = s.requests.findIndex((r) => r.status === "open" || r.status === "waiting_member");
  if (i >= 0) {
    const decided = demoStaffDecision(s.requests[i], me, op);
    s.requests[i] = decided;
    if (decided.status === "approved" && decided.type === "cancel") s.ends = true;
    await writeDemoState(me.id, s);
  }
  redirect(back(fd));
}

export async function demoResetAction(fd: FormData) {
  await demoMe();
  await clearDemoState();
  redirect(back(fd));
}
