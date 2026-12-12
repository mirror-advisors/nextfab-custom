import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { catchUp } from "@/lib/zoho-sync";

export const runtime = "nodejs";
export const maxDuration = 300;

// Zoho catch-up: retries failed pushes and pulls records changed in Zoho since the last run
// (webhooks aren't retried by Zoho, so this is the safety net), and finishes paid sign-ups'
// details on the Contact. Runs every 15 minutes (vercel.json "zoho-catch-up"):
//   GET /api/zoho/sync   with   Authorization: Bearer $CRON_SECRET
// Vercel's scheduler sends that header itself when CRON_SECRET is set on the project.
function authorized(req: Request) {
  const want = process.env.CRON_SECRET;
  if (!want) return false;
  const got = req.headers.get("authorization") ?? "";
  const a = crypto.createHash("sha256").update(`Bearer ${want}`).digest();
  const b = crypto.createHash("sha256").update(got).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await catchUp());
  } catch (e) {
    console.error("[zoho-sync] catch-up failed:", (e as Error).message);
    return NextResponse.json({ error: "Catch-up failed" }, { status: 502 });
  }
}
