// Member portal sign-in and session. Server-only.
//
// Sign-in: the member types their email; if it belongs to a member we email a 6-digit
// code (10 minutes, 5 tries, one use; 3 codes per email per 15 minutes, counted in the
// database). Tries and use are claimed atomically. The page says the same thing either
// way, so it never reveals who is a member. A correct code sets a signed HTTP-only cookie:
//   nf_member = "<memberId>.<expiresMs>.<hmac of 'portal:<memberId>.<expiresMs>'>"
// The "portal:" prefix keeps a staff cookie (same secret, same shape) from ever passing
// as a member cookie, and the other way round.
//
// Demo mode (PORTAL_DEMO=1, Stripe not live): for demo addresses only (@example.com, or
// PORTAL_DEMO_EMAIL_DOMAIN) the code is shown on the page instead of emailed. Those
// sessions are marked ("<id>.<exp>.d.<hmac of 'portal-demo:…'>"), last 12 hours, and stop
// working as soon as demo codes are off. Every other address gets the same neutral answer.
//
// Every portal page AND server action resolves the member from this cookie. Email,
// member ID and Stripe customer are never taken from the browser.
import "server-only";
import crypto from "crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { atomic, db, normEmail, type Row } from "./store";
import { sessionSecret } from "./auth";
import { rateLimit } from "./rate-limit";
import { mailConfigured, sendEmail } from "./mailer";
import { demoEnabled } from "./portal-mock";
import { stripeMode } from "./integration";

export const MEMBER_COOKIE = "nf_member";
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;

const hmac = (v: string) => crypto.createHmac("sha256", sessionSecret()).update(v).digest("base64url");
const sameString = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const codeHash = (email: string, code: string) => hmac(`portal-code:${email}:${code}`);

// ---------- demo codes ----------
const DEMO_SESSION_MS = 12 * 60 * 60 * 1000;
export const demoDomain = () => (process.env.PORTAL_DEMO_EMAIL_DOMAIN || "example.com").trim().toLowerCase().replace(/^@/, "");
export const isDemoEmail = (email: string) => normEmail(email).endsWith(`@${demoDomain()}`);
/** Demo codes are on: PORTAL_DEMO=1 and Stripe isn't on live keys. */
export const demoCodesActive = () => demoEnabled() && stripeMode !== "live";
/**
 * Show this address's sign-in code on the page (no email). Demo addresses only: anyone who
 * types the address gets in, so it must never apply to a real person's email.
 */
export const codesOnScreen = (email: string) => demoCodesActive() && isDemoEmail(email);

/** Whether the sign-in form is offered at all: email is connected, or demo codes are on. */
export const signInAvailable = () => mailConfigured() || demoCodesActive();

const WINDOW_MS = 15 * 60_000;
const CODES_PER_EMAIL = 3;   // per 15 minutes, counted in the database (shared by all instances)
const CODES_PER_IP = 10;

// (Filtered in code: Supabase's eq can't match NULL.)
async function recentCodes(eq: Record<string, unknown>) {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  return (await db.list("portal_login_codes", { eq, order: "created_at", limit: 20 })).filter((r) => String(r.created_at) >= since);
}
async function unusedCodes(email: string) {
  return (await db.list("portal_login_codes", { eq: { email }, order: "created_at", limit: 10 })).filter((r) => !r.used_at);
}

// Atomic steps (Postgres functions in supabase/migrations/0008_portal_login.sql).
/** Claims one try on a live code: the new attempt count, or null if it's used, expired or out of tries. */
const claimAttempt = (id: string) =>
  atomic<number | null>("portal_claim_code_attempt", { p_id: id }, (d) => {
    const r = d.portal_login_codes?.find((x) => x.id === id);
    if (!r || r.used_at || Number(r.attempts) >= MAX_TRIES || Date.parse(String(r.expires_at)) <= Date.now()) return null;
    r.attempts = Number(r.attempts) + 1;
    r.updated_at = new Date().toISOString();
    return r.attempts as number;
  });
/** Marks a code used. True only for the one caller that actually used it. */
const spendCode = (id: string) =>
  atomic<boolean>("portal_use_code", { p_id: id }, (d) => {
    const r = d.portal_login_codes?.find((x) => x.id === id);
    if (!r || r.used_at) return false;
    r.used_at = r.updated_at = new Date().toISOString();
    return true;
  });

export type SendResult = { status: "sent"; demoCode?: string } | { status: "slow" } | { status: "unavailable" };

