// Gift cards (Dec 2026). The giver pays once on a Stripe payment page; the amount then sits as
// a credit on the recipient's Stripe customer ("invoice balance"). Stripe takes that credit off
// the recipient's next membership invoices, including the first one on the sign-up payment page
// ("Applied balance"), until it runs out. Checked in test mode: it does NOT apply to one-time
// payments (Maker Series courses), so gift cards are for memberships and add-ons.
//
// A recipient who isn't a member yet becomes a Lead. When they sign up with that email, the
// sign-up finds the same Stripe customer by email (integration.ts) and converts the Lead, so the
// credit is waiting on the payment page. With another email they type the gift code on the form
// and the credit moves to the account they sign up with (applyGiftCode).
//
// Fulfilment runs from the thank-you page (after Stripe confirms the payment) and from the
// webhook as a backstop. Both may run at once, so every Stripe write carries an idempotency key
// tied to the gift: the credit is applied once however often fulfilGift runs.
import "server-only";
import crypto from "node:crypto";
import { db, normEmail, DuplicateError, type Row } from "./store";
import { stripe, UserFacingError } from "./integration";
import { sessionSecret } from "./auth";
import { bundleAmount, bundleLabel, parseBundle, type GiftBundle } from "./gift-bundles";

export const GIFT_MIN = 25;
export const GIFT_MAX = 2500;
const MESSAGE_MAX = 300;

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const giftAmount = (g: Row) => usd(Number(g.amount_cents));
const fullName = (first: unknown, last: unknown) => [first, last].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
export const giverName = (g: Row) => fullName(g.giver_first_name, g.giver_last_name);
export const recipientName = (g: Row) => fullName(g.recipient_first_name, g.recipient_last_name);

// ---------- codes and links ----------
// 32 symbols (no 0/O, 1/I) so a code read off a printed card is typed right; 32 divides 256, so no bias.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode() {
  const s = [...crypto.randomBytes(8)].map((b) => ALPHABET[b % 32]).join("");
  return `NF-${s.slice(0, 4)}-${s.slice(4)}`;
}
/** "nf-abcd-efgh", "ABCDEFGH", "NF ABCD EFGH" → "NF-ABCD-EFGH"; null if it can't be a gift code. */
export function normGiftCode(input: unknown): string | null {
  let raw = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.length === 10 && raw.startsWith("NF")) raw = raw.slice(2);
  if (raw.length !== 8 || [...raw].some((c) => !ALPHABET.includes(c))) return null;
  return `NF-${raw.slice(0, 4)}-${raw.slice(4)}`;
}

