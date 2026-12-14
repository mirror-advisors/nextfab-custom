import { db, type Row } from "./store";
import { coursePrice } from "./pricing";

/** Effective status. Replaces Zoho's scheduled job: computed at read time, so it's never stale. */
export function courseStatus(c: Row): "Active" | "Inactive" | "Completed" | "Full" {
  if (c.status === "Inactive") return "Inactive";
  const today = new Date().toISOString().slice(0, 10);
  if (c.end_date && String(c.end_date) < today) return "Completed";
  return "Active";
}

export async function openCourses() {
  const all = await db.list("courses", { order: "start_date", ascending: true });
  return all
    .filter((c) => courseStatus(c) === "Active")
    .map((c) => ({ id: c.id, name: String(c.name), level: String(c.level ?? ""), start_date: String(c.start_date ?? ""), price: coursePrice(String(c.level)) }));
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
