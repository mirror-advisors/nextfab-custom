// Links to a signed agreement that work without a staff login, for the member's Zoho record:
// NextFab's staff work in Zoho, not in this app's console. The link carries an HMAC of the
// sign-up ID (keyed with the session secret), so it can't be guessed or changed to another
// sign-up. Anyone holding the link can read that one agreement (name, contact details,
// signature), the same as a PDF attached to the record.
import "server-only";
import crypto from "node:crypto";
import { sessionSecret } from "./auth";
import { siteUrl } from "./main-site";

const mac = (id: string) => crypto.createHmac("sha256", sessionSecret()).update(`agreement:${id}`).digest("base64url");

export const agreementUrl = (signupId: string) => `${siteUrl()}/agreement/${signupId}?k=${mac(signupId)}`;

export function agreementKeyOk(signupId: string, key: string | undefined) {
  if (!key) return false;
  const a = Buffer.from(mac(signupId)), b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
