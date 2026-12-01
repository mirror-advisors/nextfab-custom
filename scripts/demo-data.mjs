// Demo data for showcases: realistic sample members, requests and leads so every screen
// in the staff console has something to show. Every person here is made up and every
// email is @example.com. Safe to run more than once (it skips what's already there).
//
//   node --env-file=.env.local scripts/demo-data.mjs
//
// Members can't be deleted (the audit log keeps their history), so old test sign-ups are
// renamed to sample people by hand rather than removed.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (use --env-file=.env.local).");
const sb = createClient(url, key, { auth: { persistSession: false } });

const day = (d) => new Date(`${d}T15:00:00Z`).toISOString();
const daysAgo = (n, h = 15) => { const t = new Date(); t.setUTCDate(t.getUTCDate() - n); t.setUTCHours(h, 0, 0, 0); return t.toISOString(); };
const dateAgo = (n) => daysAgo(n).slice(0, 10);
const must = (res, what) => { if (res.error) throw new Error(`${what}: ${res.error.message}`); return res.data; };

// ---------- 1. Sample members ----------
const groups = Object.fromEntries(must(await sb.from("groups").select("id,group_code"), "groups").map((g) => [g.group_code, g.id]));
const M = (first, last, type, start, more = {}) => ({
  first_name: first, last_name: last, email: `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, "") + "@example.com",
  membership_type: type, membership_start_date: start, membership_status: "Active", member_owner: "Member Services",
  created_at: day(start), ...more,
});
const MEMBERS = [
  M("Ava", "Thompson", "Month-to-Month", "2025-03-04", { orientation_date: "2025-03-08", mmid: "NF-15520", badge_number: "35520", last_visit: dateAgo(1), phone: "(215) 555-0101", business_name: "Thompson Metalworks" }),
  M("Malik", "Johnson", "Annual Contract", "2025-06-12", { orientation_date: "2025-06-14", mmid: "NF-16631", badge_number: "36631", last_visit: dateAgo(0), phone: "(215) 555-0102", access24_status: "Approved", access24_response_date: "2025-09-02", coi_end_date: "2027-03-31", eoc_rating: "Green" }),
  M("Emma", "Rossi", "Month-to-Month", "2025-10-01", { orientation_date: "2025-10-04", mmid: "NF-17702", badge_number: "37702", last_visit: dateAgo(3), phone: "(267) 555-0103" }),
  M("James", "Carter", "Annual Contract", "2026-01-15", { orientation_date: "2026-01-17", mmid: "NF-18044", badge_number: "38044", last_visit: dateAgo(2), phone: "(215) 555-0104", business_name: "Carter Custom Cabinets" }),
  M("Mia", "Nguyen", "Month-to-Month", "2026-02-20", { orientation_date: "2026-02-22", mmid: "NF-18210", badge_number: "38210", last_visit: dateAgo(6), phone: "(215) 555-0105" }),
  M("Lucas", "Fischer", "Six-Month Bundle", "2026-04-03", { orientation_date: "2026-04-05", mmid: "NF-18577", badge_number: "38577", last_visit: dateAgo(1), phone: "(484) 555-0106" }),
  M("Chloe", "Adams", "Month-to-Month", "2026-05-18", { orientation_date: "2026-05-21", mmid: "NF-18890", badge_number: "38890", last_visit: dateAgo(12), phone: "(215) 555-0107" }),
  M("Benjamin", "Lee", "Month-to-Month", "2026-07-09", { orientation_date: "2026-07-11", mmid: "NF-19205", badge_number: "39205", last_visit: dateAgo(4), phone: "(215) 555-0108" }),
  M("Isabella", "Garcia", "Annual Contract", "2026-08-21", { orientation_date: "2026-08-23", mmid: "NF-19511", badge_number: "39511", last_visit: dateAgo(0), phone: "(267) 555-0109", business_name: "Garcia Ceramics" }),
  M("Henry", "Walsh", "Month-to-Month", "2026-09-02", { orientation_date: "2026-09-06", mmid: "NF-19733", badge_number: "39733", last_visit: dateAgo(2), phone: "(215) 555-0110" }),
  M("Zoe", "Campbell", "Month-to-Month", dateAgo(9), { phone: "(215) 555-0111" }),
  M("Aiden", "Murphy", "Group", "2026-09-15", { group_id: groups["DREXEL-2026"], orientation_date: "2026-09-18", mmid: "NF-19810", badge_number: "39810", phone: "(215) 555-0113" }),
  M("Layla", "Hassan", "Group", "2026-10-06", { group_id: groups["DREXEL-2026"], orientation_date: "2026-10-09", mmid: "NF-19902", badge_number: "39902", phone: "(267) 555-0114" }),
  M("Owen", "Price", "Group", dateAgo(2), { group_id: groups["DREXEL-2026"], membership_status: "Pending Approval", phone: "(215) 555-0115" }),
  M("Ruth", "Feldman", "Group", "2026-03-11", { group_id: groups["PWC-01"], orientation_date: "2026-03-14", mmid: "NF-18402", badge_number: "38402", phone: "(215) 555-0116" }),
  M("Victor", "Alvarez", "Month-to-Month", "2025-11-03", { orientation_date: "2025-11-05", membership_status: "Cancelled", cancel_reason: "Moving away", cancel_effective_date: "2026-10-31", phone: "(215) 555-0117" }),
];
for (const m of MEMBERS) {
  const has = must(await sb.from("members").select("id").eq("email", m.email).maybeSingle(), `check ${m.email}`);
  if (has) continue;
  must(await sb.from("members").insert(m), `add ${m.email}`);
  console.log(`added ${m.first_name} ${m.last_name}`);
}
const id = async (email) => must(await sb.from("members").select("id").eq("email", email).single(), `id of ${email}`).id;

// A junior member (ages 14-17) under James.
const james = await id("james.carter@example.com");
if (!must(await sb.from("junior_members").select("id").eq("parent_member_id", james), "juniors").length)
  must(await sb.from("junior_members").insert({ parent_member_id: james, first_name: "Ella", last_name: "Carter", dob: "2010-05-02", ec_phone: "(215) 555-0104", status: "Pending Review", created_at: daysAgo(3) }), "add junior");

// ---------- 2. Things that need staff attention ----------
const openReq = async (memberId, type) => must(await sb.from("member_requests").select("id").eq("member_id", memberId).eq("type", type).in("status", ["open", "waiting_member"]), "requests").length > 0;
const chloe = await id("chloe.adams@example.com"), ben = await id("benjamin.lee@example.com"), henry = await id("henry.walsh@example.com");
if (!(await openReq(chloe, "cancel")))
  must(await sb.from("member_requests").insert({ member_id: chloe, type: "cancel", status: "open", source: "portal", reason: "Not using it enough", note: "Busy season at work, I'll come back in the spring.", created_at: daysAgo(1, 14) }), "cancel request");
if (!(await openReq(ben, "plan_change")))
  must(await sb.from("member_requests").insert({ member_id: ben, type: "plan_change", status: "open", source: "staff", created_by_name: "Demo Front Desk", note: "Asked at the front desk to switch to the annual plan to save money.", details: { plan: "plan_annual", addons: [] }, created_at: daysAgo(0, 13) }), "plan request");
if (!must(await sb.from("access24_requests").select("id").eq("member_id", henry), "access24").length)
  must(await sb.from("access24_requests").insert({ member_id: henry, status: "Requested", reason: "Prototyping furniture for a client after work hours", uses_hazmat: false, uses_compressed_gas: true, uses_paint_booth: false, coi_end_date: "2027-09-30", agreed_rules_at: daysAgo(1, 16), rules_version: "2026-01", created_at: daysAgo(1, 16) }), "access24 request");

// A sign-up that never finished paying (payment link expired).
if (!must(await sb.from("signups").select("id").eq("email", "nora.white@example.com"), "unpaid").length)
  must(await sb.from("signups").insert({
    resume_token: crypto.randomUUID().replace(/-/g, ""), type: "membership", plan: "month_to_month", status: "pending_payment",
    first_name: "Nora", last_name: "White", email: "nora.white@example.com", phone: "(215) 555-0120", dob: "1994-08-19",
    quote_lines: [{ label: "Month-to-Month membership", amount: 149 }], subtotal: 149, total: 149, interval: "month",
    terms_version: "v2026-01", signed_at: daysAgo(2, 18), integration_status: "Pending",
    checkout_expires_at: daysAgo(1, 18), created_at: daysAgo(2, 18), updated_at: daysAgo(2, 18),
  }), "unpaid sign-up");

// ---------- 3. Leads (tour bookings and enquiries) ----------
const LEADS = [
  { first_name: "Samuel", last_name: "Reed", email: "samuel.reed@example.com", phone: "(215) 555-0121", lead_status: "Tour Scheduled", lead_source: "Website tour form", tour_date: "2026-12-04", tour_guide: "Demo Front Desk", lead_date: dateAgo(3), notes: "Interested in the wood shop and CNC router." },
  { first_name: "Amara", last_name: "Diallo", email: "amara.diallo@example.com", phone: "(267) 555-0122", lead_status: "Tour Completed", lead_source: "Instagram", tour_date: dateAgo(5), tour_guide: "Demo Member Services", lead_date: dateAgo(10), notes: "Jewelry maker, asked about the student discount." },
  { first_name: "Peter", last_name: "Novak", email: "peter.novak@example.com", phone: "(215) 555-0123", lead_status: "Contact Us Form", lead_source: "Contact Us Form", lead_date: dateAgo(1), notes: "Small business owner, wants to know about workshop space." },
];
for (const l of LEADS) {
  if (must(await sb.from("leads").select("id").eq("email", l.email), "lead").length) continue;
  must(await sb.from("leads").insert({ ...l, lead_owner: "Member Services", created_at: day(l.lead_date) }), `add lead ${l.email}`);
}

console.log("Demo data ready.");
