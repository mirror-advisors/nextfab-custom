// The four AI helpers in the staff console. Each one gathers only the facts it needs,
// asks Gemini for a fixed JSON shape, and saves the answer (see remembered() in ai.ts).
import { db, readStoredFile, type Row } from "./store";
import { generate, filePart, remembered, READABLE, AiError, type Schema, type Saved } from "./ai";
import { customerBilling, type Billing } from "./admin-stripe";
import { previewRequest, PLAN_CHOICES, REQUEST_LABEL, type RequestType } from "./requests";
import { PLANS, DISCOUNT_PLANS, ADDONS, type AddonId } from "./pricing";
import { today } from "./integration";

const yes3: { type: "STRING"; enum: string[] } = { type: "STRING", enum: ["yes", "no", "unclear"] };
const d = (v: unknown) => (v ? String(v).slice(0, 10) : null);

// ---------------------------------------------------------------------------------
// 1. Member brief: what's going on, what to do next, and a message to the member.
// ---------------------------------------------------------------------------------
export type MemberBrief = {
  situation: "ok" | "needs_attention" | "urgent";
  summary: string;
  next_steps: { step: string; why: string }[];
  message: { needed: boolean; subject: string; body: string };
};

const BRIEF_SCHEMA: Schema = {
  type: "OBJECT",
  properties: {
    situation: { type: "STRING", enum: ["ok", "needs_attention", "urgent"] },
    summary: { type: "STRING", description: "2-3 sentences for staff about this member's situation right now" },
    next_steps: {
      type: "ARRAY",
      description: "Up to 3 concrete steps for staff, most important first. Empty if nothing is needed.",
      items: { type: "OBJECT", properties: { step: { type: "STRING" }, why: { type: "STRING" } }, required: ["step", "why"] },
    },
    message: {
      type: "OBJECT",
      description: "A short email staff could send the member. needed=false when no message is useful.",
      properties: { needed: { type: "BOOLEAN" }, subject: { type: "STRING" }, body: { type: "STRING" } },
      required: ["needed", "subject", "body"],
    },
  },
  required: ["situation", "summary", "next_steps", "message"],
};

const BRIEF_TASK = `Write a brief for a staff member who just opened this member's record.
- summary: what matters right now (payment problems, unpaid sign-up, open requests, approvals waiting, cancellation, 24-hour access). If all is well, say so in one sentence.
- next_steps: use the names of the buttons staff have in the console when they fit: "Card-update link", "New payment link", "Retry now", "Approve group membership", "Open sign-up", "Requests page", "Refund". Don't suggest anything the facts don't support.
- urgent = money is failing or the member can't use the space; needs_attention = something is waiting on staff; ok = nothing to do.
- message.body: greet the member by first name, explain plainly what they need to do (if anything), and sign off "NextFab Member Services". If a link is needed, write "[link]" where staff will paste it.`;

