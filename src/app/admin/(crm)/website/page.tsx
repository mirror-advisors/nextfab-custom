import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { BANNER_LABEL_MAX, BANNER_MAX, bannerState, readBanner, saveBanner, todayLocal } from "@/lib/banner";
import BannerForm from "@/components/admin/BannerForm";
import { Badge, PageHead, fmtDate, fmtDateTime } from "@/components/admin/ui";

export const dynamic = "force-dynamic";

const STATE = {
  live: { label: "Live on the website", tone: "green" },
  off: { label: "Turned off", tone: "gray" },
  ended: { label: "Ended (date passed)", tone: "amber" },
  empty: { label: "No message", tone: "gray" },
} as const;

export default async function WebsiteBanner({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  await requireStaff("edit_website");
  const sp = await searchParams;
  const today = todayLocal();
  let banner = null, missing = false;
  try {
    banner = await readBanner();
  } catch {
    missing = true; // table not created yet (migration 0009)
  }
  const state = STATE[bannerState(banner, today)];

  async function save(fd: FormData) {
    "use server";
    await requireStaff("edit_website");
    let err: string | null;
    try {
      err = await saveBanner({
        message: String(fd.get("message") ?? ""),
        link_url: String(fd.get("link_url") ?? ""),
        link_label: String(fd.get("link_label") ?? ""),
        enabled: fd.get("enabled") === "on",
        ends_on: String(fd.get("ends_on") ?? ""),
      });
    } catch (e) {
      console.error("[banner] save failed", e);
      err = "Couldn't save the banner. Try again in a moment.";
    }
    if (err) redirect(`/admin/website?e=${encodeURIComponent(err)}`);
    redirect(`/admin/website?ok=${encodeURIComponent("Saved. nextfab.com shows the change within about a minute.")}`);
  }

  return (
    <>
      <PageHead title="Website banner" sub="The announcement line in the blue bar at the top of every nextfab.com page, next to Member Login: events, closures, open houses." />
      {sp.ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{sp.ok}</p>}
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}
      {missing && <p className="mb-4 rounded bg-amber-50 p-3 text-amber-900">The banner table isn&apos;t set up in the database yet (migration 0009). Until it is, the website shows no banner.</p>}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <section className="rounded-lg border border-gray-200 bg-white p-5">
          <BannerForm
            action={save}
            max={BANNER_MAX}
            labelMax={BANNER_LABEL_MAX}
            today={today}
            init={{
              message: banner?.message ?? "",
              link_url: banner?.link_url ?? "",
              link_label: banner?.link_label ?? "",
              enabled: banner?.enabled ?? false,
              ends_on: banner?.ends_on ?? "",
            }}
          />
        </section>

        <aside className="space-y-4">
          <section className="rounded-lg border border-gray-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Right now</h2>
            <Badge tone={state.tone}>{state.label}</Badge>
            {banner?.ends_on && <p className="mt-3 text-gray-600">Shows until the end of <b>{fmtDate(banner.ends_on)}</b>.</p>}
            {banner?.updated_at && <p className="mt-2 text-xs text-gray-500">Last changed {fmtDateTime(banner.updated_at)}. Every change is in the audit log.</p>}
          </section>
          <section className="rounded-lg border border-gray-200 bg-white p-5 text-gray-600">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-gray-500">Tips</h2>
            <ul className="list-disc space-y-1.5 pl-4">
              <li>Put the day and date in the message (&ldquo;Saturday, Dec. 12&rdquo;) and set &ldquo;Show until&rdquo; to that day.</li>
              <li>Link to a nextfab.com page with a path like <code>/tour</code>, or paste a full link for an event page.</li>
              <li>Changes show on nextfab.com within about a minute.</li>
              <li>nextfab.com shows the bar on computer-sized screens only; phones and most tablets hide it.</li>
              <li>While a banner is on, it replaces any announcement set in WordPress. Turn it off and WordPress&apos;s own text shows again.</li>
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
