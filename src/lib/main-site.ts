// NextFab's real website (WordPress). This app's own public pages are only a mirror for
// the prototype, so links a member or staff member sends people to go to nextfab.com.
// The exception is the sign-up form itself: nextfab.com still shows the old Zoho form until
// WordPress gets the embed, so sign-up links stay on this app until SIGNUP_EMBED_LIVE=1.
// Server-side only (reads env); pass the URLs down to client components as props.

export function mainSite(): string {
  return (process.env.MAIN_SITE_URL || "https://nextfab.com").replace(/\/+$/, "");
}

/** This app's own address (Stripe returns here; also the sign-up page until the embed is live). */
export function siteUrl() {
  // Stripe sends members back here after paying, so it must be the real site in production.
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const vercel = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3005";
}

/** nextfab.com's sign-up page shows this app's form (public/embed.js), not the old Zoho one. */
export const signupEmbedLive = () => process.env.SIGNUP_EMBED_LIVE === "1";

/** Pages on nextfab.com, by their real WordPress paths. */
export const MAIN_PAGES = {
  home: "/",
  about: "/about/",
  workshops: "/workshops/",
  join: "/join/",
  tour: "/take-a-tour/",
  /** The page with the embedded sign-up form (public/embed.js). Use signupUrl(), not this. */
  signup: "/join/membership-agreement/",
  junior: "/join/junior-membership/",
  members: "/shop/",
  events: "/events/",
  contact: "/contact-us/",
} as const;

/** URL of a nextfab.com page, with optional query parameters. */
export function mainUrl(page: keyof typeof MAIN_PAGES, params: Record<string, string | undefined> = {}): string {
  const u = new URL(MAIN_PAGES[page], `${mainSite()}/`);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.toString();
}

/** The membership sign-up form: on nextfab.com once the embed is live, else on this app. */
export function signupUrl(params: Record<string, string | undefined> = {}): string {
  if (signupEmbedLive()) return mainUrl("signup", params);
  const u = new URL("/join/membership-sign-up", `${siteUrl()}/`);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Reopen an earlier sign-up. The token opens the member's saved entries, so on nextfab.com it
 * goes in the fragment (#nf_resume=): browsers never send fragments to the server, so it stays
 * out of WordPress logs and page caches, and embed.js clears it from the address bar on load.
 * (A tag that reads the full URL before then could still see it; a one-time code would close that.)
 */
export function resumeUrl(token: string, page = signupEmbedLive() ? mainUrl("signup") : null): string {
  if (!page) return signupUrl({ resume: token });
  const u = new URL(page);
  u.hash = `nf_resume=${encodeURIComponent(token)}`;
  return u.toString();
}

/** Mirror-site paths (staff-entered banner links, etc.) → the matching nextfab.com page. */
const MIRROR_TO_MAIN: Record<string, keyof typeof MAIN_PAGES> = {
  "/": "home", "/join": "join", "/tour": "tour", "/join/junior": "junior", "/contact": "contact",
};
export function toMainSite(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const u = new URL(href, "http://x");
  if (u.pathname.replace(/\/+$/, "") === "/join/membership-sign-up") return signupUrl(Object.fromEntries(u.searchParams));
  const page = MIRROR_TO_MAIN[u.pathname.replace(/(.)\/+$/, "$1")];
  const out = new URL(page ? MAIN_PAGES[page] : u.pathname, `${mainSite()}/`);
  out.search = u.search;
  out.hash = u.hash;
  return out.toString();
}
