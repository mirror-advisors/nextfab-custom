// The member portal's client for the console API (/api/portal/requests). Server-only:
// PORTAL_API_KEY must never reach the browser.
//
// The portal lives in the same Next.js app as the console today, but it goes through the
// HTTP API anyway so it can move to its own app later without changing its pages.
//
// Base URL: PORTAL_API_URL, else this site. Set PORTAL_API_URL on Vercel preview
// deployments with Deployment Protection, or self-calls get Vercel's login page, not JSON.
import "server-only";
import { siteUrl } from "./integration";

export type RequestType = "cancel" | "plan_change" | "group_remove" | "other";
export type RequestStatus = "open" | "waiting_member" | "approved" | "rejected";
export type MemberRequest = {
  id: string; type: RequestType; status: RequestStatus; reason: string | null; note: string | null;
  details: { plan?: string; addons?: string[] } | null; reply: string | null;
  effective_date: string | null; created_at: string; decided_at: string | null;
};
export type NewRequest = {
  type: RequestType; reason?: string; note?: string; plan?: string; addons?: string[];
};

/** A failure with a message that is safe to show the member. */
export class PortalApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const base = () => (process.env.PORTAL_API_URL || siteUrl()).replace(/\/$/, "");

async function call(path: string, init: RequestInit = {}) {
  const key = process.env.PORTAL_API_KEY;
  if (!key) throw new PortalApiError("Account requests aren't available right now. Please contact Member Services.", 503);
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      ...init, cache: "no-store",
      headers: { "x-portal-key": key, "content-type": "application/json", ...init.headers },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    console.error("[portal-api] request failed", path, err);
    throw new PortalApiError("We couldn't reach Member Services just now. Please try again in a minute.", 502);
  }
  const body = await res.json().catch(() => null);
  if (res.ok) return body;
  console.error("[portal-api]", res.status, path, body);
  const msg: Record<number, string> = {
    400: "Something in that request wasn't valid. Please check it and try again.",
    401: "Account requests aren't available right now. Please contact Member Services.",
    404: "We couldn't find your membership record. Please contact Member Services.",
    409: "You already have an open request of this kind. Member Services will reply to it soon.",
    503: "Account requests aren't available right now. Please contact Member Services.",
  };
  throw new PortalApiError(msg[res.status] ?? "Something went wrong sending your request. Please try again.", res.status);
}

export async function listRequests(email: string): Promise<MemberRequest[]> {
  const rows = (await call(`/api/portal/requests?email=${encodeURIComponent(email)}`)) as MemberRequest[];
  return [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createRequest(email: string, r: NewRequest): Promise<{ id: string; status: RequestStatus }> {
  return call("/api/portal/requests", { method: "POST", body: JSON.stringify({ email, ...r }) });
}
