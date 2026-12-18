// nextfab.com's announcement bar, read and written through WordPress.
//
// WordPress is the one place announcements live (post type "announcement"). Its theme shows, in
// the blue bar at the top of every page, each *published* announcement with the ACF switch
// "Show in Headline" on and the "Sections" term "Main" ("Portal" is for the member portal): the
// title, then the ACF link field (default text "Learn More"). Staff can keep using WordPress;
// the console's Website banner page lists and edits the same posts, so both always agree.
//
// WordPress has no end date for a post, so an optional "show until" is kept here (one row in the
// state table) and the 15-minute catch-up job moves the post back to draft once it has passed.
//
// Access: an Editor user's application password (WP_API_USER, WP_APP_PASSWORD), sent with
// Basic auth to WP_API_URL (https://nextfab.com). The Sections taxonomy and both ACF field
// groups are set to "Show in REST API" in WordPress.
import "server-only";
import { db } from "./store";

export const wpConfigured = () => Boolean(process.env.WP_API_URL && process.env.WP_API_USER && process.env.WP_APP_PASSWORD);
const base = () => process.env.WP_API_URL!.replace(/\/+$/, "");
const TZ = "America/New_York";

export type Section = "main" | "portal";
export type WpLink = { url: string; title: string; target: string };
export type Announcement = {
  id: number;
  title: string;
  status: "publish" | "future" | "draft" | "pending" | "private" | string;
  /** Publish date (UTC ISO): when it went, or goes, live. */
  date: string;
  modified: string;
  sections: Section[];
  headline: boolean;
  link: WpLink | null;
  /** Shown in nextfab.com's top bar right now. */
  live: boolean;
  /** "Show until" set from the console (UTC ISO of the moment it comes down), if any. */
  endsAt: string | null;
  editUrl: string;
};

export class WpError extends Error {}

async function wp<T>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const url = new URL(`${base()}/wp-json/wp/v2${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      Authorization: "Basic " + Buffer.from(`${process.env.WP_API_USER}:${process.env.WP_APP_PASSWORD}`).toString("base64"),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as T & { code?: string; message?: string };
  if (!res.ok) throw new WpError(`WordPress said ${res.status}${json.message ? `: ${json.message}` : ""}`);
  return json;
}

// Section term IDs by slug ("main", "portal"), fetched once per instance.
let sectionIds: Promise<Map<string, number>> | null = null;
async function sectionMap() {
  sectionIds ??= wp<{ id: number; slug: string }[]>("/section", { query: { per_page: "50", _fields: "id,slug" } })
    .then((rows) => new Map(rows.map((r) => [r.slug, r.id])))
    .catch((e) => { sectionIds = null; throw e; });
  return sectionIds;
}

// ---------- end dates (WordPress has none) ----------
const ENDS = "wp-announcement-ends";
async function readEnds(): Promise<Record<string, string>> {
  const row = await db.findOne("zoho_state", { name: ENDS }).catch(() => null);
  try { return row ? JSON.parse(String(row.value)) : {}; } catch { return {}; }
}
async function writeEnds(ends: Record<string, string>) {
  const row = await db.findOne("zoho_state", { name: ENDS });
  const value = JSON.stringify(ends);
  if (row) await db.rawUpdate("zoho_state", row.id, { value });
  else await db.rawInsert("zoho_state", { name: ENDS, value });
}
async function setEnd(id: number, endsAt: string | null) {
  const ends = await readEnds();
  if (endsAt) ends[id] = endsAt; else delete ends[id];
  await writeEnds(ends);
}

/** Midnight in Philadelphia at the start of `day` (YYYY-MM-DD), as a Date. */
export function nyMidnight(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new WpError("Pick a valid date.");
  const guess = Date.parse(`${day}T05:00:00Z`);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(guess));
  return new Date(guess - hour * 3_600_000);
}
/** A YYYY-MM-DD + HH:MM in Philadelphia, as a Date. */
export function nyDateTime(day: string, time: string): Date {
  const [h, m] = (/^\d{1,2}:\d{2}$/.test(time) ? time : "00:00").split(":").map(Number);
  return new Date(nyMidnight(day).getTime() + (h * 60 + m) * 60_000);
}
/** "Show until" day → the moment it comes down: the start of the next day in Philadelphia. */
export function endOfDay(day: string): string {
  const next = new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return nyMidnight(next).toISOString();
}

// ---------- reading ----------
type Raw = {
  id: number; status: string; date_gmt: string; modified_gmt: string;
  title: { raw?: string; rendered?: string }; section?: number[];
  acf?: { show_in_headline?: boolean | string; link?: WpLink | "" | null };
};
const utc = (s: string) => (s ? new Date(`${s.replace(/Z$/, "")}Z`).toISOString() : "");

function toAnnouncement(r: Raw, slugs: Map<number, string>, ends: Record<string, string>): Announcement {
  const sections = (r.section ?? []).map((id) => slugs.get(id)).filter((s): s is Section => s === "main" || s === "portal");
  const headline = r.acf?.show_in_headline === true || r.acf?.show_in_headline === "1";
  const link = r.acf?.link && typeof r.acf.link === "object" && r.acf.link.url ? r.acf.link : null;
  return {
    id: r.id,
    title: r.title.raw ?? r.title.rendered ?? "",
    status: r.status,
    date: utc(r.date_gmt),
    modified: utc(r.modified_gmt),
    sections, headline, link,
    live: r.status === "publish" && headline && sections.includes("main"),
    endsAt: ends[r.id] ?? null,
    editUrl: `${base()}/wp-admin/post.php?post=${r.id}&action=edit`,
  };
}

/** Published, scheduled and draft announcements, newest first. */
export async function listAnnouncements(): Promise<Announcement[]> {
  const [rows, map, ends] = await Promise.all([
    wp<Raw[]>("/announcement", { query: { context: "edit", status: "publish,future,draft,pending", per_page: "50", orderby: "date", order: "desc", _fields: "id,status,date_gmt,modified_gmt,title,section,acf" } }),
    sectionMap(),
    readEnds(),
  ]);
  const slugs = new Map([...map].map(([slug, id]) => [id, slug]));
  return rows.map((r) => toAnnouncement(r, slugs, ends));
}

/** What nextfab.com's top bar shows right now (public data, no sign-in needed), first one first. */
export async function liveAnnouncements(): Promise<{ title: string; link: WpLink | null }[]> {
  const url = new URL(`${base()}/wp-json/wp/v2/announcement`);
  url.search = new URLSearchParams({ per_page: "10", _fields: "id,title,section,acf" }).toString();
  const [rows, map] = await Promise.all([fetch(url, { cache: "no-store" }).then((r) => r.json() as Promise<Raw[]>), sectionMap()]);
  const main = map.get("main");
  return rows
    .filter((r) => (r.acf?.show_in_headline === true || r.acf?.show_in_headline === "1") && (main == null || (r.section ?? []).includes(main)))
    .map((r) => ({ title: r.title.rendered?.replace(/<[^>]+>/g, "") ?? "", link: r.acf?.link && typeof r.acf.link === "object" && r.acf.link.url ? r.acf.link : null }));
}

// ---------- writing ----------
export type AnnouncementInput = {
  title: string;
  linkUrl: string;
  linkLabel: string;
  newTab: boolean;
  sections: Section[];
  /** null = now. */
  startsAt: Date | null;
  /** "Show until" day (YYYY-MM-DD) or "" for none. */
  until: string;
};

export const TITLE_MAX = 140;

function checkInput(a: AnnouncementInput) {
  const title = a.title.replace(/\s+/g, " ").trim();
  if (!title) throw new WpError("Write the announcement.");
  if (title.length > TITLE_MAX) throw new WpError(`Keep it to ${TITLE_MAX} characters so it fits on one line.`);
  if (!a.sections.length) throw new WpError("Pick where it shows: the website, the member portal, or both.");
  let link: WpLink | "" = "";
  const raw = a.linkUrl.trim();
  if (raw) {
    let u: URL;
    try { u = new URL(raw.startsWith("/") ? `${base()}${raw}` : raw.startsWith("http") ? raw : `https://${raw}`); } catch { throw new WpError("That link doesn't look like a web address."); }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new WpError("The link must be a web address.");
    link = { url: u.toString(), title: a.linkLabel.trim().slice(0, 40) || "Learn More.", target: a.newTab ? "_blank" : "" };
  }
  if (a.startsAt && a.startsAt.getTime() < Date.now() - 60_000) throw new WpError("The start time is in the past. Choose \"Now\" instead.");
  const endsAt = a.until ? endOfDay(a.until) : null;
  if (endsAt && Date.parse(endsAt) <= Math.max(Date.now(), a.startsAt?.getTime() ?? 0)) throw new WpError("\"Show until\" must be after it starts.");
  return { title, link, endsAt };
}