/** Facts for the brief. Leaves out address, phone, date of birth and emergency contact on purpose. */
export function memberFacts(x: { m: Row; bill: Billing | null; requests: Row[]; signups: Row[]; access24: Row[]; log: Row[]; group: Row | null; refundRequests: Row[] }) {
  const { m, bill } = x;
  return {
    today: today(),
    member: {
      first_name: m.first_name, status: m.membership_status, membership: m.membership_type, member_since: d(m.membership_start_date),
      group: x.group ? `${x.group.name}${x.group.is_subtenant ? " (subtenant)" : ""}` : null,
      access24: m.access24_status ?? null, insurance_ends: d(m.coi_end_date), hold_tags_out: Number(m.hold_tags_out ?? 0),
      cancellation: m.cancel_effective_date ? { ends: d(m.cancel_effective_date), reason: m.cancel_reason ?? null } : null,
    },
    billing: bill ? {
      subscription: bill.subscription ? { status: bill.subscription.status, ends: d(bill.subscription.cancelAt), items: bill.subscription.items, discounts: bill.subscription.discounts.map((x) => x.code ?? x.name) } : null,
      card: bill.card ? { brand: bill.card.brand, expires: bill.card.exp } : "no card on file",
      next_charge: bill.next,
      failed_payment: bill.failed ? { amount: bill.failed.amount, date: d(bill.failed.date), attempts: bill.failed.attempts } : null,
      recent_invoices: bill.invoices.slice(0, 6).map((i) => ({ date: d(i.date), amount: i.amount, paid: i.paid, refunded: i.refunded, status: i.status })),
    } : "no Stripe billing (group-billed, subtenant, or not set up)",
    signups: x.signups.slice(0, 3).map((s) => ({ date: d(s.created_at), type: s.type, status: s.status, total: s.total, coupon: s.coupon_code ?? null, error: s.integration_error ?? null })),
    requests: x.requests.slice(0, 5).map((r) => ({ date: d(r.created_at), type: r.type, status: r.status, reason: r.reason ?? null, note: r.note ?? null, staff_reply: r.decision_note ?? null })),
    refund_requests_waiting: x.refundRequests.filter((r) => (r.payload as Record<string, unknown>)?.member_id === m.id).map((r) => ({ amount: (r.payload as Record<string, unknown>).amount, reason: (r.payload as Record<string, unknown>).reason })),
    access24_requests: x.access24.slice(0, 2).map((r) => ({ date: d(r.created_at), status: r.status })),
    recent_staff_actions: x.log.slice(0, 10).map((l) => ({ date: d(l.created_at), by: l.staff_name, what: l.summary })),
  };
}

export async function memberBrief(memberId: string, facts: ReturnType<typeof memberFacts>, fresh = false): Promise<Saved<MemberBrief>> {
  return remembered("member_brief", memberId, facts, () =>
    generate<MemberBrief>({ task: BRIEF_TASK, schema: BRIEF_SCHEMA, parts: [{ text: `Facts (JSON):\n${JSON.stringify(facts)}` }] }), { fresh });
}

/** For the inbox, where the page hasn't loaded the member's data yet. */
export async function loadMemberFacts(memberId: string) {
  const m = await db.get("members", memberId);
  if (!m) throw new AiError("Member not found.");
  const [bill, requests, signups, access24, log, group, refundRequests] = await Promise.all([
    customerBilling(String(m.stripe_customer_id ?? "")).catch(() => null),
    db.list("member_requests", { eq: { member_id: memberId } }),
    db.list("signups", { eq: { member_id: memberId } }),
    db.list("access24_requests", { eq: { member_id: memberId } }),
    db.list("audit_log", { eq: { member_id: memberId }, limit: 10 }),
    m.group_id ? db.get("groups", String(m.group_id)) : null,
    db.list("inbox_state", { eq: { kind: "refund_request", status: "open" } }),
  ]);
  return memberFacts({ m, bill, requests, signups, access24, log, group, refundRequests });
}

// ---------------------------------------------------------------------------------
// 2. Document checks: discount proof, insurance certificate, member photo.
// ---------------------------------------------------------------------------------
async function fileFor(key: unknown) {
  if (!key || typeof key !== "string") return null;
  const f = await readStoredFile(key);
  if (!READABLE.includes(f.type)) throw new AiError(`The AI can't read ${f.type} files. Check this one by eye.`);
  return f;
}

export type DiscountCheck = {
  document_type: string; name_on_document: string | null; name_matches: "yes" | "no" | "unclear";
  expiry_date: string | null; expired: "yes" | "no" | "unclear"; supports_discount: "yes" | "no" | "unclear";
  concerns: string[]; summary: string;
};
const DISCOUNT_SCHEMA: Schema = {
  type: "OBJECT",
  properties: {
    document_type: { type: "STRING", description: "What the document is, e.g. 'University student ID card', 'DD-214', 'AARP card'" },
    name_on_document: { type: "STRING", nullable: true },
    name_matches: yes3, expiry_date: { type: "STRING", nullable: true, description: "YYYY-MM-DD if shown" }, expired: yes3,
    supports_discount: { ...yes3, description: "Is this the kind of document that shows the person belongs to the discount category?" },
    concerns: { type: "ARRAY", items: { type: "STRING" }, description: "Anything staff should look at, e.g. blurry, cropped, name differs, looks edited. Empty if none." },
    summary: { type: "STRING", description: "One sentence for staff" },
  },
  required: ["document_type", "name_on_document", "name_matches", "expiry_date", "expired", "supports_discount", "concerns", "summary"],
};

