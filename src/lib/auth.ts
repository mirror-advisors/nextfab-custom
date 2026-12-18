// Staff sign-in, roles and permissions for the staff console.
//
// Each staff member has their own row in `staff` with one role. A signed cookie
// (nf_staff = "<staffId>.<expiresMs>.<hmac>") identifies them; the middleware checks
// the signature on every /admin request (pages AND server actions), and every
// sensitive server action re-checks the role with requireStaff().
//
// Sign-in: each staff member has their own password (scrypt hash in staff.password_hash,
// set by a manager on the Staff page). On a developer's machine only, the shared
// ADMIN_PASSWORD also works for demo accounts without a password. Staff can also sign in
// with their Zoho account (staff-zoho-login.ts); sessions, roles and checks stay the same.
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "crypto";
import { db, normEmail, type Row } from "./store";

export const COOKIE = "nf_staff";
const SESSION_MS = 12 * 60 * 60 * 1000;
const PROD = process.env.NODE_ENV === "production";
export const sessionSecret = () => {
  const s = process.env.ADMIN_SECRET;
  // In production a real, separate signing secret is required: otherwise anyone who knows a
  // password (or the default) could forge a session for any staff member.
  if (PROD && (!s || s.length < 32 || s === process.env.ADMIN_PASSWORD)) throw new Error("ADMIN_SECRET must be set to a random value of 32+ characters in production.");
  return s || process.env.ADMIN_PASSWORD || "nextfab-dev-secret";
};
export const adminPassword = () => process.env.ADMIN_PASSWORD || "nextfab";
/** The shared demo password is for local development only. */
export const demoLoginAllowed = () => !PROD;
const sign = (v: string) => crypto.createHmac("sha256", sessionSecret()).update(v).digest("base64url");

export type Role = "front_desk" | "member_services" | "manager" | "it" | "read_only";
export const ROLES: Record<Role, string> = {
  front_desk: "Front desk",
  member_services: "Member Services",
  manager: "Manager",
  it: "IT",
  read_only: "Read-only",
};

// Mirrors the permissions table in the "NextFab Staff Admin — Plan" doc.
export type Perm =
  | "inbox" | "view_members" | "edit_members" | "create_records" | "retry_signup" | "send_links"
  | "view_payments" | "refund" | "coupons" | "approve_requests" | "approve_access24"
  | "reports" | "view_revenue" | "manage_staff" | "edit_website" | "manage_billing";

const PERMS: Record<Role, Perm[]> = {
  front_desk: ["inbox", "view_members", "edit_members", "create_records", "send_links"],
  member_services: ["inbox", "view_members", "edit_members", "create_records", "retry_signup", "send_links", "view_payments", "refund", "approve_requests", "reports", "edit_website", "manage_billing"],
  manager: ["inbox", "view_members", "edit_members", "create_records", "retry_signup", "send_links", "view_payments", "refund", "coupons", "approve_requests", "approve_access24", "reports", "view_revenue", "manage_staff", "edit_website", "manage_billing"],
  it: ["view_members"],
  read_only: ["reports", "view_revenue"],
};

export type Staff = { id: string; email: string; name: string; role: Role; refund_limit: number };

export const can = (s: Staff | null | undefined, p: Perm) => Boolean(s && PERMS[s.role]?.includes(p));

function toStaff(r: Row): Staff {
  return { id: r.id, email: String(r.email), name: String(r.name), role: r.role as Role, refund_limit: Number(r.refund_limit ?? 0) };
}

/** The signed-in staff member for this request, or null. */
export const currentStaff = cache(async (): Promise<Staff | null> => {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [id, exp, sig] = raw.split(".");
  if (!id || !exp || !sig) return null;
  const want = Buffer.from(sign(`${id}.${exp}`)), got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs < Date.now() || expMs > Date.now() + SESSION_MS + 60_000) return null;
  const row = await db.get("staff", id);
  if (!row || row.active === false) return null;
  return toStaff(row);
});

/** Kept for older call sites: true when any staff member is signed in. */
export async function isAdmin() {
  return Boolean(await currentStaff());
}

/** Use at the top of every page and server action. Redirects when not allowed. */
export async function requireStaff(perm?: Perm): Promise<Staff> {
  const s = await currentStaff();
  if (!s) redirect("/admin/login");
  if (perm && !can(s, perm)) redirect(`/admin/denied?need=${perm}`);
  return s;
}

// scrypt password hashes: "scrypt$<salt b64>$<hash b64>".
export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${crypto.scryptSync(pw, salt, 64).toString("base64")}`;
}
function verifyPassword(pw: string, stored: string) {
  const [alg, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64"), got = crypto.scryptSync(pw, Buffer.from(salt, "base64"), want.length);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const sameString = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export async function login(email: string, pw: string, ip = "unknown"): Promise<"ok" | "bad" | "inactive" | "slow"> {
  const { rateLimit } = await import("./rate-limit");
  // 5 tries per email and 20 per address in 15 minutes.
  if (!rateLimit(`login:${normEmail(email)}`, 5, 15 * 60_000) || !rateLimit(`login-ip:${ip}`, 20, 15 * 60_000)) return "slow";
  const row = await db.findOne("staff", { email: normEmail(email) });
  const ok = row?.password_hash
    ? verifyPassword(pw, String(row.password_hash))
    : demoLoginAllowed() && sameString(pw, adminPassword());
  if (!row || !ok) return "bad";
  if (row.active === false) return "inactive";
  await startSession(row.id);
  return "ok";
}

/** The session cookie for this staff member. Callers check who they are first. */
export function sessionCookie(staffId: string) {
  const exp = String(Date.now() + SESSION_MS);
  const v = `${staffId}.${exp}`;
  return {
    name: COOKIE, value: `${v}.${sign(v)}`,
    options: { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_MS / 1000 },
  };
}

/** Signs this staff member in from a server action (sets the session cookie). */
export async function startSession(staffId: string) {
  const c = sessionCookie(staffId);
  (await cookies()).set(c.name, c.value, c.options);
  await db.update("staff", staffId, { last_sign_in_at: new Date().toISOString() });
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}
