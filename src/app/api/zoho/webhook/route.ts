import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getRecord, zohoConfigured, ZohoError } from "@/lib/zoho";
import { pullRecord, syncEnabled } from "@/lib/zoho-sync";

export const runtime = "nodejs";

// Zoho → app: a Zoho workflow rule (create/edit on Members, Leads and Group Accounts) calls
// this webhook with the module and record ID:
//   POST {APP}/api/zoho/webhook, header X-NF-Webhook-Key: ZOHO_WEBHOOK_KEY,
//   body (form data): module=<Contacts|Leads|Accounts>, id=${!<Module>.id}
// Zoho doesn't sign webhooks, so a shared key is the only check. The body carries only IDs:
// the record is always read back from Zoho, never trusted from the request.
//
// With ZOHO_SYNC=1 the record is written into the app's copy (src/lib/zoho-sync.ts, raw writes,
// so it isn't pushed back to Zoho). Without it, the call is only logged.
const MODULES = new Set(["Contacts", "Leads", "Accounts"]);

function authorized(req: Request): boolean {
  const want = process.env.ZOHO_WEBHOOK_KEY;
  if (!want) return false;
  const got = req.headers.get("x-nf-webhook-key") ?? "";
  const a = crypto.createHash("sha256").update(want).digest();
  const b = crypto.createHash("sha256").update(got).digest();
  return crypto.timingSafeEqual(a, b);
}

async function readBody(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const j = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, String(v ?? "")]));
  }
  // Zoho's "form data" body may be urlencoded or multipart; formData() reads both.
  const form = await req.formData().catch(() => null);
  if (!form) return {};
  return Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string") as [string, string][]);
}

export async function POST(req: Request) {
  if (!zohoConfigured() || !process.env.ZOHO_WEBHOOK_KEY) return NextResponse.json({ error: "Zoho not configured" }, { status: 503 });
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await readBody(req);
  const mod = body.module ?? "";
  const id = body.id ?? "";
  if (!MODULES.has(mod) || !/^\d{6,25}$/.test(id)) return NextResponse.json({ error: "Expected module and id" }, { status: 400 });

  try {
    const record = await getRecord(mod, id);
    if (!record) return NextResponse.json({ received: true, found: false });
    if (!syncEnabled()) {
      console.info("[zoho-webhook]", mod, id, `modified ${record.Modified_Time} (sync off)`);
      return NextResponse.json({ received: true, found: true, synced: false });
    }
    const r = await pullRecord(mod, record);
    console.info("[zoho-webhook]", mod, id, r?.action ?? "skipped");
    return NextResponse.json({ received: true, found: true, synced: true, action: r?.action ?? null });
  } catch (e) {
    // Zoho doesn't retry webhooks; the catch-up (/api/zoho/sync) picks the record up by its Modified_Time.
    const err = e as ZohoError;
    console.error("[zoho-webhook]", mod, id, err.code ?? "", err.message);
    return NextResponse.json({ error: "Zoho sync failed" }, { status: 502 });
  }
}