export async function checkDiscountProof(signup: Row): Promise<Saved<DiscountCheck> | null> {
  const key = signup.discount_proof_path;
  if (!key || !signup.discount_type) return null;
  const input = { key, name: `${signup.first_name} ${signup.last_name}`, category: signup.discount_type, today: today() };
  return remembered("discount_proof", String(signup.id), input, async () => {
    const f = (await fileFor(key))!;
    return generate<DiscountCheck>({
      task: `A person applied for NextFab's discounted membership in the category "${signup.discount_type}" and uploaded this document as proof.
Check it for a staff member. Compare the name with the applicant's name "${input.name}" (nicknames and middle names are fine; say "unclear" if you can't read it).
Today is ${input.today}. Judge only whether this is the right kind of document for the category; don't apply age or date rules you weren't given.
Put it in concerns if the document says it is a sample, specimen or not a real ID.`,
      schema: DISCOUNT_SCHEMA,
      parts: [{ text: "Proof document:" }, filePart(f.bytes, f.type)],
    });
  });
}

export type InsuranceCheck = {
  insured_name: string | null; name_matches: "yes" | "no" | "unclear"; insurer: string | null;
  start_date: string | null; end_date: string | null; general_liability: string | null;
  nextfab_listed: "yes" | "no" | "unclear"; concerns: string[]; summary: string;
};
const INSURANCE_SCHEMA: Schema = {
  type: "OBJECT",
  properties: {
    insured_name: { type: "STRING", nullable: true }, name_matches: yes3, insurer: { type: "STRING", nullable: true },
    start_date: { type: "STRING", nullable: true, description: "Policy effective date, YYYY-MM-DD" },
    end_date: { type: "STRING", nullable: true, description: "Policy expiration date, YYYY-MM-DD. If several policies, the general liability one." },
    general_liability: { type: "STRING", nullable: true, description: "General liability limit as printed, e.g. '$1,000,000 each occurrence'" },
    nextfab_listed: { ...yes3, description: "Is NextFab named as certificate holder or additional insured?" },
    concerns: { type: "ARRAY", items: { type: "STRING" }, description: "Expired or expiring within 30 days, name differs, no general liability, unreadable, etc. Empty if none." },
    summary: { type: "STRING", description: "One sentence for staff" },
  },
  required: ["insured_name", "name_matches", "insurer", "start_date", "end_date", "general_liability", "nextfab_listed", "concerns", "summary"],
};

export async function checkInsurance(req: Row, member: Row | null): Promise<Saved<InsuranceCheck> | null> {
  const key = req.coi_path;
  if (!key) return null;
  const name = member ? `${member.first_name} ${member.last_name ?? ""}`.trim() : "unknown";
  const input = { key, name, business: member?.business_name ?? null, today: today() };
  return remembered("insurance", String(req.id), input, async () => {
    const f = (await fileFor(key))!;
    return generate<InsuranceCheck>({
      task: `A NextFab member applying for 24-hour access uploaded this Certificate of Insurance. Read it for a staff member.
The member is "${name}"${input.business ? `, business "${input.business}"` : ""}; the insured can be the person or their business. Today is ${input.today}.
You don't know NextFab's minimum coverage, so report what the certificate says and never say it "meets requirements". Put it in concerns if the document says it is a sample or specimen.`,
      schema: INSURANCE_SCHEMA,
      parts: [{ text: "Certificate of Insurance:" }, filePart(f.bytes, f.type)],
    });
  });
}

