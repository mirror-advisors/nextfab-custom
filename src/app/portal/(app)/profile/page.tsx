import Link from "next/link";
import { requireMember } from "@/lib/portal-member";
import { Panel, ProtoNote } from "@/components/portal/ui";

export default async function Profile({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const me = await requireMember();
  const { saved } = await searchParams;
  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-semibold uppercase tracking-wide text-nf-navy">Profile</h1>
      {saved && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Saved. (Prototype: not written to Zoho CRM.)</p>}
      <div className="grid gap-5 md:grid-cols-[220px_1fr]">
        <Panel>
          <div className="mx-auto flex h-32 w-32 items-center justify-center rounded-full bg-[#dceef7] text-4xl font-semibold text-nf-blue">{me.first[0]}{me.last[0] ?? ""}</div>
          <p className="mt-3 text-center font-semibold text-nf-navy">{me.first} {me.last}</p>
          {me.memberNumber !== "pending" && <p className="text-center text-xs text-[#5b6b73]">Member #{me.memberNumber}</p>}
          {me.demo && (
            <>
              <label className="mt-4 block cursor-pointer rounded-md border border-[#c9d3d9] px-3 py-2 text-center text-sm hover:border-nf-sky">
                Change photo
                <input type="file" accept="image/*,.heic" className="hidden" />
              </label>
              <p className="mt-2 text-center text-[11px] text-[#5b6b73]">Face only, no ID cards. iPhone photos are converted for you.</p>
            </>
          )}
        </Panel>
        <Panel title="Your details">
          <form action="/portal/profile" className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="saved" value="1" />
            <div className="sm:col-span-2">
              <span className="nf-label">Name</span>
              <p className="text-sm">{me.first} {me.last} <Link href="/portal/help/new?category=Something%20else&subject=Name%20change" className="ml-2 text-xs text-nf-blue underline">Request a name change</Link></p>
            </div>
            <div className="sm:col-span-2">
              <span className="nf-label">Email</span>
              <p className="text-sm">{me.email} <span className="ml-2 text-xs text-[#5b6b73]">Your sign-in. Ask the front desk to change it.</span></p>
            </div>
            <div><label className="nf-label" htmlFor="phone">Phone</label><input id="phone" className="nf-input" readOnly={!me.demo} defaultValue={me.phone} /></div>
            <div><label className="nf-label" htmlFor="ec">Emergency contact</label><input id="ec" className="nf-input" readOnly={!me.demo} defaultValue={me.emergency} /></div>
            <div className="sm:col-span-2"><label className="nf-label" htmlFor="addr">Address</label><input id="addr" className="nf-input" readOnly={!me.demo} defaultValue={me.address} /></div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              {me.demo ? (
                <>
                  <button className="nf-btn text-sm">Save changes</button>
                  <ProtoNote>saves write back to the member&apos;s Zoho CRM record.</ProtoNote>
                </>
              ) : (
                <p className="text-sm text-[#5b6b73]">To update these details, contact the front desk. Editing here comes with the Zoho CRM connection.</p>
              )}
            </div>
          </form>
        </Panel>
      </div>
    </div>
  );
}
