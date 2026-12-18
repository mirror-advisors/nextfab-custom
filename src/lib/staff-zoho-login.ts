// "Sign in with Zoho" for the staff console.
//
// Staff sign in on Zoho's own page (with NextFab's company login, if Zoho sends them there).
// A Zoho account alone isn't enough: anyone can make one. The email Zoho gives back must be an
// active user in NextFab's Zoho CRM, checked with the app's own CRM connection. Deactivating
// someone in Zoho therefore stops their next sign-in here.
//
// First sign-in creates their staff row with a role taken from their Zoho CRM role (ROLE_RULES).
// After that the Staff page is the source of truth: a manager can change the role or switch
// the account off, and later Zoho role changes don't overwrite it.
//
// Needs its own Zoho OAuth client ("Server-based Application" in api-console.zoho.com) whose
// redirect URI is <site>/admin/login/zoho/callback:
//   ZOHO_LOGIN_CLIENT_ID, ZOHO_LOGIN_CLIENT_SECRET
import "server-only";
import crypto from "crypto";
import { db, normEmail } from "./store";
import { zohoConfigured, zohoFetch } from "./zoho";
import { ROLES, type Role } from "./auth";

export const zohoLoginEnabled = () => Boolean(process.env.ZOHO_LOGIN_CLIENT_ID && process.env.ZOHO_LOGIN_CLIENT_SECRET && zohoConfigured());

const DEFAULT_ACCOUNTS = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").replace(/\/+$/, "");
// Zoho sends multi-data-center users back with their own accounts server; only Zoho's are trusted.
const ACCOUNTS_HOST = /^https:\/\/accounts\.zoho\.(com|eu|in|com\.au|jp|ca|sa|uk|com\.cn)$/;

export const STATE_COOKIE = "nf_zoho_login";

/** Where Zoho sends staff back. Must match the client's registered redirect URI exactly. */
export function redirectUri(origin: string) {
  return process.env.ZOHO_LOGIN_REDIRECT_URI || `${(process.env.NEXT_PUBLIC_SITE_URL || origin).replace(/\/+$/, "")}/admin/login/zoho/callback`;
}

/** Zoho's sign-in page, and the state to keep in a cookie until Zoho sends the user back. */
export function startUrl(origin: string) {
  const state = crypto.randomBytes(24).toString("base64url");
  const url = new URL(`${DEFAULT_ACCOUNTS}/oauth/v2/auth`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: process.env.ZOHO_LOGIN_CLIENT_ID!,
    scope: "openid email profile",
    redirect_uri: redirectUri(origin),
    access_type: "online",
    // No prompt: Zoho rejects "select_account" (only "consent" is accepted), and asking for
    // consent on every sign-in isn't needed.
    state,
  }).toString();
  return { url: url.toString(), state };
}

/** Zoho CRM role name → staff console role. First match wins; anyone else gets DEFAULT_ROLE. */
const ROLE_RULES: [RegExp, Role][] = [
  [/^(president|chief operating officer|customer service manager)$/i, "manager"],
  [/^member services/i, "member_services"],
  [/^developer$/i, "it"],
];
const DEFAULT_ROLE: Role = "front_desk";
// CRM users outside NextFab (contractors such as the bridge's developer) only ever get IT.
const NEXTFAB_DOMAINS = /@(nextfab\.com|nextfabstudio\.com)$/i;

export function roleFor(email: string, crmRole: string | null | undefined): Role {
  if (!NEXTFAB_DOMAINS.test(email)) return "it";
  for (const [re, role] of ROLE_RULES) if (crmRole && re.test(crmRole.trim())) return role;
  return DEFAULT_ROLE;
}

type CrmUser = { email: string; full_name?: string; role?: { name?: string }; status?: string };

/** The active NextFab CRM user with this email, or null. */
export async function activeCrmUser(email: string): Promise<CrmUser | null> {
  const want = normEmail(email);
  for (let page = 1; page <= 5; page++) {
    const res = await zohoFetch<{ users?: CrmUser[]; info?: { more_records?: boolean } }>("/users", { query: { type: "ActiveUsers", per_page: "200", page: String(page) } });
    const hit = res?.users?.find((u) => normEmail(u.email) === want && (u.status ?? "active") === "active");
    if (hit) return hit;
    if (!res?.info?.more_records) break;
  }
  return null;
}

export type ZohoLoginResult =
  | { ok: true; staffId: string; created: boolean; role: Role; crmRole: string | null; name: string }
  | { ok: false; error: "zoho" | "not_staff" | "inactive" };

/** Finishes the sign-in: code → Zoho identity → active CRM user → staff row. */
export async function finishZohoLogin(code: string, origin: string, accountsServer: string | null): Promise<ZohoLoginResult> {
  const accounts = accountsServer && ACCOUNTS_HOST.test(accountsServer) ? accountsServer : DEFAULT_ACCOUNTS;
  const tokenRes = await fetch(`${accounts}/oauth/v2/token`, {
    method: "POST", cache: "no-store",
    body: new URLSearchParams({
      grant_type: "authorization_code", code,
      client_id: process.env.ZOHO_LOGIN_CLIENT_ID!, client_secret: process.env.ZOHO_LOGIN_CLIENT_SECRET!,
      redirect_uri: redirectUri(origin),
    }),
  });
  const tok = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!tokenRes.ok || !tok.access_token) {
    console.warn("[zoho-login] code exchange failed:", tok.error ?? tokenRes.status);
    return { ok: false, error: "zoho" };
  }
  const infoRes = await fetch(`${accounts}/oauth/v2/userinfo`, { headers: { Authorization: `Bearer ${tok.access_token}` }, cache: "no-store" });
  const info = (await infoRes.json().catch(() => ({}))) as { email?: string; email_verified?: boolean; name?: string };
  if (!infoRes.ok || !info.email || info.email_verified === false) {
    console.warn("[zoho-login] no verified email from Zoho:", infoRes.status);
    return { ok: false, error: "zoho" };
  }
  const email = normEmail(info.email);

  const crm = await activeCrmUser(email);
  if (!crm) return { ok: false, error: "not_staff" };
  const crmRole = crm.role?.name ?? null;
  const name = crm.full_name || info.name || email;

  const existing = await db.findOne("staff", { email });
  if (existing) {
    if (existing.active === false) return { ok: false, error: "inactive" };
    return { ok: true, staffId: existing.id, created: false, role: existing.role as Role, crmRole, name: String(existing.name ?? name) };
  }
  const role = roleFor(email, crmRole);
  const row = await db.insert("staff", { email, name, role, refund_limit: 0, active: true });
  return { ok: true, staffId: row.id, created: true, role, crmRole, name };
}

export const roleLabel = (r: Role) => ROLES[r] ?? r;