async function body(a: AnnouncementInput, link: WpLink | "", title: string) {
  const map = await sectionMap();
  const section = a.sections.map((s) => map.get(s)).filter((n): n is number => n != null);
  return {
    title,
    status: a.startsAt ? "future" : "publish",
    ...(a.startsAt && { date_gmt: a.startsAt.toISOString().slice(0, 19) }),
    section,
    acf: { show_in_headline: true, link },
  };
}

/** Publishes (or schedules) a new announcement. */
export async function createAnnouncement(a: AnnouncementInput): Promise<number> {
  const { title, link, endsAt } = checkInput(a);
  const r = await wp<Raw>("/announcement", { method: "POST", body: await body(a, link, title) });
  await setEnd(r.id, endsAt);
  return r.id;
}

/** Changes an announcement's text, link, sections, start and end. Publishing it if it was a draft. */
export async function updateAnnouncement(id: number, a: AnnouncementInput): Promise<void> {
  const { title, link, endsAt } = checkInput(a);
  await wp<Raw>(`/announcement/${id}`, { method: "POST", body: await body(a, link, title) });
  await setEnd(id, endsAt);
}

/** Takes it off the site (back to draft, kept in WordPress to reuse). */
export async function takeDown(id: number): Promise<void> {
  await wp<Raw>(`/announcement/${id}`, { method: "POST", body: { status: "draft" } });
  await setEnd(id, null);
}

/** Run by the catch-up job: takes down announcements whose "show until" has passed. */
export async function endExpiredAnnouncements(): Promise<number> {
  if (!wpConfigured()) return 0;
  const ends = await readEnds();
  let done = 0;
  for (const [id, at] of Object.entries(ends)) {
    if (Date.parse(at) > Date.now()) continue;
    await wp<Raw>(`/announcement/${id}`, { method: "POST", body: { status: "draft" } }).catch((e) => {
      // Deleted in WordPress: nothing to take down.
      if (!String((e as Error).message).includes("404")) throw e;
    });
    delete ends[id];
    done++;
  }
  if (done) await writeEnds(ends);
  return done;
}
