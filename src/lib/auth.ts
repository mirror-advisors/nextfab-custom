// Staff sign-in, roles and permissions for the staff console.
//
// Each staff member has their own row in `staff` with one role. A signed cookie
// (nf_staff = "<staffId>.<expiresMs>.<hmac>") identifies them; the middleware checks
// the signature on every /admin request (pages AND server actions), and every
// sensitive server action re-checks the role with requireStaff().
//
// Prototype sign-in: staff email + the shared ADMIN_PASSWORD. Production swaps that
// one check for Google sign-in (Supabase Auth); sessions, roles and checks stay.
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "crypto";
import { db, normEmail, type Row } from "./store";

export const COOKIE = "nf_staff";
const SESSION_MS = 12 * 60 * 60 * 1000;
export const sessionSecret = () => process.env.ADMIN_SECRET || process.env.ADMIN_PASSWORD || "nextfab-dev-secret";
export const adminPassword = () => process.env.ADMIN_PASSWORD || "nextfab";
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
  | "reports" | "manage_staff";

const PERMS: Record<Role, Perm[]> = {
  front_desk: ["inbox", "view_members", "edit_members", "create_records", "send_links"],
  member_services: ["inbox", "view_members", "edit_members", "create_records", "retry_signup", "send_links", "view_payments", "refund", "approve_requests", "reports"],
  manager: ["inbox", "view_members", "edit_members", "create_records", "retry_signup", "send_links", "view_payments", "refund", "coupons", "approve_requests", "approve_access24", "reports", "manage_staff"],
  it: ["view_members"],
  read_only: ["reports"],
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
  if (Number(exp) < Date.now()) return null;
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

export async function login(email: string, pw: string): Promise<"ok" | "bad" | "inactive"> {
  const a = Buffer.from(pw), b = Buffer.from(adminPassword());
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return "bad";
  const row = await db.findOne("staff", { email: normEmail(email) });
  if (!row) return "bad";
  if (row.active === false) return "inactive";
  const exp = String(Date.now() + SESSION_MS);
  const v = `${row.id}.${exp}`;
  (await cookies()).set(COOKIE, `${v}.${sign(v)}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_MS / 1000,
  });
  await db.update("staff", row.id, { last_sign_in_at: new Date().toISOString() });
  return "ok";
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}
