// The announcement line across the top of the public site ("Join us at the Gift Market…").
// Staff edit it in the console under Website banner. One row in site_banner holds it.
// The public header reads a cached copy; saving clears the cache so changes show at once.
// An optional "show until" date hides it automatically, so an old event never lingers.
import { revalidateTag, unstable_cache } from "next/cache";
import { db, type Row } from "./store";
import { liveAnnouncements, wpConfigured } from "./wp-announcements";

export const BANNER_TAG = "site-banner";
export const BANNER_MAX = 140;
export const BANNER_LABEL_MAX = 30;

export type Banner = {
  id?: string;
  message: string;
  link_url: string | null;
  link_label: string | null;
  enabled: boolean;
  ends_on: string | null; // YYYY-MM-DD, last day it shows (Philadelphia time)
  updated_at?: string | null;
};

/** Today's date in Philadelphia, as YYYY-MM-DD. */
export function todayLocal(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function toBanner(r: Row): Banner {
  return {
    id: r.id,
    message: String(r.message ?? ""),
    link_url: (r.link_url as string | null) || null,
    link_label: (r.link_label as string | null) || null,
    enabled: r.enabled === true,
    ends_on: r.ends_on ? String(r.ends_on).slice(0, 10) : null,
    updated_at: (r.updated_at as string | null) ?? null,
  };
}

/** The saved banner (shown or not), or null if none has been saved yet. */
export async function readBanner(): Promise<Banner | null> {
  const [row] = await db.list("site_banner", { order: "created_at", ascending: true, limit: 1 });
  return row ? toBanner(row) : null;
}

export type BannerState = "live" | "off" | "ended" | "empty";
export function bannerState(b: Banner | null, today = todayLocal()): BannerState {
  if (!b || !b.message.trim()) return "empty";
  if (!b.enabled) return "off";
  if (b.ends_on && b.ends_on < today) return "ended";
  return "live";
}

/** What the public header shows right now, or null. Never throws: no banner beats a broken page. */
export const liveBanner = unstable_cache(
  async () => {
    try {
      // nextfab.com's own announcement (WordPress) when connected, so this app's pages match it.
      if (wpConfigured()) {
        const [a] = await liveAnnouncements();
        return a ? { message: a.title, link_url: a.link?.url ?? null, link_label: a.link ? a.link.title.replace(/\.$/, "") || "Learn more" : null } : null;
      }
      const b = await readBanner();
      return bannerState(b) === "live" ? { message: b!.message, link_url: b!.link_url, link_label: b!.link_label } : null;
    } catch {
      return null;
    }
  },
  ["site-banner-v1"],
  // Re-read every 5 minutes so a "show until" date takes effect without anyone saving.
  { tags: [BANNER_TAG], revalidate: 300 },
);

/** Only site paths ("/tour") or https links; anything else is refused. */
export function cleanLink(raw: string): string | null | "bad" {
  const v = raw.trim();
  if (!v) return null;
  if (/^\/(?!\/)[^\s]*$/.test(v)) return v;
  try {
    const u = new URL(v.startsWith("http") ? v : `https://${v}`);
    return u.protocol === "https:" && u.hostname.includes(".") ? u.toString() : "bad";
  } catch {
    return "bad";
  }
}

/** Checks and saves the banner. Returns an error message for staff, or null when saved. */
export async function saveBanner(input: { message: string; link_url: string; link_label: string; enabled: boolean; ends_on: string }): Promise<string | null> {
  const message = input.message.replace(/\s+/g, " ").trim();
  const link_label = input.link_label.replace(/\s+/g, " ").trim() || null;
  const link_url = cleanLink(input.link_url);
  const ends_on = input.ends_on.trim() || null;
  if (input.enabled && !message) return "Write a message, or turn the banner off.";
  if (message.length > BANNER_MAX) return `Keep the message to ${BANNER_MAX} characters so it fits on one line.`;
  if (link_label && link_label.length > BANNER_LABEL_MAX) return `Keep the link text to ${BANNER_LABEL_MAX} characters.`;
  if (link_url === "bad") return "The link must be a page on this site (like /tour) or a full https:// address.";
  if (ends_on && !/^\d{4}-\d{2}-\d{2}$/.test(ends_on)) return "Pick a valid date for “Show until”.";
  if (ends_on && input.enabled && ends_on < todayLocal()) return "“Show until” is in the past, so the banner wouldn't show. Pick a later date or clear it.";

  const row = { message, link_url, link_label: link_url ? link_label : null, enabled: input.enabled, ends_on, updated_at: new Date().toISOString() };
  const current = await readBanner();
  if (current?.id) await db.update("site_banner", current.id, row);
  else await db.insert("site_banner", row);
  revalidateTag(BANNER_TAG);
  return null;
}