// The thank-you page shows the code, so its link carries an HMAC of the gift ID (as agreement links do).
const mac = (id: string) => crypto.createHmac("sha256", sessionSecret()).update(`gift:${id}`).digest("base64url");
export const giftKey = (id: string) => mac(id);
export function giftKeyOk(id: string, key: string | undefined) {
  if (!key) return false;
  const a = Buffer.from(mac(id)), b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * The recipient's "claim" link: the sign-up form with the gift code, and (from signup-page.ts)
 * their name, email and the membership and add-ons the giver picked. Only the code is in the URL.
 */
export function claimUrl(gift: Row, signupUrl: (p?: Record<string, string | undefined>) => string): string {
  return signupUrl({ gift: String(gift.code) });
}

// ---------- the giver's form ----------
export type GiftInput = {
  amount: number; giver_first_name: string; giver_last_name: string; giver_email: string;
  recipient_first_name: string; recipient_last_name: string; recipient_email: string; message: string;
  /** Email the gift card to the recipient once paid (otherwise only the giver gets it, to pass on). */
  email_recipient: boolean;
  /** What a bundle gift was chosen to cover ("3 months of Month-to-Month membership + …"); null for a dollar amount. */
  covers: string | null;
  bundle: GiftBundle | null;
};
const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254;

export function validateGift(f: Record<string, string>): { errors: Record<string, string>; input: GiftInput } {
  const t = (k: string, max = 80) => String(f[k] ?? "").trim().slice(0, max);
  const input: GiftInput = {
    amount: Number(String(f.amount ?? "").replace(/[$,\s]/g, "")),
    giver_first_name: t("giver_first_name"), giver_last_name: t("giver_last_name"), giver_email: normEmail(f.giver_email),
    recipient_first_name: t("recipient_first_name"), recipient_last_name: t("recipient_last_name"), recipient_email: normEmail(f.recipient_email),
    message: String(f.message ?? "").trim(),
    email_recipient: f.email_recipient === "on" || f.email_recipient === "1" || f.email_recipient === "true",
    covers: null,
    bundle: null,
  };
  const errors: Record<string, string> = {};
  // A bundle: the amount comes from the prices here, never from the form.
  if (f.kind === "bundle") {
    const b = parseBundle({ plan: f.plan, months: f.months, credits: f.credits });
    if (!b) errors.amount = "Choose a membership for the gift";
    else { input.amount = bundleAmount(b); input.covers = bundleLabel(b); input.bundle = b; }
  }
  if (!errors.amount && (!Number.isInteger(input.amount) || input.amount < GIFT_MIN || input.amount > GIFT_MAX)) errors.amount = `Choose a whole-dollar amount from $${GIFT_MIN} to $${GIFT_MAX.toLocaleString("en-US")}`;
  if (!input.giver_first_name) errors.giver_first_name = "Your first name is required";
  if (!isEmail(input.giver_email)) errors.giver_email = "Enter a valid email";
  if (!input.recipient_first_name) errors.recipient_first_name = "Their first name is required";
  if (!isEmail(input.recipient_email)) errors.recipient_email = "Enter a valid email";
  if (input.message.length > MESSAGE_MAX) errors.message = `Keep the message under ${MESSAGE_MAX} characters`;
  return { errors, input };
}

// One Stripe customer per email: the sign-up takes the newest customer with the member's email,
// so a second customer for the same person would hide the credit from it.
async function existingCustomer(email: string): Promise<string | null> {
  const member = await db.findOne("members", { email });
  const fromMember = member?.stripe_customer_id ? String(member.stripe_customer_id) : "";
  if (fromMember && !fromMember.startsWith("mock_")) return fromMember;
  const found = await stripe!.customers.list({ email, limit: 1 });
  return found.data[0]?.id ?? null;
}

/** Saves the gift (pending) and returns the Stripe payment page for the giver. */
/**
 * `embedPage`: the NextFab WordPress page the form is embedded on (already checked against the
 * allowed origins). Stripe returns there both ways; after payment with #nf_gift=<id>.<key>, which
 * embed.js turns into the gift card. The fragment never reaches WordPress's server or logs.
 */
export async function startGiftCheckout(input: GiftInput, origin: string, embedPage?: string | null): Promise<string> {
  if (!stripe) throw new UserFacingError("Gift cards aren't available right now. Please contact Member Services.");
  const giverCustomer = (await existingCustomer(input.giver_email)) ?? (await stripe.customers.create({
    email: input.giver_email, name: fullName(input.giver_first_name, input.giver_last_name), metadata: { nf_gift_giver: "1" },
  })).id;

  let gift: Row | null = null;
  for (let i = 0; !gift && i < 5; i++) {
    try {
      gift = await db.insert("gift_cards", {
        code: newCode(), amount_cents: input.amount * 100, status: "pending",
        giver_first_name: input.giver_first_name, giver_last_name: input.giver_last_name || null, giver_email: input.giver_email,
        recipient_first_name: input.recipient_first_name, recipient_last_name: input.recipient_last_name || null, recipient_email: input.recipient_email,
        message: input.message || null, giver_customer_id: giverCustomer,
        ...(input.bundle ? { covers: input.covers, bundle: input.bundle } : {}),
      });
    } catch (e) {
      if (!(e instanceof DuplicateError)) throw e; // a code clash: draw another
    }
  }
  if (!gift) throw new Error("Couldn't create a unique gift code");

  const meta = { gift_id: gift.id, nf_kind: "gift_card" };
  const forWhom = `Gift card for ${fullName(input.recipient_first_name, input.recipient_last_name)}${input.covers ? `: ${input.covers}` : ""}`;
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer: giverCustomer,
    client_reference_id: gift.id,
    metadata: meta,
    // The credit only applies to invoices in the same currency; never let Stripe convert.
    adaptive_pricing: { enabled: false },
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: input.amount * 100, product_data: { name: "NextFab gift card", description: forWhom } } }],
    payment_intent_data: { description: forWhom, metadata: meta },
    invoice_creation: { enabled: true, invoice_data: { description: forWhom, metadata: meta } },
    // Back to the deployment that started it (a preview must not send the giver to the live site).
    success_url: embedPage
      ? `${embedPage.split("#")[0]}#nf_gift=${gift.id}.${giftKey(gift.id)}`
      : `${origin}/gift/thank-you?g=${gift.id}&k=${giftKey(gift.id)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: embedPage || `${origin}/gift?cancelled=1`,
  });
  await db.update("gift_cards", gift.id, { stripe_session_id: session.id });
  await setEmailState(gift.id, { recipient: input.email_recipient });
  return session.url!;
}

// ---------- after payment ----------
const running = new Map<string, Promise<Row | null>>();

/** Puts a paid gift's credit on the recipient's account (once) and records the Lead. Safe to repeat. */
export function fulfilGift(sessionId: string): Promise<Row | null> {
  const now = running.get(sessionId);
  if (now) return now;
  const p = fulfilNow(sessionId).finally(() => running.delete(sessionId));
  running.set(sessionId, p);
  return p;
}

async function fulfilNow(sessionId: string): Promise<Row | null> {
  if (!stripe) return null;
  const gift = await db.findOne("gift_cards", { stripe_session_id: sessionId });
  if (!gift || gift.status !== "pending") return gift;
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  // Bank debits complete later (checkout.session.async_payment_succeeded): credit only real money.
  if (session.status !== "complete" || session.payment_status !== "paid" || session.metadata?.gift_id !== gift.id) return gift;
  const cents = Number(gift.amount_cents);
  if (session.amount_total !== cents) {
    console.error("[gift] paid amount doesn't match the gift; not credited", gift.id, session.amount_total, cents);
    return gift;
  }

  const email = String(gift.recipient_email);
  const member = await db.findOne("members", { email });
  const customerId = (await existingCustomer(email)) ?? (await stripe.customers.create(
    { email, name: recipientName(gift), metadata: { nf_gift_recipient: gift.id } },
    { idempotencyKey: `gift-recipient:${gift.id}` },
  )).id;
  const txn = await stripe.customers.createBalanceTransaction(customerId, {
    amount: -cents, currency: "usd",
    description: `Gift card ${gift.code} from ${giverName(gift)}`,
    metadata: { gift_id: gift.id, gift_code: String(gift.code) },
  }, { idempotencyKey: `gift-credit:${gift.id}` });

  // Not a member yet: a Lead, so staff can follow up and the sign-up converts it.
  let leadId: string | null = null;
  if (!member) leadId = await recordLead(gift);

  const now = new Date().toISOString();
  const done = await db.update("gift_cards", gift.id, {
    // An existing member already has the credit on their account: nothing left to redeem, and the
    // code can't move it to someone else.
    status: member ? "redeemed" : "active",
    paid_at: now, recipient_customer_id: customerId, credit_txn_id: txn.id,
    member_id: member?.id ?? null, lead_id: leadId,
    ...(member ? { redeemed_at: now, redeemed_customer_id: customerId } : {}),
  });
  zohoAfterPayment(done, member, leadId);
  return done;
}

async function recordLead(gift: Row): Promise<string | null> {
  const email = String(gift.recipient_email);
  const line = `Gift card ${gift.code} (${giftAmount(gift)}${gift.covers ? `, covers ${gift.covers}` : ""}) from ${giverName(gift)} <${gift.giver_email}>.`;
  for (let i = 0; i < 2; i++) {
    const existing = await db.findOne("leads", { email });
    if (existing) {
      if (!String(existing.notes ?? "").includes(String(gift.code))) {
        await db.update("leads", existing.id, { notes: [existing.notes, line].filter(Boolean).join("\n---\n") });
      }
      return existing.id;
    }
    try {
      const lead = await db.insert("leads", {
        first_name: gift.recipient_first_name, last_name: gift.recipient_last_name || null, email,
        lead_source: "Gift Card", lead_status: "New", lead_owner: "Member Services",
        lead_date: new Date().toISOString().slice(0, 10), notes: line,
      });
      return lead.id;
    } catch (e) {
      if (!(e instanceof DuplicateError)) throw e; // made at the same moment by the other run: use it
    }
  }
  return null;
}

/**
 * After the response: on the Zoho Lead (or the member's Contact) a Note with the gift and the Stripe
 * customer, the Stripe customer in the Lead's Stripe ID field, and the gift card emails (sent by Zoho,
 * so they're filed on the record). Each email is sent once (zoho_state).
 */
function zohoAfterPayment(gift: Row, member: Row | null, leadId: string | null) {
  if (process.env.ZOHO_SYNC !== "1") return;
  const run = async () => {
    const sync = await import("./zoho-sync");
    const zoho = await import("./zoho");
    let mod = "Contacts", zohoId: string | null = null;
    if (member) zohoId = await sync.zohoIdFor("members", member.id);
    else if (leadId) {
      mod = "Leads";
      zohoId = (await sync.zohoIdFor("leads", leadId)) ?? (await sync.pushRow("leads", leadId)).zohoId ?? null;
    }
    if (!zohoId) { console.warn("[gift] no Zoho record for the note", gift.id); return; }
    const lines = [
      `${giftAmount(gift)} gift card from ${giverName(gift)} (${gift.giver_email}), code ${gift.code}.`,
      gift.covers ? `Chosen to cover ${gift.covers}.` : "",
      `The credit is on Stripe customer ${gift.recipient_customer_id}${member ? ", their member account" : ""}. Stripe takes it off membership and add-on invoices until it runs out; it doesn't cover Maker Series courses.`,
      member ? "" : `When ${gift.recipient_first_name} signs up with ${gift.recipient_email}, the sign-up uses this Stripe customer and converts this Lead. With another email, they enter the code on the sign-up form.`,
      gift.message ? `Message: ${gift.message}` : "",
    ].filter(Boolean);
    const r = await zoho.addNote(mod, zohoId, `Gift card ${giftAmount(gift)}`, lines.join("\n"));
    if (!r.ok) console.warn("[gift] Zoho note", gift.id, r.code, r.message);
    // The Lead's Stripe ID (Lead conversion maps it to the Contact's). Only where Zoho has the field.
    if (mod === "Leads" && (await sync.existingFields("Leads", ["Stripe_ID"])).length) {
      const [u] = await zoho.updateRecords("Leads", [{ id: zohoId, Stripe_ID: String(gift.recipient_customer_id) }], { trigger: [] });
      if (!u.ok) console.warn("[gift] Lead Stripe ID", gift.id, u.code, u.message);
    }
    await sendGiftEmails(gift, mod, zohoId, Boolean(member));
  };
  const go = () => run().catch((e) => console.error("[gift] Zoho", gift.id, e));
  import("next/server").then(({ after }) => after(go)).catch(() => void go());
}