export type PhotoCheck = { people_count: number; face_visible: boolean; usable_for_badge: "yes" | "no" | "unclear"; problems: string[] };
const PHOTO_SCHEMA: Schema = {
  type: "OBJECT",
  properties: {
    people_count: { type: "INTEGER" }, face_visible: { type: "BOOLEAN" },
    usable_for_badge: { ...yes3, description: "Good enough for a door badge photo: one person, face clearly visible, not a photo of an ID card or a screenshot" },
    problems: { type: "ARRAY", items: { type: "STRING" }, description: "e.g. too dark, face covered, sunglasses, several people, it's an ID card. Empty if none." },
  },
  required: ["people_count", "face_visible", "usable_for_badge", "problems"],
};

export async function checkPhoto(kind: "signup" | "member", id: string, key: unknown): Promise<Saved<PhotoCheck> | null> {
  if (!key || typeof key !== "string") return null;
  return remembered("photo", `${kind}:${id}`, { key }, async () => {
    const f = (await fileFor(key))!;
    return generate<PhotoCheck>({
      task: "Check whether this member photo can be used on a door badge. Don't describe or identify the person; only judge the photo.",
      schema: PHOTO_SCHEMA,
      parts: [{ text: "Member photo:" }, filePart(f.bytes, f.type)],
    });
  });
}

// ---------------------------------------------------------------------------------
// 3. Requests: draft notes to the member, and an offer that might keep them.
// ---------------------------------------------------------------------------------
export type RequestDraft = { approve_note: string; ask_note: string; reject_note: string; offer: { plan: string; pitch: string } };

const PLAN_PRICES: Record<string, string> = Object.fromEntries([
  ...Object.entries(PLANS).filter(([k]) => k !== "discounted").map(([k, p]) => [`plan_${k}`, `${p.label}: $${p.price} per ${p.per}${p.note ? ` (${p.note})` : ""}`]),
  ...Object.entries(DISCOUNT_PLANS).map(([k, p]) => [`discounted_${k}`, `${p.label}: $${p.price} per month (needs proof of eligibility: artisan, student, recent graduate, educator, military, veteran, senior or first responder)`]),
]);

export async function draftRequestReply(req: Row, member: Row, fresh = false): Promise<Saved<RequestDraft>> {
  const preview = await previewRequest(req, member).catch(() => null);
  const details = req.details as { plan?: string; addons?: AddonId[] } | null;
  const facts = {
    request: {
      type: REQUEST_LABEL[req.type as RequestType], reason: req.reason ?? null, member_wrote: req.note ?? null, status: req.status,
      wants_plan: details?.plan ? PLAN_PRICES[details.plan] ?? details.plan : null,
      wants_addons: details?.addons?.map((a) => ADDONS[a]?.label ?? a) ?? null,
      earlier_staff_note: req.decision_note ?? null,
    },
    if_approved: preview ? { can_approve: preview.ok, problems: preview.problems, what_happens: preview.lines, effective: preview.effective, charged_today: preview.amountToday ?? null } : null,
    member: { first_name: member.first_name, membership: member.membership_type, member_since: d(member.membership_start_date), hold_tags_out: Number(member.hold_tags_out ?? 0) },
    plans_nextfab_offers: PLAN_PRICES,
  };
  const offerKeys = ["none", ...PLAN_CHOICES.map((p) => p.key)];
  return remembered("request_reply", String(req.id), facts, () =>
    generate<RequestDraft>({
      task: `A member made a request. Draft three short notes staff could send them (2-4 sentences each, greet by first name, sign "NextFab Member Services"):
- approve_note: confirms what will happen, using only "what_happens" and "effective" from the facts.
- ask_note: asks the one question staff most need answered before deciding (e.g. returning storage hold tags, a reason, which date).
- reject_note: politely explains why it can't go ahead as asked, based on the problems in the facts; if there are no problems, say staff will follow up.
offer: only for cancellations. If one of NextFab's plans could fit the member's reason better (e.g. cost -> a cheaper or discounted plan; not using it enough -> a cheaper plan), set plan to its key and pitch to one sentence staff could say. Otherwise plan = "none" and pitch = "". Never invent prices or plans.`,
      schema: {
        type: "OBJECT",
        properties: {
          approve_note: { type: "STRING" }, ask_note: { type: "STRING" }, reject_note: { type: "STRING" },
          offer: { type: "OBJECT", properties: { plan: { type: "STRING", enum: offerKeys }, pitch: { type: "STRING" } }, required: ["plan", "pitch"] },
        },
        required: ["approve_note", "ask_note", "reject_note", "offer"],
      },
      parts: [{ text: `Facts (JSON):\n${JSON.stringify(facts)}` }],
    }), { fresh });
}

