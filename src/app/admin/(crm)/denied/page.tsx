import Link from "next/link";
import { requireStaff, ROLES } from "@/lib/auth";
import { PageHead } from "@/components/admin/ui";

const NEED: Record<string, string> = {
  view_members: "look up members",
  edit_members: "edit member details",
  create_records: "create members or leads",
  retry_signup: "retry sign-ups",
  send_links: "send payment links",
  view_payments: "see payments",
  refund: "refund charges",
  coupons: "manage coupons",
  approve_requests: "approve member requests",
  approve_access24: "approve 24-hour access",
  reports: "see reports",
  manage_staff: "manage staff",
};

export default async function Denied({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const me = await requireStaff();
  const { need } = await searchParams;
  return (
    <>
      <PageHead title="Not available for your role" sub={`You're signed in as ${me.name} (${ROLES[me.role]}).`} />
      <p className="max-w-xl rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
        Your role can&apos;t {NEED[need ?? ""] ?? "do that"}. Ask a manager if you need it.
      </p>
      <Link href="/admin" className="mt-6 inline-block text-nf-blue underline">Back to the dashboard</Link>
    </>
  );
}