// ---------- emails (sent through Zoho CRM) ----------
type EmailState = { recipient: boolean; toRecipient?: string; toGiver?: string; error?: string };
const emailKey = (id: string) => `gift-email:${id}`;
export async function emailState(id: string): Promise<EmailState | null> {
  try {
    const r = await db.findOne("zoho_state", { name: emailKey(id) });
    return r ? (JSON.parse(String(r.value)) as EmailState) : null;
  } catch { return null; }
}
async function setEmailState(id: string, v: EmailState) {
  try {
    const r = await db.findOne("zoho_state", { name: emailKey(id) });
    if (r) await db.rawUpdate("zoho_state", r.id, { value: JSON.stringify(v) });
    else await db.rawInsert("zoho_state", { name: emailKey(id), value: JSON.stringify(v) });
  } catch (e) { console.warn("[gift] email state", id, (e as Error).message); }
}
/** Emails go out when GIFT_EMAIL_FROM is set (an address Zoho lets the app's Zoho user send as). */
export const giftEmailsOn = () => Boolean(process.env.GIFT_EMAIL_FROM) && process.env.ZOHO_SYNC === "1";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function card(gift: Row) {
  return `<div style="border:4px solid #45c0ea;padding:24px;text-align:center;margin:20px 0;font-family:Arial,sans-serif">
<div style="font-size:12px;letter-spacing:4px;color:#1d9bd1;text-transform:uppercase">NextFab gift card</div>
<div style="font-size:40px;margin:12px 0">${esc(giftAmount(gift))}</div>
${gift.covers ? `<div style="font-size:14px;color:#444;margin-bottom:8px">Covers ${esc(gift.covers)}</div>` : ""}
<div style="font-size:16px">For ${esc(recipientName(gift))}</div><div style="color:#666">From ${esc(giverName(gift))}</div>
${gift.message ? `<p style="font-style:italic;color:#444;white-space:pre-line">&ldquo;${esc(gift.message)}&rdquo;</p>` : ""}
<div style="margin-top:16px;font-family:monospace;font-size:22px;letter-spacing:3px">${esc(gift.code)}</div></div>`;
}
const FOOT = `<p style="color:#666;font-size:12px">The credit comes off NextFab membership and add-on payments until it's used up. It doesn't cover Maker Series courses. Questions? Reply to this email.</p>`;

