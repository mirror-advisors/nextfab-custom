// NextFab's real website (WordPress). This app's own public pages are only a mirror for
// the prototype, so every link a member or staff member sends people to goes here.
// Server-side only (reads env); pass the URLs down to client components as props.

export function mainSite(): string {
  return (process.env.MAIN_SITE_URL || "https://nextfab.com").replace(/\/+$/, "");
}

/** Pages on nextfab.com, by their real WordPress paths. */
export const MAIN_PAGES = {
  home: "/",
  about: "/about/",
  workshops: "/workshops/",
  join: "/join/",
  tour: "/take-a-tour/",
  /** The page with the embedded sign-up form (public/embed.js). */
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

/** The sign-up page on nextfab.com, reopening an earlier sign-up (embed.js passes nf_resume to the form). */
export const mainResumeUrl = (token: string) => mainUrl("signup", { nf_resume: token });
