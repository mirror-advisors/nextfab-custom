import { db, type Row } from "./store";
import { coursePrice } from "./pricing";

export type CourseStatus = "Active" | "Inactive" | "Completed" | "Upcoming" | "Enrollment closed";

/**
 * Effective status. Replaces Zoho's scheduled job: computed at read time, so it's never stale.
 * start_date / end_date are the course itself (first and last class); enroll_opens_at /
 * enroll_closes_at are the registration window (either may be empty: no limit on that side).
 * Only "Active" courses take sign-ups. Staff can still close a course by hand (Inactive).
 */
export function courseStatus(c: Row, now = new Date()): CourseStatus {
  if (c.status === "Inactive") return "Inactive";
  const today = now.toLocaleDateString("en-CA", { timeZone: TZ });
  if (c.end_date && String(c.end_date).slice(0, 10) < today) return "Completed";
  if (c.enroll_opens_at && now < new Date(String(c.enroll_opens_at))) return "Upcoming";
  if (c.enroll_closes_at && now > new Date(String(c.enroll_closes_at))) return "Enrollment closed";
  return "Active";
}

// ---------- Philadelphia time for the staff form ----------
export const TZ = "America/New_York";
/** "2026-12-21T10:00" typed in Philadelphia time -> ISO instant. "" -> null. */
export function nyLocalToIso(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const want = new Date(`${v}:00Z`).getTime();
  // Correct by Philadelphia's offset, twice: the second pass settles daylight-saving changeover days.
  let t = want;
  for (let i = 0; i < 2; i++) t -= new Date(`${nyLocal(new Date(t).toISOString())}:00Z`).getTime() - want;
  return new Date(t).toISOString();
}
/** ISO instant -> "2026-12-21T10:00" in Philadelphia time (for a datetime-local input). */
export function nyLocal(iso: unknown): string {
  if (!iso) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(String(iso))).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** "Dec 21, 10:00 AM" in Philadelphia time. */
export const nyShort = (iso: unknown) => new Date(String(iso)).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export async function openCourses() {
  const all = await db.list("courses", { order: "start_date", ascending: true });
  return all
    .filter((c) => courseStatus(c) === "Active")
    .map((c) => ({ id: c.id, name: String(c.name), level: String(c.level ?? ""), start_date: String(c.start_date ?? ""), price: coursePrice(String(c.level)),
      membership_until: c.membership_until ? String(c.membership_until).slice(0, 10) : null }));
}

export async function sortedGroups() {
  const all = await db.list("groups");
  return all
    .map((g) => ({ id: g.id, name: String(g.name), code: String(g.group_code ?? ""), is_subtenant: Boolean(g.is_subtenant) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What the form's hint tells members to type if they don't know their Group ID. */
export const UNASSIGNED_GROUP_ID = "0000";

/** The group a member means by the Group ID they typed ("35" finds "0035"). "0000" is the Unassigned
 * group staff sort people out of; a copy of Zoho without that number finds it by name. */
export async function findGroupByCode(input: string): Promise<Row | null> {
  let code = input.trim().toUpperCase();
  if (!code) return null;
  if (/^\d{1,4}$/.test(code)) code = code.padStart(4, "0");
  const group = await db.findOne("groups", { group_code: code });
  if (group || code !== UNASSIGNED_GROUP_ID) return group;
  return (await db.list("groups")).find((g) => String(g.name ?? "").trim().toLowerCase() === "unassigned") ?? null;
}

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60);
