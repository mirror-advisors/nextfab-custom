import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { db, readStoredFile } from "@/lib/store";
import { agreementKeyOk } from "@/lib/agreement-link";
import AgreementDocument from "@/components/AgreementDocument";

// The signed agreement behind the "Agreement Link" on the member's Zoho record. No login: the
// link's key (lib/agreement-link.ts) is the permission. Not indexed, not cached.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "NextFab Membership Agreement", robots: { index: false, follow: false } };

export default async function SignedAgreement({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> }) {
  const [{ id }, { k }] = await Promise.all([params, searchParams]);
  if (!agreementKeyOk(id, k)) notFound();
  const s = await db.get("signups", id);
  if (!s || !s.signed_at) notFound();
  // The signature inline, so it shows without the staff-only file route.
  let signature: string | null = null;
  if (typeof s.signature_path === "string" && s.signature_path) {
    const f = await readStoredFile(s.signature_path).catch(() => null);
    if (f) signature = `data:${f.type};base64,${f.bytes.toString("base64")}`;
  }
  return <main className="min-h-screen bg-gray-50 py-8 print:bg-white print:py-0"><AgreementDocument s={s} signature={signature} /></main>;
}
