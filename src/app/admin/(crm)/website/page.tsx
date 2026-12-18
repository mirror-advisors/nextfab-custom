import { redirect } from "next/navigation";
import { revalidateTag } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { BANNER_TAG, todayLocal } from "@/lib/banner";
import {
  createAnnouncement, listAnnouncements, nyDateTime, takeDown, TITLE_MAX, updateAnnouncement, wpConfigured,
  type Announcement, type AnnouncementInput, type Section,
} from "@/lib/wp-announcements";
import AnnouncementForm, { type AnnouncementInit } from "@/components/admin/AnnouncementForm";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";
import { Badge, PageHead, fmtDateTime } from "@/components/admin/ui";

export const dynamic = "force-dynamic";

const TZ = "America/New_York";
const back = "/admin/website";
const nyDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const nyTime = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });

function fail(msg: string): never {
  redirect(`${back}?e=${encodeURIComponent(msg)}`);
}

function readInput(fd: FormData): AnnouncementInput {
  const sections: Section[] = [];
  if (fd.get("main") === "on") sections.push("main");
  if (fd.get("portal") === "on") sections.push("portal");
  const later = fd.get("start") === "later";
  return {
    title: String(fd.get("title") ?? ""),
    linkUrl: String(fd.get("link_url") ?? ""),
    linkLabel: String(fd.get("link_label") ?? ""),
    newTab: fd.get("new_tab") === "on",
    sections,
    startsAt: later ? nyDateTime(String(fd.get("day") ?? ""), String(fd.get("time") ?? "")) : null,
    until: String(fd.get("until") ?? ""),
  };
}

function initFrom(a: Announcement, publishing: boolean): AnnouncementInit {
  const scheduled = a.status === "future";
  return {
    id: a.id,
    title: a.title,
    linkUrl: a.link?.url ?? "",
    linkLabel: a.link?.title ?? "",
    newTab: a.link?.target === "_blank",
    main: a.sections.includes("main") || !a.sections.length,
    portal: a.sections.includes("portal"),
    start: scheduled && !publishing ? "later" : "now",
    day: scheduled ? nyDay(a.date) : "",
    time: scheduled ? nyTime(a.date) : "",
    // endsAt is the start of the day after the last day shown.
    until: a.endsAt ? nyDay(new Date(Date.parse(a.endsAt) - 60_000).toISOString()) : "",
  };
}

