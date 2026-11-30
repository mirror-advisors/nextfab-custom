// Member portal sign-in and session. Server-only.
//
// Sign-in: the member types their email; if it belongs to a member we email a 6-digit
// code (10 minutes, 5 tries, one use, rate-limited). The page says the same thing either
// way, so it never reveals who is a member. A correct code sets a signed HTTP-only cookie:
//   nf_member = "<memberId>.<expiresMs>.<hmac of 'portal:<memberId>.<expiresMs>'>"
// The "portal:" prefix keeps a staff cookie (same secret, same shape) from ever passing
// as a member cookie, and the other way round.
//
// Every portal page AND server action resolves the member from this cookie. Email,
// member ID and Stripe customer are never taken from the browser.
import "server-only";
import crypto from "crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { db, normEmail, type Row } from "./store";
import { sessionSecret } from "./auth";
import { rateLimit } from "./rate-limit";
import { mailConfigured, sendEmail } from "./mailer";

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

/** False in production until an email provider is connected: sign-in can't work without one. */
export const signInAvailable = () => mailConfigured();

// (Filtered in code: Supabase's eq can't match NULL.)
async function unusedCodes(email: string) {
  return (await db.list("portal_login_codes", { eq: { email }, order: "created_at", limit: 10 })).filter((r) => !r.used_at);
}

export type SendResult = "sent" | "slow" | "unavailable";

/** Emails a code if the address belongs to a member. Returns "sent" either way. */
export async function sendLoginCode(rawEmail: string, ip = "unknown"): Promise<SendResult> {
  if (!signInAvailable()) return "unavailable";
  const email = normEmail(rawEmail);
  if (!email.includes("@")) return "sent";
  if (!rateLimit(`portal-code:${email}`, 3, 15 * 60_000) || !rateLimit(`portal-code-ip:${ip}`, 10, 15 * 60_000)) return "slow";

  const member = await db.findOne("members", { email });
  if (!member) return "sent";

  // Only the newest code works.
  for (const old of await unusedCodes(email)) {
    await db.rawUpdate("portal_login_codes", old.id, { used_at: new Date().toISOString() });
  }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await db.rawInsert("portal_login_codes", {
    email, member_id: member.id, code_hash: codeHash(email, code), ip,
    expires_at: new Date(Date.now() + CODE_MS).toISOString(), attempts: 0, used_at: null,
  });
  await sendEmail({
    to: email,
    subject: `${code} is your NextFab sign-in code`,
    text: `Your NextFab member portal sign-in code is ${code}.\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
  });
  return "sent";
}

export type VerifyResult = "ok" | "bad" | "expired" | "slow";

/** Checks the code and, if right, signs the member in. */
export async function verifyLoginCode(rawEmail: string, rawCode: string, ip = "unknown"): Promise<VerifyResult> {
  const email = normEmail(rawEmail);
  const code = String(rawCode ?? "").replace(/\D/g, "");
  if (!rateLimit(`portal-verify-ip:${ip}`, 30, 15 * 60_000)) return "slow";
  const [row] = await unusedCodes(email);
  if (!row) return "expired";
  if (Date.parse(String(row.expires_at)) < Date.now() || Number(row.attempts) >= MAX_TRIES) {
    await db.rawUpdate("portal_login_codes", row.id, { used_at: new Date().toISOString() });
    return "expired";
  }
  if (code.length !== 6 || !sameString(codeHash(email, code), String(row.code_hash))) {
    const attempts = Number(row.attempts) + 1;
    await db.rawUpdate("portal_login_codes", row.id, { attempts, ...(attempts >= MAX_TRIES ? { used_at: new Date().toISOString() } : {}) });
    return attempts >= MAX_TRIES ? "expired" : "bad";
  }
  await db.rawUpdate("portal_login_codes", row.id, { used_at: new Date().toISOString() });
  await startSession(String(row.member_id));
  return "ok";
}

async function startSession(memberId: string) {
  const exp = String(Date.now() + SESSION_MS);
  (await cookies()).set(MEMBER_COOKIE, `${memberId}.${exp}.${hmac(`portal:${memberId}.${exp}`)}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_MS / 1000,
  });
}

export async function endSession() {
  (await cookies()).delete(MEMBER_COOKIE);
}

/** The signed-in member's record for this request, or null. */
export const sessionMember = cache(async (): Promise<Row | null> => {
  const raw = (await cookies()).get(MEMBER_COOKIE)?.value;
  if (!raw) return null;
  const [id, exp, sig] = raw.split(".");
  if (!id || !exp || !sig || !sameString(hmac(`portal:${id}.${exp}`), sig)) return null;
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs < Date.now() || expMs > Date.now() + SESSION_MS + 60_000) return null;
  return db.get("members", id);
});
