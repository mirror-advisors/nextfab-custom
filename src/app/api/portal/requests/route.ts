import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, normEmail } from "@/lib/store";
import { createRequest, CANCEL_REASONS, PLAN_CHOICES, ADDON_CHOICES } from "@/lib/requests";

export const runtime = "nodejs";

// Contract for the member portal (Tyron's build). The portal signs the member in and
// calls this server-to-server with PORTAL_API_KEY; the browser never calls it directly.
//
// POST /api/portal/requests
//   headers: x-portal-key: <PORTAL_API_KEY>
//   body: { email, type: "cancel" | "plan_change" | "group_remove" | "other",
//           reason?, note?, plan?, addons?: string[] }
// → 201 { id, status: "open" }  ·  400 bad input  ·  401 bad key  ·  404 no such member  ·  409 already open
//
// GET /api/portal/requests?email=…  → the member's requests with status and staff reply.
const Body = z.object({
  email: z.string().email(),
  type: z.enum(["cancel", "plan_change", "group_remove", "other"]),
  reason: z.string().max(100).optional(),
  note: z.string().max(2000).optional(),
  plan: z.string().optional(),
  addons: z.array(z.string()).optional(),
});

function authorized(req: Request) {
  const key = process.env.PORTAL_API_KEY;
  const got = req.headers.get("x-portal-key") ?? "";
  if (!key) return false;
  const a = Buffer.from(got), b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!process.env.PORTAL_API_KEY) return NextResponse.json({ error: "Portal requests are not configured (PORTAL_API_KEY)" }, { status: 503 });
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request", issues: parsed.error.issues }, { status: 400 });
  const b = parsed.data;
  if (b.type === "cancel" && b.reason && !CANCEL_REASONS.includes(b.reason)) return NextResponse.json({ error: `reason must be one of: ${CANCEL_REASONS.join(", ")}` }, { status: 400 });
  if (b.type === "plan_change") {
    if (!PLAN_CHOICES.some((p) => p.key === b.plan)) return NextResponse.json({ error: `plan must be one of: ${PLAN_CHOICES.map((p) => p.key).join(", ")}` }, { status: 400 });
    const bad = (b.addons ?? []).filter((a) => !ADDON_CHOICES.some((x) => x.id === a));
    if (bad.length) return NextResponse.json({ error: `unknown add-ons: ${bad.join(", ")}` }, { status: 400 });
  }
  const member = await db.findOne("members", { email: normEmail(b.email) });
  if (!member) return NextResponse.json({ error: "No member with that email" }, { status: 404 });
  try {
    const row = await createRequest({
      memberId: member.id, type: b.type, reason: b.reason ?? null, note: b.note ?? null,
      details: b.type === "plan_change" ? { plan: b.plan, addons: b.addons ?? [] } : null, source: "portal",
    });
    return NextResponse.json({ id: row.id, status: row.status }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 409 });
  }
}

export async function GET(req: Request) {
  if (!process.env.PORTAL_API_KEY) return NextResponse.json({ error: "Portal requests are not configured (PORTAL_API_KEY)" }, { status: 503 });
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const email = new URL(req.url).searchParams.get("email");
  const member = email ? await db.findOne("members", { email: normEmail(email) }) : null;
  if (!member) return NextResponse.json({ error: "No member with that email" }, { status: 404 });
  const rows = await db.list("member_requests", { eq: { member_id: member.id } });
  return NextResponse.json(rows.map((r) => ({
    id: r.id, type: r.type, status: r.status, reason: r.reason, note: r.note, details: r.details,
    reply: r.decision_note, effective_date: r.effective_date, created_at: r.created_at, decided_at: r.decided_at,
  })));
}
