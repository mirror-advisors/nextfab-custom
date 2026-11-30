import { redirect } from "next/navigation";
import SiteHeader from "@/components/SiteHeader";
import { headers } from "next/headers";
import { db, normEmail } from "@/lib/store";
import { rateLimit } from "@/lib/rate-limit";

export const metadata = { title: "NextFab | Take a Tour" };

// Tour requests land directly in Leads with status "Tour Scheduled".
export default async function TourPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const { ok } = await searchParams;
  async function book(fd: FormData) {
    "use server";
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (!rateLimit(`tour:${ip}`, 5, 10 * 60_000)) redirect("/tour?ok=slow");
    const email = normEmail(fd.get("email")).slice(0, 254);
    const first = String(fd.get("first_name") ?? "").trim().slice(0, 80);
    if (!first || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) redirect("/tour?ok=0");
    const data = {
      first_name: first, last_name: String(fd.get("last_name") ?? "").trim().slice(0, 80) || null, phone: String(fd.get("phone") ?? "").slice(0, 40) || null,
      tour_date: String(fd.get("tour_date") ?? "") || null, lead_status: "Tour Scheduled",
    };
    const existing = await db.findOne("leads", { email });
    if (existing) {
      // Anyone can type any email here: only fill in what's missing and add the tour date as a note,
      // never rename someone or move a converted lead back to "Tour Scheduled".
      const fill: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(data)) if (v && !existing[k] && k !== "lead_status") fill[k] = v;
      if (!existing.converted_at) fill.lead_status = "Tour Scheduled";
      fill.notes = [existing.notes, `Tour requested${data.tour_date ? ` for ${data.tour_date}` : ""} via the website.`].filter(Boolean).join("\n---\n");
      await db.update("leads", existing.id, fill);
    }
    else await db.insert("leads", { ...data, email, lead_source: "Contact Us Form", lead_type: "Month-to-Month Membership", lead_date: new Date().toISOString().slice(0, 10), lead_owner: "Member Services" });
    redirect("/tour?ok=1");
  }
  return (
    <>
      <SiteHeader solid />
      <main className="nf-dots px-4 py-14">
        <div className="mx-auto max-w-xl bg-white p-8 shadow-sm">
          <h1 className="text-3xl font-medium">Take a Tour</h1>
          <p className="mt-2 text-gray-600">See the shops, meet the staff and find the right membership. Tours run Saturday–Thursday.</p>
          {ok === "1" ? (
            <p className="mt-6 bg-nf-mist p-4">Thanks! We&apos;ll confirm your tour time by email.</p>
          ) : (
            <form action={book} className="mt-6 grid gap-4 sm:grid-cols-2">
              {ok === "0" && <p className="nf-err sm:col-span-2">Please enter your first name and a valid email.</p>}
              {ok === "slow" && <p className="nf-err sm:col-span-2">You&apos;ve sent a few requests already. Please try again in a few minutes.</p>}
              <label className="text-sm">First name *<input name="first_name" required maxLength={80} autoComplete="given-name" className="nf-input mt-1" /></label>
              <label className="text-sm">Last name<input name="last_name" maxLength={80} autoComplete="family-name" className="nf-input mt-1" /></label>
              <label className="text-sm sm:col-span-2">Email *<input name="email" type="email" required autoComplete="email" className="nf-input mt-1" /></label>
              <label className="text-sm">Phone<input name="phone" type="tel" maxLength={40} autoComplete="tel" className="nf-input mt-1" /></label>
              <label className="text-sm">Preferred date<input name="tour_date" type="date" min={new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })} className="nf-input mt-1" /></label>
              <button className="nf-btn py-3 uppercase tracking-wider sm:col-span-2">Request Tour</button>
            </form>
          )}
        </div>
      </main>
    </>
  );
}