async function sendGiftEmails(gift: Row, mod: string, zohoId: string, isMember: boolean) {
  if (!giftEmailsOn()) return;
  const zoho = await import("./zoho");
  const { signupUrl } = await import("./main-site");
  const from = { name: process.env.GIFT_EMAIL_FROM_NAME || "NextFab Member Services", email: String(process.env.GIFT_EMAIL_FROM) };
  const st: EmailState = (await emailState(gift.id)) ?? { recipient: false };
  const signup = claimUrl(gift, signupUrl);
  const giverFirst = esc(gift.giver_first_name), first = esc(gift.recipient_first_name);

  if (st.recipient && !st.toRecipient) {
    const how = isMember
      ? `<p>The credit is already on your NextFab account and comes off your next payments. Nothing to do.</p>`
      : `<p style="text-align:center;margin:24px 0"><a href="${esc(signup)}" style="background:#1d9bd1;color:#fff;text-decoration:none;padding:14px 28px;font-family:Arial,sans-serif;font-size:16px;display:inline-block">Claim your membership</a></p>
<p>The button opens the NextFab sign-up form with ${gift.covers ? `${esc(gift.covers)} picked and ` : ""}your gift card applied: fill in the rest and the credit comes off your first payment. You can change the plan or add-ons on the form; the credit works toward any membership.</p>`;
    const r = await zoho.sendMail(mod, zohoId, {
      from, to: [{ name: recipientName(gift), email: String(gift.recipient_email) }],
      subject: `${giverName(gift)} sent you a ${giftAmount(gift)} NextFab gift card`,
      html: `<p>Hi ${first},</p><p>${esc(giverName(gift))} sent you a ${esc(giftAmount(gift))} gift card toward a NextFab membership.</p>${card(gift)}${how}${FOOT}`,
    });
    if (r.ok) st.toRecipient = new Date().toISOString(); else st.error = r.message;
  }
  if (!st.toGiver) {
    const pass = st.recipient
      ? `<p>We've emailed it to ${first} at ${esc(gift.recipient_email)}.</p>`
      : `<p>Here it is to print or forward to ${first}. ${isMember ? "They're already a member, so the credit is on their account now." : `They can <a href="${esc(signup)}">sign up</a> with ${esc(gift.recipient_email)}, or enter the code on the sign-up form.`}</p>`;
    const r = await zoho.sendMail(mod, zohoId, {
      from, to: [{ name: giverName(gift), email: String(gift.giver_email) }],
      subject: `Your ${giftAmount(gift)} NextFab gift card for ${recipientName(gift)}`,
      html: `<p>Hi ${giverFirst},</p><p>Thank you! Your gift card is paid and the credit is waiting for ${first}.</p>${pass}${card(gift)}${FOOT}`,
    });
    if (r.ok) st.toGiver = new Date().toISOString(); else st.error = r.message;
  }
  if (st.error) console.warn("[gift] email", gift.id, st.error);
  await setEmailState(gift.id, st);
}

