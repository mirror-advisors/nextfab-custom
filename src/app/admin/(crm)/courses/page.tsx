import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { db, DuplicateError } from "@/lib/store";
import { TZ, courseStatus, nyLocal, nyLocalToIso, nyShort, slugify } from "@/lib/courses";
import { coursePrice, money } from "@/lib/pricing";
import { signupUrl } from "@/lib/main-site";
import { Badge, PageHead, Table, fmtDate, statusTone } from "@/components/admin/ui";
import Select from "@/components/Select";
import CopyButton from "@/components/admin/CopyButton";

const STATUS_TONE: Record<string, "green" | "red" | "amber" | "blue" | "gray"> = {
  Active: "green", Upcoming: "blue", "Enrollment closed": "amber", Completed: "gray", Inactive: "red",
};
const STATUS_LABEL: Record<string, string> = { Active: "Open", Upcoming: "Opens later", "Enrollment closed": "Enrollment closed", Completed: "Completed", Inactive: "Closed by staff" };

export default async function Courses({ searchParams }: { searchParams: Promise<{ e?: string; edit?: string }> }) {
  await requireStaff("view_members");
  const { e, edit } = await searchParams;
  const [courses, signups] = await Promise.all([db.list("courses", { order: "start_date", ascending: true }), db.list("signups", { eq: { type: "maker-series" } })]);
  const editing = edit ? courses.find((c) => c.id === edit) ?? null : null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });

  // Create and edit share the form. Course dates are the classes; the enrollment window is when
  // the sign-up form offers the course (Philadelphia time; empty = no limit on that side).
  async function save(fd: FormData) {
    "use server";
    await requireStaff("edit_members");
    const id = String(fd.get("id") ?? "");
    const back = id ? `/admin/courses?edit=${id}&` : "/admin/courses?";
    const name = String(fd.get("name") ?? "").trim();
    const level = String(fd.get("level") ?? "");
    const start = String(fd.get("start_date") ?? "");
    const end = String(fd.get("end_date") ?? "");
    const opensRaw = String(fd.get("enroll_opens_at") ?? ""), closesRaw = String(fd.get("enroll_closes_at") ?? "");
    const opens = nyLocalToIso(opensRaw), closes = nyLocalToIso(closesRaw);
    const until = String(fd.get("membership_until") ?? "") || null;
    const t = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
    const err = !name || !level || !start || !end ? "Name, level and course dates are required"
      : !["Beginner", "Intermediate", "Advanced"].includes(level) ? "Choose a level"
      : !id && start < t ? "The course can't start in the past"
      : end < start ? "The course end must be on or after its start"
      : (opensRaw && !opens) || (closesRaw && !closes) ? "Enter the enrollment dates and times in full"
      : opens && closes && closes <= opens ? "Enrollment must close after it opens"
      : closes && closes.slice(0, 10) > end ? "Enrollment can't close after the course ends"
      : until && until < start ? "Membership can't end before the course starts" : null;
    if (err) redirect(`${back}e=${encodeURIComponent(err)}`);
    const fields = { name, level, start_date: start, end_date: end, enroll_opens_at: opens, enroll_closes_at: closes, membership_until: until };
    if (id) {
      await db.update("courses", id, fields);
      redirect("/admin/courses");
    }
    let slug = slugify(name);
    if (await db.findOne("courses", { slug })) slug = `${slug}-${start}`;
    try {
      await db.insert("courses", { ...fields, status: "Active", slug, description: String(fd.get("description") ?? "") || null });
    } catch (x) {
      if (x instanceof DuplicateError) redirect("/admin/courses?e=A+course+with+that+name+and+date+exists");
      throw x;
    }
    redirect("/admin/courses");
  }
  async function setStatus(fd: FormData) {
    "use server";
    await requireStaff("edit_members");
    await db.update("courses", String(fd.get("id")), { status: String(fd.get("status")) });
    redirect("/admin/courses");
  }

  const v = (k: string) => (editing ? String(editing[k] ?? "").slice(0, 10) : "");
  return (
    <>
      <PageHead title="Maker Series" sub="Course set-up. Price is set by level: Beginner $799, all others $999. A course is offered on the sign-up form only while its enrollment is open, and closes itself after its last class." />
      <form key={editing?.id ?? "new"} action={save} className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
        {editing && <input type="hidden" name="id" value={String(editing.id)} />}
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">{editing ? `Edit: ${String(editing.name)}` : "New course"}</h2>
          {editing && <Link href="/admin/courses" className="text-sm text-nf-blue underline">Cancel</Link>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr]">
          <label className="text-xs text-gray-500">Course name<input name="name" defaultValue={editing ? String(editing.name) : ""} className="nf-input !py-1.5 text-sm" /></label>
          <div className="text-xs text-gray-500">Level<Select name="level" ariaLabel="Level" size="sm" placeholder="Level" defaultValue={editing ? String(editing.level) : ""} options={["Beginner", "Intermediate", "Advanced"]} /></div>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <fieldset className="contents">
            <label className="text-xs text-gray-500">Course starts (first class)<input name="start_date" type="date" min={editing ? undefined : today} defaultValue={v("start_date")} className="nf-input !py-1.5 text-sm" /></label>
            <label className="text-xs text-gray-500">Course ends (last class)<input name="end_date" type="date" defaultValue={v("end_date")} className="nf-input !py-1.5 text-sm" /></label>
          </fieldset>
          <fieldset className="contents">
            <label className="text-xs text-gray-500">Enrollment opens<input name="enroll_opens_at" type="datetime-local" defaultValue={nyLocal(editing?.enroll_opens_at)} className="nf-input !py-1.5 text-sm" /></label>
            <label className="text-xs text-gray-500">Enrollment closes<input name="enroll_closes_at" type="datetime-local" defaultValue={nyLocal(editing?.enroll_closes_at)} className="nf-input !py-1.5 text-sm" /></label>
          </fieldset>
          <label className="text-xs text-gray-500">Membership included until<input name="membership_until" type="date" defaultValue={v("membership_until")} className="nf-input !py-1.5 text-sm" /></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-3xl text-xs text-gray-500">Enrollment times are Philadelphia time; leave one empty for no limit on that side. Membership included until: each participant gets a Discounted Month-to-Month membership free until this date, then $129/month on the card they paid with until they cancel (members who already have a membership keep theirs). Leave empty for no membership.</p>
          <button className="nf-btn px-5 text-sm">{editing ? "Save changes" : "Create course"}</button>
        </div>
        {e && <p className="nf-err mt-2">{e}</p>}
      </form>
      <Table head={["Course", "Course dates", "Enrollment", "Enrolled", "Status", ""]} empty={!courses.length}>
        {courses.map((c) => {
          const st = courseStatus(c);
          const enrolled = signups.filter((s) => s.course_id === c.id && s.status !== "error");
          const paid = enrolled.filter((s) => s.status === "paid" || s.status === "complete");
          const n = paid.length;
          const collected = paid.reduce((a, s) => a + Number(s.total ?? 0), 0);
          return (
            <tr key={c.id}>
              <td className="min-w-[14rem] px-4 py-3">
                <p className="font-medium">{String(c.name)}</p>
                <p className="text-xs text-gray-500">{String(c.level)} · {money(coursePrice(String(c.level)))}</p>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-gray-500">
                {fmtDate(c.start_date)} – {fmtDate(c.end_date)}
                <div className="text-xs">{c.membership_until ? `Membership until ${fmtDate(c.membership_until)}` : "No membership included"}</div>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-500">
                {c.enroll_opens_at ? <div>Opens {nyShort(c.enroll_opens_at)}</div> : <div>Open now</div>}
                {c.enroll_closes_at ? <div>Closes {nyShort(c.enroll_closes_at)}</div> : <div>Until the course ends</div>}
              </td>
              <td className="px-4 py-3">
                <details>
                  <summary className="cursor-pointer whitespace-nowrap">{n} paid{enrolled.length > n ? ` · ${enrolled.length - n} unpaid` : ""}{collected ? ` · ${money(collected)}` : ""}</summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {enrolled.map((s) => (
                      <li key={s.id} className="flex items-center justify-between gap-3">
                        <Link href={`/admin/signups/${s.id}`} className="text-nf-blue">{String(s.first_name)} {String(s.last_name)}</Link>
                        <span className="whitespace-nowrap">{money(Number(s.total ?? 0))}{s.coupon_code ? ` · ${s.coupon_code}` : ""} <Badge tone={statusTone(s.status)}>{String(s.status).replace("_", " ")}</Badge></span>
                      </li>
                    ))}
                    {!enrolled.length && <li className="text-gray-400">No one yet.</li>}
                  </ul>
                </details>
              </td>
              <td className="px-4 py-3"><Badge tone={STATUS_TONE[st] ?? "gray"}>{STATUS_LABEL[st] ?? st}</Badge></td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 whitespace-nowrap">
                <CopyButton text={signupUrl({ type: "maker-series", course: c.id })} title="Copy this course's registration link" />
                <Link href={`/admin/courses?edit=${c.id}`} className="text-sm text-nf-blue underline">Edit</Link>
                <form action={setStatus}>
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="status" value={c.status === "Inactive" ? "Active" : "Inactive"} />
                  <button className="text-sm text-nf-blue underline">{c.status === "Inactive" ? "Reopen" : "Close course"}</button>
                </form>
                </div>
              </td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}
