// Server-side AI panels. Each is rendered inside <Suspense>, so the rest of the page
// shows straight away and the panel fills in when the AI answers. If AI is off or
// the call fails, the page simply works as before.
import { Suspense } from "react";
import type { Row } from "@/lib/store";
import { aiEnabled, AiError } from "@/lib/ai";
import { checkDiscountProof, checkInsurance, checkPhoto, memberBrief, type memberFacts } from "@/lib/ai-features";
import { AiBriefView, AiLabel } from "./AiBrief";
import UseDateButton from "./UseDateButton";

const Waiting = ({ what }: { what: string }) => (
  <div className="animate-pulse rounded-lg border border-violet-100 bg-violet-50/40 p-4 text-sm text-violet-700">✦ AI is {what}…</div>
);
const Failed = ({ err }: { err: unknown }) => (
  <p className="rounded border border-gray-200 bg-gray-50 p-3 text-xs text-gray-500">✦ AI couldn&apos;t help here: {err instanceof AiError ? err.message.replace(/\.$/, "") : "something went wrong"}. Everything else on the page works as usual.</p>
);
const yn = (v: string) => (v === "yes" ? "✓" : v === "no" ? "✗" : "?");
const tone = (v: string) => (v === "yes" ? "text-emerald-700" : v === "no" ? "text-red-700" : "text-amber-700");

// ---- 1. Member brief ----
async function Brief({ memberId, email, facts }: { memberId: string; email: string; facts: ReturnType<typeof memberFacts> }) {
  try {
    return <AiBriefView memberId={memberId} email={email} initial={await memberBrief(memberId, facts)} />;
  } catch (err) { return <Failed err={err} />; }
}
export function MemberBriefPanel(props: { memberId: string; email: string; facts: ReturnType<typeof memberFacts> }) {
  if (!aiEnabled()) return null;
  return <Suspense fallback={<Waiting what="reading this member's record" />}><Brief {...props} /></Suspense>;
}

// ---- 2. Document checks ----
async function Discount({ signup }: { signup: Row }) {
  try {
    const r = await checkDiscountProof(signup);
    if (!r) return null;
    const c = r.value;
    return (
      <div className="space-y-1.5 text-sm">
        <AiLabel model={r.model} at={r.at} />
        <p>{c.summary}</p>
        <ul className="space-y-0.5">
          <li className={tone(c.supports_discount)}>{yn(c.supports_discount)} Right kind of proof for &ldquo;{String(signup.discount_type)}&rdquo; · {c.document_type}</li>
          <li className={tone(c.name_matches)}>{yn(c.name_matches)} Name{c.name_on_document ? `: ${c.name_on_document}` : " not readable"}</li>
          <li className={tone(c.expired === "no" ? "yes" : c.expired === "yes" ? "no" : "unclear")}>{c.expired === "no" ? "✓" : c.expired === "yes" ? "✗" : "?"} {c.expiry_date ? `Expires ${c.expiry_date}` : "No expiry date shown"}</li>
        </ul>
        {c.concerns.map((x) => <p key={x} className="text-amber-800">⚠ {x}</p>)}
        <p className="text-xs text-gray-500">Open the upload and confirm before closing this in Needs attention.</p>
      </div>
    );
  } catch (err) { return <Failed err={err} />; }
}
export function DiscountProofCheck({ signup }: { signup: Row }) {
  if (!aiEnabled() || !signup.discount_proof_path) return null;
  return <Suspense fallback={<Waiting what="reading the discount proof" />}><Discount signup={signup} /></Suspense>;
}

async function Insurance({ req, member, canEdit }: { req: Row; member: Row | null; canEdit: boolean }) {
  try {
    const r = await checkInsurance(req, member);
    if (!r) return null;
    const c = r.value;
    const current = req.coi_end_date ? String(req.coi_end_date).slice(0, 10) : null;
    return (
      <div className="space-y-1.5 text-sm">
        <AiLabel model={r.model} at={r.at} />
        <p>{c.summary}</p>
        <ul className="space-y-0.5">
          <li className={tone(c.name_matches)}>{yn(c.name_matches)} Insured: {c.insured_name ?? "not readable"}{c.insurer ? ` · ${c.insurer}` : ""}</li>
          <li>Policy {c.start_date ?? "?"} to <b>{c.end_date ?? "?"}</b>{current && c.end_date && current !== c.end_date ? <span className="text-amber-800"> (form says {current})</span> : null}</li>
          <li>General liability: {c.general_liability ?? "not found"}</li>
          <li className={tone(c.nextfab_listed)}>{yn(c.nextfab_listed)} NextFab named on the certificate</li>
        </ul>
        {c.concerns.map((x) => <p key={x} className="text-amber-800">⚠ {x}</p>)}
        {canEdit && c.end_date && /^\d{4}-\d{2}-\d{2}$/.test(c.end_date) && c.end_date !== current && <UseDateButton field="coi_end_date" value={c.end_date} label={`Put ${c.end_date} in "COI end date"`} />}
      </div>
    );
  } catch (err) { return <Failed err={err} />; }
}
export function InsuranceCheck(props: { req: Row; member: Row | null; canEdit: boolean }) {
  if (!aiEnabled() || !props.req.coi_path) return null;
  return <Suspense fallback={<Waiting what="reading the insurance certificate" />}><Insurance {...props} /></Suspense>;
}

async function Photo({ kind, id, path }: { kind: "signup" | "member"; id: string; path: unknown }) {
  try {
    const r = await checkPhoto(kind, id, path);
    if (!r) return null;
    const c = r.value;
    const ok = c.usable_for_badge;
    return (
      <div className="mt-2 space-y-1 text-xs">
        <p className={`font-medium ${tone(ok)}`}>{ok === "yes" ? "✓ Usable for a badge" : ok === "no" ? "✗ Not usable for a badge" : "? Check this photo"} <AiLabel /></p>
        {c.problems.map((x) => <p key={x} className="text-amber-800">⚠ {x}</p>)}
      </div>
    );
  } catch (err) { return <Failed err={err} />; }
}
export function PhotoCheck(props: { kind: "signup" | "member"; id: string; path: unknown }) {
  if (!aiEnabled() || !props.path || String(props.path).endsWith(".pdf")) return null;
  return <Suspense fallback={<p className="mt-2 animate-pulse text-xs text-violet-700">✦ AI is checking the photo…</p>}><Photo {...props} /></Suspense>;
}