/** Remaining credit on the recipient's Stripe account, in cents (≥ 0). */
export async function remainingCredit(customerId: string): Promise<number | null> {
  if (!stripe || !customerId) return null;
  const c = await stripe.customers.retrieve(customerId);
  if ("deleted" in c && c.deleted) return null;
  return Math.max(0, -Number((c as { balance?: number }).balance ?? 0));
}

// ---------- the code on the sign-up form ----------
export type GiftCheck = { ok: true; gift: Row } | { ok: false; error: string };

/**
 * Can this code be used on this sign-up? Also yes when the same person comes back: the sign-up
 * that used it (re-submitted), or a new sign-up with the email that used it or that it was for.
 */
export async function checkGiftCode(input: unknown, opts: { signupId?: string | null; email?: string | null } = {}): Promise<GiftCheck> {
  const code = normGiftCode(input);
  const gift = code ? await db.findOne("gift_cards", { code }) : null;
  if (!gift) return { ok: false, error: "We don't recognise that gift card code" };
  if (gift.status === "pending") return { ok: false, error: "This gift card isn't paid yet" };
  if (gift.status !== "active" && gift.status !== "redeemed") return { ok: false, error: "This gift card can't be used" };
  const claimed = Boolean(gift.redeemed_signup_id || gift.redeemed_customer_id);
  if (gift.status === "active" && !claimed) return { ok: true, gift };
  if (opts.signupId && gift.redeemed_signup_id === opts.signupId) return { ok: true, gift };
  const email = opts.email ? normEmail(opts.email) : "";
  if (email) {
    const by = gift.redeemed_signup_id ? await db.get("signups", String(gift.redeemed_signup_id)).catch(() => null) : null;
    const usedBy = by ? normEmail(by.email) : gift.redeemed_customer_id === gift.recipient_customer_id ? String(gift.recipient_email) : "";
    if (usedBy === email) return { ok: true, gift };
  }
  return { ok: false, error: "This gift card has already been used" };
}

