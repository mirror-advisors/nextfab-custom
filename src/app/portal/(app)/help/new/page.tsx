import { redirect } from "next/navigation";
import Link from "next/link";
import { TICKET_CATEGORIES } from "@/lib/portal-mock";
import { Panel, ProtoNote } from "@/components/portal/ui";

export default async function NewRequest({ searchParams }: { searchParams: Promise<{ category?: string; subject?: string }> }) {
  const { category, subject } = await searchParams;

  async function submit(form: FormData) {
    "use server";
    // Real build: create a Zoho Desk ticket for the member's Desk contact; category → department.
    const s = String(form.get("subject") || "New request").slice(0, 120);
    redirect(`/portal/help?created=T-${20500 + Math.floor(Math.random() * 99)}&subject=${encodeURIComponent(s)}`);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/portal/help" className="text-sm text-nf-blue">← Help desk</Link>
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">New request</h1>
      <Panel>
        <form action={submit} className="space-y-5">
          <fieldset>
            <legend className="nf-label">What&apos;s it about?</legend>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TICKET_CATEGORIES.map((c) => (
                <label key={c} className="flex cursor-pointer items-center gap-2 rounded-md border border-[#c9d3d9] px-3 py-2.5 text-sm has-[:checked]:border-nf-sky has-[:checked]:bg-[#eef7fb]">
                  <input type="radio" name="category" value={c} defaultChecked={c === (category ?? "Equipment")} className="accent-[#097ab3]" />
                  {c}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label className="nf-label" htmlFor="subject">Subject</label>
            <input id="subject" name="subject" required defaultValue={subject} className="nf-input" placeholder="e.g. CNC router won't home" />
          </div>
          <div>
            <label className="nf-label" htmlFor="details">Details</label>
            <textarea id="details" name="details" rows={5} required className="nf-input" placeholder="What happened, where, and when?" />
          </div>
          <div>
            <label className="nf-label" htmlFor="photo">Photo (optional)</label>
            <input id="photo" name="photo" type="file" accept="image/*,.heic" className="block text-sm" />
            <p className="mt-1 text-xs text-[#5b6b73]">iPhone photos are fine. We convert and shrink them for you.</p>
          </div>
          <button className="nf-btn w-full py-3 sm:w-auto">Send request</button>
          <ProtoNote>not connected yet. The real build creates a Zoho Desk ticket on your contact; the category picks the department.</ProtoNote>
        </form>
      </Panel>
    </div>
  );
}