export default async function WebsiteAnnouncements({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  await requireStaff("edit_website");
  const sp = await searchParams;
  const today = todayLocal();

  if (!wpConfigured()) {
    return (
      <>
        <PageHead title="Website announcements" sub="The blue bar at the top of nextfab.com, next to Member Login." />
        <p className="rounded bg-amber-50 p-4 text-amber-900">Not connected to WordPress yet (WP_API_URL, WP_API_USER, WP_APP_PASSWORD). Until it is, post announcements in WordPress under Announcements.</p>
      </>
    );
  }

  let list: Announcement[] = [];
  let loadError: string | null = null;
  try { list = await listAnnouncements(); } catch (e) { loadError = (e as Error).message; }
  const published = list.filter((a) => a.status === "publish");
  const scheduled = list.filter((a) => a.status === "future").sort((a, b) => a.date.localeCompare(b.date));
  const drafts = list.filter((a) => a.status === "draft" || a.status === "pending").slice(0, 8);

  async function post(fd: FormData) {
    "use server";
    const staff = await requireStaff("edit_website");
    const input = readInput(fd);
    let id = 0;
    try { id = await createAnnouncement(input); } catch (e) { fail((e as Error).message); }
    revalidateTag(BANNER_TAG);
    await audit(staff, { action: "announcement.post", target_type: "announcement", target_id: String(id), summary: `${input.startsAt ? `Scheduled for ${fmtDateTime(input.startsAt.toISOString())}` : "Posted"} on nextfab.com: "${input.title.trim()}"${input.until ? ` (until ${input.until})` : ""}` });
    redirect(`${back}?ok=${encodeURIComponent(input.startsAt ? "Scheduled. It goes up on nextfab.com at that time." : "Posted. It's on nextfab.com now (give it a minute if a page was cached).")}`);
  }

  async function save(fd: FormData) {
    "use server";
    const staff = await requireStaff("edit_website");
    const id = Number(fd.get("id"));
    const input = readInput(fd);
    try { await updateAnnouncement(id, input); } catch (e) { fail((e as Error).message); }
    revalidateTag(BANNER_TAG);
    await audit(staff, { action: "announcement.edit", target_type: "announcement", target_id: String(id), summary: `Updated the nextfab.com announcement "${input.title.trim()}"${input.startsAt ? `, starting ${fmtDateTime(input.startsAt.toISOString())}` : ", live now"}${input.until ? `, until ${input.until}` : ""}` });
    redirect(`${back}?ok=${encodeURIComponent("Saved in WordPress.")}`);
  }

  async function remove(fd: FormData) {
    "use server";
    const staff = await requireStaff("edit_website");
    const id = Number(fd.get("id"));
    const title = String(fd.get("title") ?? "");
    try { await takeDown(id); } catch (e) { fail((e as Error).message); }
    revalidateTag(BANNER_TAG);
    await audit(staff, { action: "announcement.take_down", target_type: "announcement", target_id: String(id), summary: `Took down the nextfab.com announcement "${title}" (kept as a draft)` });
    redirect(`${back}?ok=${encodeURIComponent("Taken down. It's kept in WordPress as a draft.")}`);
  }

  const row = (a: Announcement, kind: "published" | "scheduled" | "draft") => (
    <li key={a.id} className="px-5 py-4 text-sm">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{a.title}</p>
          <p className="mt-0.5 text-xs text-gray-500">
            {kind === "published" ? `Up since ${fmtDay(a.date)}` : kind === "scheduled" ? `Goes up ${fmtDateTime(a.date)}` : `Last changed ${fmtDay(a.modified)}`}
            {a.endsAt && kind !== "draft" && ` · comes down after ${fmtDay(new Date(Date.parse(a.endsAt) - 60_000).toISOString())}`}
            {a.link && <> · links to <a href={a.link.url} target="_blank" className="text-nf-blue underline">{a.link.title || "Learn More."}</a></>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {a.sections.includes("main") && <Badge tone={kind === "published" && a.headline ? "green" : "gray"}>nextfab.com</Badge>}
          {a.sections.includes("portal") && <Badge tone="gray">member portal</Badge>}
          {!a.headline && <Badge tone="amber">not in the bar</Badge>}
          <a href={a.editUrl} target="_blank" className="text-xs text-nf-blue underline">WordPress ↗</a>
          {kind !== "draft" && (
            <form action={remove}>
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="title" value={a.title} />
              <ConfirmSubmit label="Take down" confirm={kind === "scheduled" ? "Cancel it (kept as a draft)" : "Take it off nextfab.com (kept as a draft)"} />
            </form>
          )}
        </div>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-nf-blue">{kind === "draft" ? "Publish this one…" : "Edit…"}</summary>
        <div className="mt-3 max-w-xl">
          <AnnouncementForm action={save} init={initFrom(a, kind === "draft")} max={TITLE_MAX} today={today} submitLabel={kind === "draft" ? "Publish" : "Save"} />
        </div>
      </details>
    </li>
  );

  const section = (title: string, items: Announcement[], kind: "published" | "scheduled" | "draft", empty: string) => (
    <section className="rounded-lg border border-gray-200 bg-white">
      <h2 className="border-b px-5 py-3 text-sm font-semibold uppercase tracking-wider text-gray-500">{title}</h2>
      <ul className="divide-y divide-gray-100">
        {items.map((a) => row(a, kind))}
        {!items.length && <li className="px-5 py-3 text-sm text-gray-400">{empty}</li>}
      </ul>
    </section>
  );

  return (
    <>
      <PageHead title="Website announcements" sub="The blue bar at the top of nextfab.com, next to Member Login. These are WordPress's Announcements: changes here show in WordPress, and the other way round." />
      {sp.ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{sp.ok}</p>}
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}
      {loadError && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">Couldn&apos;t reach WordPress: {loadError}</p>}

      <div className="grid gap-6 xl:grid-cols-[1fr_420px] [&>*]:min-w-0">
        <div className="space-y-6">
          {section("Up now", published, "published", "Nothing is up: the bar shows only Member Login.")}
          {section("Scheduled", scheduled, "scheduled", "Nothing scheduled.")}
          {section("Recent drafts", drafts, "draft", "No drafts.")}
        </div>
        <section className="h-fit rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">Post an announcement</h2>
          <AnnouncementForm action={post} init={{ title: "", linkUrl: "", linkLabel: "", newTab: false, main: true, portal: false, start: "now", day: "", time: "", until: "" }} max={TITLE_MAX} today={today} submitLabel="Post" />
          <p className="mt-4 text-xs text-gray-500">Every change is in the audit log, and in WordPress under Announcements.</p>
        </section>
      </div>
    </>
  );
}
