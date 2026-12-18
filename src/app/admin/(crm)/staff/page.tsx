import Link from "next/link";
import { redirect } from "next/navigation";
import { db, normEmail, DuplicateError } from "@/lib/store";
import { hashPassword, requireStaff, ROLES, type Role } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { money } from "@/lib/pricing";
import { Badge, PageHead, Table, fmtDateTime } from "@/components/admin/ui";
import Select from "@/components/Select";

const ROLE_KEYS = Object.keys(ROLES) as Role[];

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; ok?: string; e?: string }> }) {
  const me = await requireStaff("manage_staff");
  const { tab = "staff", q = "", ok, e } = await searchParams;
  const staff = await db.list("staff", { order: "name", ascending: true });

  async function add(fd: FormData) {
    "use server";
    const admin = await requireStaff("manage_staff");
    const email = normEmail(fd.get("email"));
    const name = String(fd.get("name") ?? "").trim();
    const role = String(fd.get("role")) as Role;
    if (!email || !name || !ROLE_KEYS.includes(role)) redirect("/admin/staff?e=Name%2C+email+and+role+are+required");
    try {
      const row = await db.insert("staff", { email, name, role, refund_limit: Number(fd.get("refund_limit")) || 0, active: true });
      await audit(admin, { action: "staff.add", summary: `Added ${name} (${ROLES[role]})`, target_type: "staff", target_id: row.id, after: { email, role } });
    } catch (err) {
      if (err instanceof DuplicateError) redirect("/admin/staff?e=That+email+already+has+an+account");
      throw err;
    }
    redirect(`/admin/staff?ok=${encodeURIComponent(`${name} added.`)}`);
  }

  async function update(fd: FormData) {
    "use server";
    const admin = await requireStaff("manage_staff");
    const id = String(fd.get("id"));
    const before = await db.get("staff", id);
    if (!before) redirect("/admin/staff?e=Not+found");
    const patch = {
      role: ROLE_KEYS.includes(String(fd.get("role")) as Role) ? String(fd.get("role")) : before!.role,
      refund_limit: Number(fd.get("refund_limit")) || 0,
      active: fd.get("active") === "on",
    };
    if (id === admin.id && (patch.role !== "manager" || !patch.active)) redirect("/admin/staff?e=You+can%27t+remove+your+own+manager+access");
    await db.update("staff", id, patch);
    await audit(admin, { action: "staff.update", summary: `Changed ${before!.name}: ${ROLES[patch.role as Role]}, limit ${money(patch.refund_limit)}, ${patch.active ? "active" : "switched off"}`, target_type: "staff", target_id: id, before: { role: before!.role, refund_limit: before!.refund_limit, active: before!.active }, after: patch });
    redirect(`/admin/staff?ok=${encodeURIComponent(`${before!.name} updated.`)}`);
  }

  async function setPassword(fd: FormData) {
    "use server";
    const admin = await requireStaff("manage_staff");
    const id = String(fd.get("id"));
    const pw = String(fd.get("password") ?? "");
    if (pw.length < 12) redirect("/admin/staff?e=Passwords+need+at+least+12+characters");
    const target = await db.get("staff", id);
    if (!target) redirect("/admin/staff?e=Not+found");
    try {
      await db.update("staff", id, { password_hash: hashPassword(pw) });
    } catch {
      redirect("/admin/staff?e=" + encodeURIComponent("Couldn't save the password. Run supabase/migrations/0005_qa_hardening.sql first."));
    }
    await audit(admin, { action: "staff.set_password", summary: `Set a new password for ${target!.name}`, target_type: "staff", target_id: id });
    redirect(`/admin/staff?ok=${encodeURIComponent(`Password set for ${target!.name}.`)}`);
  }

  let log = tab === "audit" ? await db.list("audit_log", { limit: 300 }) : [];
  if (q) log = log.filter((a) => `${a.staff_name} ${a.action} ${a.summary} ${a.target_id ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const members = tab === "audit" ? Object.fromEntries((await db.list("members")).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`])) : {};

  return (
    <>
      <PageHead title="Staff & audit log" sub="Who can do what, and a record of everything done in the console." />
      <div className="mb-4 flex gap-2 text-sm">
        <Link href="/admin/staff" className={`rounded-full px-3 py-1 ${tab !== "audit" ? "bg-nf-navy text-white" : "bg-white ring-1 ring-gray-200"}`}>Staff ({staff.length})</Link>
        <Link href="/admin/staff?tab=audit" className={`rounded-full px-3 py-1 ${tab === "audit" ? "bg-nf-navy text-white" : "bg-white ring-1 ring-gray-200"}`}>Audit log</Link>
      </div>
      {ok && <p className="mb-4 rounded bg-emerald-50 p-3 text-emerald-800">{ok}</p>}
      {e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{e}</p>}

      {tab === "audit" ? (
        <>
          <form className="mb-3"><input type="hidden" name="tab" value="audit" /><input name="q" defaultValue={q} placeholder="Filter by staff, action or text" className="nf-input !w-80 !py-1.5 text-sm" /></form>
          <Table head={["When", "Staff", "Action", "What happened", "Member", "Amount"]} empty={!log.length}>
            {log.map((a) => (
              <tr key={a.id} className="align-top hover:bg-gray-50">
                <td className="whitespace-nowrap px-4 py-2.5 text-gray-500">{fmtDateTime(a.created_at)}</td>
                <td className="px-4 py-2.5">{String(a.staff_name ?? "")}</td>
                <td className="px-4 py-2.5"><Badge tone={String(a.action).startsWith("refund") ? "amber" : "gray"}>{String(a.action)}</Badge></td>
                <td className="px-4 py-2.5">{String(a.summary)}</td>
                <td className="px-4 py-2.5">{a.member_id ? <Link className="text-nf-blue" href={`/admin/members/${a.member_id}`}>{members[String(a.member_id)] ?? "Member"}</Link> : ""}</td>
                <td className="px-4 py-2.5">{a.amount !== null && a.amount !== undefined ? money(Number(a.amount)) : ""}</td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-gray-500">The audit log can&apos;t be edited or deleted from the console.</p>
        </>
      ) : (
        <div className="space-y-6">
          <Table head={["Name", "Role", "Refund limit", "Active", "Last sign-in", "Password", ""]}>
            {staff.map((s) => {
              // Each row's controls sit in their own columns and join one form by id.
              const f = `staff-${s.id}`;
              const off = s.active === false;
              return (
                <tr key={s.id} className="align-top hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <p className={`font-medium ${off ? "text-gray-400" : ""}`}>{String(s.name)}{s.id === me.id && <span className="ml-1.5 text-xs font-normal text-gray-500">(you)</span>}</p>
                    <p className="text-xs text-gray-500">{String(s.email)}</p>
                  </td>
                  <td className="px-4 py-3">
                    <Select form={f} name="role" ariaLabel={`Role for ${s.name}`} defaultValue={String(s.role)} size="sm" className="w-44" options={ROLE_KEYS.map((r) => ({ value: r, label: ROLES[r] }))} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="relative w-28">
                      <span aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-gray-400">$</span>
                      <input form={f} name="refund_limit" type="number" min="0" step="1" aria-label={`Refund limit for ${s.name}, in dollars`} defaultValue={Number(s.refund_limit ?? 0)} className="nf-input !py-1 !pl-6 text-sm" />
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <input form={f} type="checkbox" name="active" aria-label={`${s.name} is active`} defaultChecked={!off} className="mt-2 h-4 w-4" />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 pt-4 text-xs text-gray-500">{s.last_sign_in_at ? fmtDateTime(s.last_sign_in_at) : "Never"}</td>
                  <td className="min-w-[13rem] px-4 py-3 pt-3.5 text-xs">
                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                        {s.password_hash ? <Badge tone="gray">Set</Badge> : <Badge tone="amber">Not set</Badge>}
                        <span className="text-nf-blue group-open:hidden">{s.password_hash ? "Change" : "Set one"}</span>
                        <span className="hidden text-gray-500 group-open:inline">Cancel</span>
                      </summary>
                      <form action={setPassword} className="mt-2 space-y-2">
                        <input type="hidden" name="id" value={s.id} />
                        <input name="password" type="password" required minLength={12} autoComplete="new-password" aria-label={`New password for ${s.name}`} placeholder="New password, 12+ characters" className="nf-input !py-1 text-sm" />
                        <button className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs">Save password</button>
                      </form>
                    </details>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <form id={f} action={update}>
                      <input type="hidden" name="id" value={s.id} />
                      <button className="mt-0.5 rounded border border-gray-300 bg-white px-3 py-1 text-xs">Save</button>
                    </form>
                  </td>
                </tr>
              );
            })}
          </Table>
          <section className="rounded-lg border border-gray-200 bg-white p-5">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">Add staff</h2>
            <form action={add} className="grid items-end gap-3 text-sm sm:grid-cols-2 lg:grid-cols-[1fr_1fr_11rem_9rem_auto]">
              <label className="block text-xs text-gray-500">Full name<input name="name" required className="nf-input mt-1" /></label>
              <label className="block text-xs text-gray-500">Email<input name="email" type="email" required placeholder="name@nextfab.com" className="nf-input mt-1" /></label>
              <div className="text-xs text-gray-500">Role<div className="mt-1"><Select name="role" ariaLabel="Role" defaultValue="front_desk" options={ROLE_KEYS.map((r) => ({ value: r, label: ROLES[r] }))} /></div></div>
              <label className="block text-xs text-gray-500">Refund limit ($)<input name="refund_limit" type="number" min="0" defaultValue={0} className="nf-input mt-1" /></label>
              <button className="nf-btn px-5 py-2.5 text-sm">Add staff member</button>
            </form>
            <p className="mt-2 text-xs text-gray-500">Refund limit only applies to Member Services. New staff can sign in with Zoho, or a manager sets a password here.</p>
          </section>
        </div>
      )}
    </>
  );
}