// ---------------------------------------------------------------------------------
// 5. Weekly summary: the code counts, the AI only writes it up.
// ---------------------------------------------------------------------------------
export type WeeklySummary = { headline: string; highlights: string[]; watch: string[]; actions: string[] };

export async function weeklySummary(facts: Record<string, unknown>, week: string, fresh = false): Promise<Saved<WeeklySummary>> {
  return remembered("weekly", week, facts, () =>
    generate<WeeklySummary>({
      task: `Write NextFab's weekly operations summary for the COO from these numbers. The numbers were counted by the system; use them exactly and don't add totals or percentages that aren't given (comparisons to last week are given as this_week / last_week).
- headline: one sentence stating the most important change this week (not "Here is the summary"). Write money as $1,234.56.
- highlights: 2-4 bullets on what changed.
- watch: 0-3 bullets on things that need attention (failed payments, unpaid sign-ups, open requests, expiring insurance).
- actions: 0-3 concrete suggestions for the team.`,
      schema: {
        type: "OBJECT",
        properties: {
          headline: { type: "STRING" },
          highlights: { type: "ARRAY", items: { type: "STRING" } },
          watch: { type: "ARRAY", items: { type: "STRING" } },
          actions: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["headline", "highlights", "watch", "actions"],
      },
      parts: [{ text: `Numbers (JSON):\n${JSON.stringify(facts)}` }],
    }), { fresh });
}

// ---------------------------------------------------------------------------------
// 6. Daily brief on the dashboard: the few decisions that matter today, each citing
//    the Needs-attention items behind it (idea borrowed from Tyron's Tetra Ops brief).
// ---------------------------------------------------------------------------------
export type BriefSource = { key: string; label: string; href: string; kind: string };
export type DailyBrief = { headline: string; decisions: { title: string; why: string; urgency: "now" | "today"; sources: string[] }[] };

export async function dailyBrief(sources: (BriefSource & { facts: Record<string, unknown> })[]): Promise<Saved<DailyBrief>> {
  const facts = { today: today(), items: sources.map((s) => ({ key: s.key, ...s.facts })) };
  return remembered("daily", today(), facts, () =>
    generate<DailyBrief>({
      task: `These are the items waiting on NextFab staff right now. Pick the decisions that matter most today (at most 5) for the person running the front desk and member services.
- Items of the same type share a "group" with its exact_count (only the oldest few items of each group are listed). Make one decision per group, and use exact_count as given; never count items yourself.
- Put money first: failed payments and refunds waiting, then members who can't get in or are blocked, then everything else. Older items matter more.
- title: what needs deciding or doing, in under 15 words. why: one sentence with the specific facts (who, how much, how long).
- urgency: "now" for money failing or someone blocked; otherwise "today".
- sources: the keys of the items behind it, most important first, at most 4. Use only keys from the list.
- headline: one short sentence, e.g. "3 things need you today, starting with 2 failed payments."`,
      schema: {
        type: "OBJECT",
        properties: {
          headline: { type: "STRING" },
          decisions: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                title: { type: "STRING" }, why: { type: "STRING" }, urgency: { type: "STRING", enum: ["now", "today"] },
                sources: { type: "ARRAY", items: { type: "STRING", enum: sources.map((s) => s.key) } },
              },
              required: ["title", "why", "urgency", "sources"],
            },
          },
        },
        required: ["headline", "decisions"],
      },
      parts: [{ text: `Items (JSON):\n${JSON.stringify(facts)}` }],
    }));
}
