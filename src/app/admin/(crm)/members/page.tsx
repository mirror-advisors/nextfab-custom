import Link from "next/link";
import { db } from "@/lib/store";
import { requireStaff } from "@/lib/auth";
import { MEMBERSHIP_STATUSES } from "@/lib/picklists";
import { Badge, NewButton, PageHead, Table, fmtDate, statusTone } from "@/components/admin/ui";
import Select from "@/components/Select";

export default async function Members({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await requireStaff("view_members");
  const { q = "", status = "" } = await searchParams;
  let rows = await db.list("members");
  if (status) rows = rows.filter((r) => r.membership_status === status);
  if (q) {
    // Name, email, MMID, badge number, or phone (digits only, so "(215) 555" matches "2155550100").
    const needle = q.trim().toLowerCase(), digits = q.replace(/\D/g, "");
    rows = rows.filter((r) =>
      `${r.first_name} ${r.last_name} ${r.email} ${r.mmid ?? ""} ${r.badge_number ?? ""}`.toLowerCase().includes(needle) ||
      (digits.length >= 4 && String(r.phone ?? "").replace(/\D/g, "").includes(digits)));
  }
  const groups = Object.fromEntries((await db.list("groups")).map((g) => [g.id, g.name]));
  return (
    <>
      <PageHead title="Members" sub="Formerly the Contacts module. Email is unique — duplicates are blocked." action={<NewButton href="/admin/members/new">Create Member</NewButton>} />
      <form className="mb-4 flex flex-wrap gap-2">
        <Select name="status" ariaLabel="Status" defaultValue={status} size="sm" className="w-44" options={[{ value: "", label: "Any status" }, ...MEMBERSHIP_STATUSES.map((s) => ({ value: s, label: s }))]} />
        <input name="q" aria-label="Search" defaultValue={q} placeholder="Name, email, phone, MMID" className="nf-input !w-64 !py-1.5 text-sm" />
        <button className="rounded bg-nf-navy px-3 text-sm text-white">Filter</button>
      </form>
      <Table head={["Name", "Email", "Status", "Type", "Group", "Start date", "Source"]} empty={!rows.length}>
        {rows.map((m) => (
          <tr key={m.id} className="hover:bg-gray-50">
            <td className="px-4 py-3"><Link className="font-medium text-nf-blue" href={`/admin/members/${m.id}`}>{String(m.first_name)} {String(m.last_name ?? "")}</Link></td>
            <td className="px-4 py-3 text-gray-600">{String(m.email ?? "")}</td>
            <td className="px-4 py-3"><Badge tone={statusTone(m.membership_status)}>{String(m.membership_status ?? "")}</Badge></td>
            <td className="px-4 py-3">{String(m.membership_type ?? "")}</td>
            <td className="px-4 py-3">{m.group_id ? String(groups[String(m.group_id)] ?? "") : ""}</td>
            <td className="px-4 py-3 text-gray-500">{fmtDate(m.membership_start_date)}</td>
            <td className="px-4 py-3 text-gray-500">{m.converted_from_lead_id ? "Converted lead" : "Direct"}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}