/**
 * The member typed a gift code: make sure the credit is on the Stripe customer this sign-up pays
 * with, before the payment page opens (Stripe then shows it as "Applied balance"). When they sign
 * up with the gift's email it's there already; otherwise what's left of it moves across.
 * The move is claimed on the gift first (customer + amount), so a retry repeats the same two
 * Stripe writes under the same idempotency keys instead of moving the credit twice.
 */
export async function applyGiftCode(input: unknown, customerId: string, signupId: string): Promise<void> {
  if (!stripe) return;
  const signup = await db.get("signups", signupId);
  const check = await checkGiftCode(input, { signupId, email: signup ? String(signup.email) : null });
  if (!check.ok) throw new UserFacingError(`${check.error}. Clear the gift card field to continue, or contact Member Services.`);
  let gift = check.gift;
  if (gift.status === "redeemed") return; // used by this person already: the credit is on their account
  const from = String(gift.recipient_customer_id ?? "");
  if (!from) throw new UserFacingError("This gift card isn't ready yet. Please contact Member Services.");

  if (from !== customerId) {
    if (gift.redeemed_customer_id && gift.redeemed_customer_id !== customerId) throw new UserFacingError("This gift card has already been used. Contact Member Services.");
    if (gift.moved_cents === null || gift.moved_cents === undefined) {
      const left = (await remainingCredit(from)) ?? 0;
      gift = await db.update("gift_cards", gift.id, { redeemed_customer_id: customerId, redeemed_signup_id: signupId, moved_cents: Math.min(left, Number(gift.amount_cents)) });
    }
    const cents = Number(gift.moved_cents);
    if (cents > 0) {
      const meta = { gift_id: gift.id, gift_code: String(gift.code) };
      await stripe.customers.createBalanceTransaction(from, {
        amount: cents, currency: "usd", description: `Gift card ${gift.code} moved to the account it was used on (${customerId})`, metadata: meta,
      }, { idempotencyKey: `gift-move-out:${gift.id}` });
      await stripe.customers.createBalanceTransaction(customerId, {
        amount: -cents, currency: "usd", description: `Gift card ${gift.code} from ${giverName(gift)}`, metadata: meta,
      }, { idempotencyKey: `gift-move-in:${gift.id}` });
    }
  }
  await db.update("gift_cards", gift.id, {
    status: "redeemed", redeemed_at: new Date().toISOString(), redeemed_signup_id: signupId, redeemed_customer_id: customerId,
  });
}
