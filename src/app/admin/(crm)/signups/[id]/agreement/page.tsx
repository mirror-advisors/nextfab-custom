import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { db, fileUrl } from "@/lib/store";
import AgreementDocument from "@/components/AgreementDocument";

// Printable signed agreement (browser "Save as PDF"), replacing Zoho's generated PDF.
export default async function Agreement({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff("view_members");
  const { id } = await params;
  const s = await db.get("signups", id);
  if (!s) notFound();
  return <AgreementDocument s={s} signature={await fileUrl(s.signature_path)} />;
}
