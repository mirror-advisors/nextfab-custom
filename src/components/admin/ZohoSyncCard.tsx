// Where this record stands in Zoho CRM, with a button to push it again. Renders nothing
// unless the Zoho sync is switched on (ZOHO_SYNC=1).
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { pushRow, syncStatus, type SyncTable } from "@/lib/zoho-sync";
import { Badge, Card, fmtDateTime } from "./ui";

const TONE = { ok: "green", pending: "amber", error: "red" } as const;
const LABEL = { ok: "Synced", pending: "Sending…", error: "Failed" } as const;

export default async function ZohoSyncCard({ table, id, path, canEdit }: { table: SyncTable; id: string; path: string; canEdit: boolean }) {
  const s = await syncStatus(table, id);
  if (!s) return null;

  async function syncNow() {
    "use server";
    await requireStaff("edit_members");
    await pushRow(table, id);
    revalidatePath(path);
  }

  const st = s.status as keyof typeof TONE;
  return (
    <Card title="Zoho CRM">
      <div className="space-y-2 text-sm">
        <p>{TONE[st] ? <Badge tone={TONE[st]}>{LABEL[st]}</Badge> : <Badge>Not sent yet</Badge>}
          {s.syncedAt && <span className="ml-2 text-gray-500">{fmtDateTime(s.syncedAt)}</span>}</p>
        {s.zohoId && <p className="text-gray-500">Zoho ID <code className="select-all text-xs">{s.zohoId}</code></p>}
        {s.error && <p className="break-words text-red-700">{s.error}</p>}
        {canEdit && (
          <form action={syncNow}>
            <button className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm">{st === "error" ? "Retry" : "Send to Zoho now"}</button>
          </form>
        )}
      </div>
    </Card>
  );
}
