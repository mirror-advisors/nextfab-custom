// Which websites may show the sign-up form in an iframe (NextFab's WordPress site).
// Used by next.config.ts (the frame-ancestors header) and by the sign-up API (where a
// member is sent back to when they leave Stripe without paying). No "server-only" import:
// next.config.ts loads this file at build time.
//
// EMBED_ALLOWED_ORIGINS: comma-separated origins, e.g.
//   https://nextfab.com,https://www.nextfab.com,https://staging.nextfab.com
// An entry may end in ":*" to allow any port (used for localhost while testing).

const DEFAULT_ORIGINS = ["https://nextfab.com", "https://www.nextfab.com"];
const DEV_ORIGINS = ["http://localhost:*", "http://127.0.0.1:*"];

export function embedOrigins(): string[] {
  const raw = process.env.EMBED_ALLOWED_ORIGINS;
  const list = raw ? raw.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean) : DEFAULT_ORIGINS;
  return process.env.NODE_ENV === "production" ? list : [...list, ...DEV_ORIGINS];
}

/** Value for `Content-Security-Policy: frame-ancestors ...`. */
export function frameAncestors(): string {
  return ["'self'", ...embedOrigins()].join(" ");
}

function originAllowed(origin: string): boolean {
  return embedOrigins().some((entry) => {
    if (!entry.endsWith(":*")) return entry === origin;
    const base = entry.slice(0, -2);
    return origin === base || (origin.startsWith(`${base}:`) && /^\d+$/.test(origin.slice(base.length + 1)));
  });
}

/**
 * The page that embeds the form, as sent by embed.js. Returns a clean URL (no hash, no
 * nf_* params) only when it's on an allowed site, so it can't be used as an open redirect.
 */
export function safeEmbedReturn(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw || raw.length > 2000) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || !originAllowed(u.origin)) return null;
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (k.startsWith("nf_")) u.searchParams.delete(k);
  return u.toString();
}
