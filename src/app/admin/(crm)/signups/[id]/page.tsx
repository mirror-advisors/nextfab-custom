import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db, fileUrl } from "@/lib/store";
import { money, PLANS, type PlanId } from "@/lib/pricing";
import { markPaid, runIntegration } from "@/lib/integration";
import { can, requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { freshPaymentLink, safeMemberLink } from "@/lib/admin-stripe";
import { stripe } from "@/lib/integration";
import ConfirmSubmit from "@/components/admin/ConfirmSubmit";
import CopyLink from "@/components/admin/CopyLink";
import { Badge, Card, DL, PageHead, fmtDate, fmtDateTime, statusTone } from "@/components/admin/ui";
import { ago, signupState, linkExpiresAt } from "@/lib/unpaid";
import { DiscountProofCheck, PhotoCheck } from "@/components/admin/ai/Panels";
import { aiEnabled } from "@/lib/ai";

export const maxDuration = 60;

// "@handle" → Instagram; bare domains get https://; anything else that isn't http(s) is not linked.
function proofHref(v: string) {
  if (/^@[\w.]+$/.test(v)) return `https://instagram.com/${v.slice(1)}`;
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${v.replace(/^[a-z]+:/i, "")}`;
}

export default async function SignupDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ link?: string; e?: string }> }) {
  const me = await requireStaff("view_members");
  const { id } = await params;
  const sp = await searchParams;
  const s = await db.get("signups", id);
  if (!s) notFound();
  const [photo, proof, sig, group] = await Promise.all([
    fileUrl(s.photo_path), fileUrl(s.discount_proof_path), fileUrl(s.signature_path),
    s.group_id ? db.get("groups", String(s.group_id)) : null,
  ]);

  const who = `${s.first_name} ${s.last_name}`;
  async function retry() {
    "use server";
    const staff = await requireStaff("retry_signup");
    let result = "ok";
    try { await runIntegration(id); } catch (err) { result = (err as Error).message; /* status written to record */ }
    await audit(staff, { action: "signup.retry", summary: `Retried sign-up for ${who}: ${result}`, target_type: "signup", target_id: id, member_id: (s!.member_id as string) ?? null });
    redirect(`/admin/signups/${id}`);
  }
  async function paid() {
    "use server";
    // Managers only: this marks money as received without Stripe.
    const staff = await requireStaff("manage_staff");
    const cur = await db.get("signups", id);
    if (!cur || cur.status !== "pending_payment") redirect(`/admin/signups/${id}?e=${encodeURIComponent("Only a sign-up waiting for payment can be marked paid.")}`);
    // Close the online payment page so the member can't also pay there.
    const sid = String(cur!.stripe_session_id ?? "");
    if (stripe && sid.startsWith("cs_")) {
      const sess = await stripe.checkout.sessions.retrieve(sid).catch(() => null);
      if (sess?.status === "complete") redirect(`/admin/signups/${id}?e=${encodeURIComponent("Stripe already has a payment for this sign-up. Refresh the page.")}`);
      if (sess?.status === "open") await stripe.checkout.sessions.expire(sid).catch(() => null);
    }
    await markPaid(id);
    await audit(staff, { action: "signup.mark_paid", summary: `Marked ${who}'s sign-up as paid by hand (payment taken outside Stripe Checkout)`, target_type: "signup", target_id: id, member_id: (s!.member_id as string) ?? null, amount: Number(s!.total ?? 0) });
    redirect(`/admin/signups/${id}`);
  }
  async function link() {
    "use server";
    const staff = await requireStaff("send_links");
    let url = "";
    try { url = await freshPaymentLink(id); } catch (err) { redirect(`/admin/signups/${id}?e=${encodeURIComponent((err as Error).message)}`); }
    await audit(staff, { action: "link.payment", summary: `Created a new payment link for ${who}`, target_type: "signup", target_id: id, member_id: (s!.member_id as string) ?? null });
    redirect(`/admin/signups/${id}?link=${encodeURIComponent(url)}`);
  }

  const lines = (s.quote_lines as { label: string; amount: number }[]) ?? [];
  const addons = ["credits", "adobe", "shipping", "access24"].filter((a) => s[`addon_${a}`]);

  return (
    <>
      <PageHead
        title={`${s.first_name} ${s.last_name}`}
        sub={`${String(s.type).replace("-", " ")} sign-up · ${fmtDateTime(s.created_at)}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Link href={`/admin/signups/${id}/agreement`} className="rounded border border-gray-300 bg-white px-3 py-2 text-sm">View signed agreement</Link>
            {s.member_id ? <Link href={`/admin/members/${s.member_id}`} className="rounded border border-gray-300 bg-white px-3 py-2 text-sm">Open member →</Link> : null}
          </div>
        }
      />

      <div className={`mb-6 flex flex-wrap items-center gap-4 rounded-lg border p-4 ${s.integration_status === "Error" ? "border-red-200 bg-red-50" : "border-gray-200 bg-white"}`}>
        <div className="flex gap-2"><Badge tone={signupState(s).tone}>{signupState(s).label}</Badge><Badge tone={statusTone(s.integration_status)}>Integration: {String(s.integration_status)}</Badge></div>
        {s.status === "pending_payment" && <p className="text-sm text-gray-600">Signed {ago(s.created_at)}. {signupState(s).key === "unpaid_link_expired" ? "The payment link has expired; send a new one." : `The payment link works until ${fmtDateTime(new Date(linkExpiresAt(s)).toISOString())}.`}</p>}
        {s.status === "never_paid" && <p className="text-sm text-gray-600">Closed after a week without payment. Sending a new payment link reopens it.</p>}
        {Boolean(s.integration_error) && <p className="text-sm text-red-800">{String(s.integration_error)}</p>}
        <div className="ml-auto flex flex-wrap gap-2">
          {can(me, "send_links") && s.status !== "paid" && s.status !== "complete" && Number(s.total ?? 0) >= 0 && <form action={link}><button className="rounded bg-nf-blue px-3 py-1.5 text-sm text-white">{s.status === "never_paid" ? "Reopen with a new payment link" : "New payment link"}</button></form>}
          {can(me, "retry_signup") && s.status !== "paid" && s.status !== "complete" && <form action={retry}><button className="rounded bg-nf-navy px-3 py-1.5 text-sm text-white">Retry integration</button></form>}
          {can(me, "manage_staff") && s.status === "pending_payment" && <form action={paid}><ConfirmSubmit label="Mark as paid" confirm="Mark paid without a Stripe payment" /></form>}
        </div>
      </div>
      {sp.e && <p className="mb-4 rounded bg-red-50 p-3 text-red-800">{sp.e}</p>}
      {safeMemberLink(sp.link) && (
        <div className="mb-6 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sky-900">
          <p className="font-medium">New payment link ready: send it to {String(s.email)}. The old link no longer works.</p>
          <CopyLink url={safeMemberLink(sp.link)!} email={String(s.email)} subject="Finish your NextFab membership payment" />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr] [&>*]:min-w-0 [&_dd]:break-all">
        <div className="space-y-6">
          <Card title="Selection">
            <DL items={[
              ["Plan", s.plan ? PLANS[s.plan as PlanId]?.label : null],
              ["Discount", s.discount_type ? `${s.discount_type} — ${s.discount_plan}` : null],
              ["Proof", s.discount_proof_link ? <a className="text-nf-blue underline" rel="noopener noreferrer" href={proofHref(String(s.discount_proof_link))} target="_blank">{String(s.discount_proof_link)}</a> : proof ? <a className="text-nf-blue underline" href={proof} target="_blank">View upload</a> : null],
              ["Add-ons", addons.join(", ")],
              ["Group", group ? `${group.name}${group.is_subtenant ? " (Subtenant)" : ""}` : null],
              ["Course", s.course_name as string],
            ]} />
          </Card>
          {aiEnabled() && Boolean(s.discount_proof_path) && (
            <Card title="Discount proof check">
              <DiscountProofCheck signup={s} />
            </Card>
          )}
          <Card title="Member information">
            <DL items={[
              ["Email", s.email as string], ["Phone", s.phone as string], ["Preferred name", s.preferred_name as string], ["Date of birth", fmtDate(s.dob)],
              ["Address", [s.address_line1, s.address_line2, s.city, s.state, s.postal_code, s.country].filter(Boolean).join(", ")],
              ["Emergency contact", `${s.ec_first_name} ${s.ec_last_name} · ${s.ec_phone}`],
            ]} />
          </Card>
          <Card title="Integration">
            <DL items={[["Member record", s.member_id as string], ["Stripe customer", s.stripe_customer_id as string], ["Checkout session", s.stripe_session_id as string], ["Paid at", fmtDateTime(s.paid_at)], ["Signer IP", s.signer_ip as string], ["Terms version", s.terms_version as string]]} />
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Amount">
            <ul className="space-y-1 text-sm">{lines.map((l) => <li key={l.label} className="flex justify-between"><span>{l.label}</span><span>{money(l.amount)}</span></li>)}</ul>
            <dl className="mt-3 space-y-1 border-t pt-3 text-sm">
              <div className="flex justify-between"><dt>Sub Total</dt><dd>{money(Number(s.subtotal ?? 0))}</dd></div>
              {Number(s.coupon_discount) > 0 && <div className="flex justify-between text-emerald-700"><dt>Coupon {String(s.coupon_code)}</dt><dd>−{money(Number(s.coupon_discount))}</dd></div>}
              <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd>{money(Number(s.total ?? 0))}{s.interval && s.interval !== "one-time" ? ` / ${s.interval}` : ""}</dd></div>
            </dl>
          </Card>
          <Card title="Member ID photo">
            {photo ? (String(s.photo_path).endsWith(".pdf") ? <a href={photo} className="text-nf-blue underline" target="_blank">Open PDF</a> : <img src={photo} alt="Member photo" className="max-h-64 rounded" />) : <p className="text-gray-400">None</p>}
            <PhotoCheck kind="signup" id={id} path={s.photo_path} />
          </Card>
          <Card title="Signature">
                        {sig && <img src={sig} alt="Signature" className="w-full rounded border bg-white" />}
          </Card>
        </div>
      </div>
    </>
  );
}
