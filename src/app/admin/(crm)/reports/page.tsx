import { can, requireStaff } from "@/lib/auth";
import { REPORTS, type Report } from "@/lib/reports";
import { PageHead } from "@/components/admin/ui";
import WeeklySummary from "@/components/admin/ai/WeeklySummary";
import { aiEnabled } from "@/lib/ai";

export const maxDuration = 60;

const fmt = (v: string | number, money: boolean, col: string) =>
  typeof v === "number" && money && col.includes("$") ? v.toLocaleString("en-US", { style: "currency", currency: "USD" }) : String(v);

// One report: a bar per row for the first numeric column, then the full table.
function ReportCard({ r }: { r: Report }) {
  const barCol = r.columns.findIndex((c, i) => i > 0 && r.rows.some((row) => typeof row[i] === "number"));
  const valueCol = r.money ? r.columns.findIndex((c) => c.includes("$")) : barCol;
  const rows = r.rows.filter((row) => row[0] !== "Total");
  const max = Math.max(1, ...rows.map((row) => Math.abs(Number(row[valueCol] ?? 0))));
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-nf-navy">{r.title}</h2>
          {r.note && <p className="text-xs text-gray-500">{r.note}</p>}
        </div>
        <a href={`/admin/reports/export?r=${r.id}`} className="shrink-0 rounded border border-gray-300 px-2.5 py-1 text-xs">CSV</a>
      </div>
      {!r.rows.length ? <p className="text-sm text-gray-400">No data yet.</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[22rem] text-sm">
          <thead className="text-left text-xs uppercase tracking-wider text-gray-500">
            <tr>{r.columns.map((c, i) => <th key={c} className={`pb-2 font-medium ${i ? "text-right" : ""}`}>{c}</th>)}{valueCol > 0 && <th className="w-1/3" />}</tr>
          </thead>
          <tbody>
            {r.rows.map((row, n) => (
              <tr key={n} className={`border-t border-gray-100 ${row[0] === "Total" ? "font-semibold" : ""}`}>
                {row.map((v, i) => <td key={i} className={`py-1.5 ${i ? "text-right tabular-nums" : ""}`}>{fmt(v, Boolean(r.money), r.columns[i])}</td>)}
                {valueCol > 0 && (
                  <td className="pl-3">
                    {row[0] !== "Total" && <div className={`h-2.5 rounded ${Number(row[valueCol]) < 0 ? "bg-red-400" : "bg-nf-sky"}`} style={{ width: `${(Math.abs(Number(row[valueCol] ?? 0)) / max) * 100}%` }} />}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}

export default async function Reports() {
  const me = await requireStaff("reports");
  const ids = Object.entries(REPORTS).filter(([, d]) => !d.revenue || can(me, "view_revenue")).map(([id]) => id);
  const reports = await Promise.all(ids.map((id) => REPORTS[id].fn().catch((err): Report => ({ id, title: id, columns: [], rows: [], note: `Couldn't load: ${(err as Error).message}` }))));
  return (
    <>
      <PageHead title="Reports" sub="Membership, money and where members come from. Every report downloads as CSV for QuickBooks or Google Sheets." />
      {aiEnabled() && <WeeklySummary />}
      {!can(me, "view_revenue") && <p className="mb-4 rounded bg-gray-50 p-3 text-sm text-gray-600">Revenue reports are hidden for your role.</p>}
      <div className="nf-stagger grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">{reports.map((r) => <ReportCard key={r.id} r={r} />)}</div>
    </>
  );
}
