import { NextResponse } from "next/server";
import { can, currentStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { REPORTS, toCsv } from "@/lib/reports";

export async function GET(req: Request) {
  const me = await currentStaff();
  if (!me || !can(me, "reports")) return new NextResponse("Not allowed", { status: 403 });
  const id = new URL(req.url).searchParams.get("r") ?? "";
  const def = Object.hasOwn(REPORTS, id) ? REPORTS[id] : undefined;
  if (!def) return new NextResponse("Unknown report", { status: 404 });
  if (def.revenue && !can(me, "view_revenue")) return new NextResponse("Not allowed", { status: 403 });
  const report = await def.fn();
  await audit(me, { action: "report.export", summary: `Downloaded "${report.title}" as CSV`, target_type: "report", target_id: id });
  return new NextResponse(toCsv(report), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="nextfab-${id}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