/** Emails a code if the address belongs to a member. Returns "sent" either way. */
export async function sendLoginCode(rawEmail: string, ip = "unknown"): Promise<SendResult> {
  if (!signInAvailable()) return { status: "unavailable" };
  const email = normEmail(rawEmail);
  if (!email.includes("@")) return { status: "sent" };
  // Cheap per-instance guard first (also covers emails that aren't members), then the real limits.
  if (!rateLimit(`portal-code-ip:${ip}`, CODES_PER_IP, WINDOW_MS)) return { status: "slow" };
  const [byEmail, byIp] = await Promise.all([recentCodes({ email }), ip === "unknown" ? [] : recentCodes({ ip })]);
  if (byEmail.length >= CODES_PER_EMAIL || byIp.length >= CODES_PER_IP) return { status: "slow" };
  // No way to deliver a code to a real address yet: same answer, nothing created.
  const onScreen = codesOnScreen(email);
  if (!mailConfigured() && !onScreen) return { status: "sent" };

  const member = await db.findOne("members", { email });
  if (!member) {
    // A dead row (already used, can't be guessed) so the per-email limit counts the same for
    // everyone; otherwise "too many tries" on the 4th request would reveal who is a member.
    await db.rawInsert("portal_login_codes", {
      email, member_id: null, code_hash: hmac(`unused:${crypto.randomUUID()}`), ip,
      expires_at: new Date().toISOString(), attempts: MAX_TRIES, used_at: new Date().toISOString(),
    });
    return { status: "sent" };
  }

  // Only the newest code works.
  for (const old of await unusedCodes(email)) await spendCode(old.id);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await db.rawInsert("portal_login_codes", {
    email, member_id: member.id, code_hash: codeHash(email, code), ip,
    expires_at: new Date(Date.now() + CODE_MS).toISOString(), attempts: 0, used_at: null,
  });
  if (mailConfigured() && !onScreen) {
    await sendEmail({
      to: email,
      subject: `${code} is your NextFab sign-in code`,
      text: `Your NextFab member portal sign-in code is ${code}.\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
    });
  }
  return { status: "sent", demoCode: onScreen ? code : undefined };
}

export type VerifyResult = "ok" | "bad" | "expired" | "slow";

/** Checks the code and, if right, signs the member in. */
export async function verifyLoginCode(rawEmail: string, rawCode: string, ip = "unknown"): Promise<VerifyResult> {
  const email = normEmail(rawEmail);
  const code = String(rawCode ?? "").replace(/\D/g, "");
  if (!rateLimit(`portal-verify-ip:${ip}`, 30, WINDOW_MS)) return "slow";
  const [row] = await unusedCodes(email);
  if (!row) return "expired";
  // Claim the try before looking at the guess: parallel guesses each use up one try.
  const attempts = await claimAttempt(row.id);
  if (attempts === null) return "expired";
  if (code.length !== 6 || !sameString(codeHash(email, code), String(row.code_hash))) {
    if (attempts >= MAX_TRIES) await spendCode(row.id);
    return attempts >= MAX_TRIES ? "expired" : "bad";
  }
  // Only one request can use the code, so it can't start two sessions.
  if (!(await spendCode(row.id))) return "expired";
  await startSession(String(row.member_id), codesOnScreen(email));
  return "ok";
}

async function startSession(memberId: string, demo: boolean) {
  const ms = demo ? DEMO_SESSION_MS : SESSION_MS;
  const exp = String(Date.now() + ms);
  const value = demo
    ? `${memberId}.${exp}.d.${hmac(`portal-demo:${memberId}.${exp}`)}`
    : `${memberId}.${exp}.${hmac(`portal:${memberId}.${exp}`)}`;
  (await cookies()).set(MEMBER_COOKIE, value, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: ms / 1000,
  });
}

export async function endSession() {
  (await cookies()).delete(MEMBER_COOKIE);
}

/** The signed-in member's record for this request, or null. */
export const sessionMember = cache(async (): Promise<Row | null> => {
  const raw = (await cookies()).get(MEMBER_COOKIE)?.value;
  if (!raw) return null;
  const parts = raw.split(".");
  const demo = parts.length === 4 && parts[2] === "d";
  if (!demo && parts.length !== 3) return null;
  const [id, exp] = parts, sig = parts[parts.length - 1];
  if (!id || !exp || !sig || !sameString(hmac(`${demo ? "portal-demo" : "portal"}:${id}.${exp}`), sig)) return null;
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs < Date.now() || expMs > Date.now() + (demo ? DEMO_SESSION_MS : SESSION_MS) + 60_000) return null;
  // A demo session only lasts while demo codes are on, and only for a demo address.
  if (demo && !demoCodesActive()) return null;
  const member = await db.get("members", id);
  if (demo && member && !isDemoEmail(String(member.email ?? ""))) return null;
  return member;
});
