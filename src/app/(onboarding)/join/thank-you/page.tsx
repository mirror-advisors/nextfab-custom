import { db, type Row } from "@/lib/store";
import { confirmCheckout } from "@/lib/integration";
import { codesOnScreen } from "@/lib/portal-auth";
import { mailConfigured } from "@/lib/mailer";
import AutoRefresh from "@/components/AutoRefresh";
import ThankYouScreen, { Confirming, NotYet, niceName, type View } from "./ThankYouScreen";

export const dynamic = "force-dynamic";

function viewFor(s: Row | null, member: Row | null): View {
  if (!s) return "unknown";
  if (s.status !== "paid" && s.status !== "complete") return "pending";
  if (s.type === "maker-series") return "course";
  if (s.type === "group") return member?.membership_status === "Active" ? "member" : "group";
  if (s.status === "complete") return "subtenant";
  return "member";
}

export default async function ThankYou({ searchParams }: { searchParams: Promise<{ t?: string; session_id?: string }> }) {
  const { t, session_id } = await searchParams;
  const found = t ? await db.findOne("signups", { resume_token: t }) : null;
  // Stripe sends people back at almost the same moment it finishes the payment, so the
  // first check can be a moment early. Re-check briefly before deciding it isn't paid.
  let s = found ? (await confirmCheckout(found.id, session_id).catch(() => found)) ?? found : null;
  const backFromStripe = Boolean(s && session_id && session_id === s.stripe_session_id);
  for (let i = 0; i < 3 && s && backFromStripe && s.status === "pending_payment"; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    s = (await confirmCheckout(String(s.id), session_id).catch(() => s)) ?? s;
  }
  const member = s?.member_id ? await db.get("members", String(s.member_id)).catch(() => null) : null;
  const group = s?.group_id ? await db.get("groups", String(s.group_id)).catch(() => null) : null;
  const view = viewFor(s, member);
  const name = s ? niceName(s.preferred_name || s.first_name) : "";
  const fullName = s ? [name, niceName(s.last_name)].filter(Boolean).join(" ") : "";
  const email = String(s?.email ?? "");
  // What the badge says under the name: the course, the group, or the plan.
  const planLabel = view === "course" ? String(s?.course_name ?? "Maker Series course")
    : view === "group" || view === "subtenant" ? String(group?.name ?? "Your group")
    : String(member?.membership_type ?? "Membership");

  return (
    <ThankYouScreen
      view={view}
      name={name}
      fullName={fullName}
      planLabel={planLabel}
      email={email}
      // The portal link only promises sign-in where it actually works today.
      portalReady={Boolean(email) && (mailConfigured() || codesOnScreen(email))}
      t={t}
      pending={backFromStripe ? <AutoRefresh waiting={<Confirming />} fallback={<NotYet name={name} t={t} />} /> : undefined}
    />
  );
}
