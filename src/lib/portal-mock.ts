// Member portal DEMO data (PORTAL_DEMO=1). Nothing here talks to Zoho or Stripe.
// Real members come from src/lib/portal-member.ts in the same shape.
// Each persona shows a different branch of the flows in the plan doc:
//   maria  – individual member, failed payment, holds a storage tag (cancel is blocked)
//   devon  – group contact, billed to the group, sees the group roster
//   sam    – subtenant / leased workshop, no Stripe billing at all
import { cookies } from "next/headers";

export type PersonaId = "maria" | "devon" | "sam";

export type Invoice = { id: string; date: string; amount: number; status: string; description: string; pdf?: string | null; hostedUrl?: string | null };
export type TicketMsg = { from: "member" | "staff"; name: string; at: string; body: string };
export type Ticket = { id: string; subject: string; category: string; status: "Open" | "On hold" | "Closed"; updated: string; thread: TicketMsg[] };

export type Persona = {
  id: PersonaId;
  label: string;
  first: string;
  last: string;
  email: string;
  phone: string;
  address: string;
  emergency: string;
  memberNumber: string;
  status: "Active" | "Pending Payment";
  type: string;
  startDate: string;
  kind: "individual" | "group" | "subtenant";
  groupName?: string;
  isGroupContact?: boolean;
  billing?: Billing;
  storage: { label: string; held: boolean }[];

  access24: { status: "Not eligible yet" | "Eligible" | "Applied" | "Approved"; eligibleFrom: string; note: string };
  tickets: Ticket[];
  roster?: { name: string; status: string; joined: string }[];
  workshop?: { name: string; lease: string; notices: string[] };
  /** Mock persona (PORTAL_DEMO) rather than a signed-in member. */
  demo?: boolean;
};

export type Billing = {
  plan: { label: string; amount: number; per: string };
  addons: { label: string; amount: number; per?: string }[];
  coupon?: { code: string; text: string; ends: string };
  nextCharge: { date: string; amount: number } | null;
  card?: { brand: string; last4: string; exp: string };
  alert?: "failed" | "no-card";
  /** Set when the subscription is due to end (cancellation approved). */
  endsOn?: string | null;
  invoices: Invoice[];
};

export const PERSONAS: Record<PersonaId, Persona> = {
  maria: {
    id: "maria",
    label: "Individual member · failed payment",
    first: "Maria",
    last: "Chen",
    email: "maria.chen@example.com",
    phone: "(215) 555-0142",
    address: "1820 N American St, Philadelphia, PA 19122",
    emergency: "Leo Chen · (215) 555-0199",
    memberNumber: "7412",
    status: "Active",
    type: "Month-to-Month",
    startDate: "2026-09-14",
    kind: "individual",
    billing: {
      plan: { label: "Month-to-Month membership", amount: 149, per: "month" },
      addons: [
        { label: "Credit Bundle", amount: 100 },
        { label: "Adobe Software", amount: 29 },
      ],
      coupon: { code: "WELCOME25", text: "$25 off", ends: "Applied to your first payment only" },
      nextCharge: { date: "2026-12-14", amount: 278 },
      card: { brand: "Visa", last4: "4242", exp: "08/26" },
      alert: "failed",
      invoices: [
        { id: "in_1003", date: "2026-11-14", amount: 278, status: "Failed", description: "Membership + add-ons · Nov 14 – Dec 14" },
        { id: "in_1002", date: "2026-10-14", amount: 278, status: "Paid", description: "Membership + add-ons · Oct 14 – Nov 14" },
        { id: "in_1001", date: "2026-09-14", amount: 253, status: "Paid", description: "Membership + add-ons · Sep 14 – Oct 14 (WELCOME25 applied)" },
      ],
    },
    storage: [{ label: "Hold tag #118 · Bulk storage rack B", held: true }],
    access24: { status: "Eligible", eligibleFrom: "2026-11-14", note: "You've been a member for two months. Apply to start safety onboarding." },
    tickets: [
      {
        id: "T-20431",
        subject: "Laser cutter 2 won't hold focus",
        category: "Equipment",
        status: "Open",
        updated: "2026-11-27",
        thread: [
          { from: "member", name: "Maria Chen", at: "2026-11-26 18:02", body: "The autofocus on Laser 2 drifts after about ten minutes. I had to stop mid-job." },
          { from: "staff", name: "Front Desk", at: "2026-11-27 09:15", body: "Thanks Maria, we've tagged Laser 2 out of service and the shop tech will look at it Monday." },
        ],
      },
      {
        id: "T-20112",
        subject: "Door code didn't work on Saturday",
        category: "Door / access",
        status: "Closed",
        updated: "2026-10-05",
        thread: [
          { from: "member", name: "Maria Chen", at: "2026-10-04 10:40", body: "My fob didn't open the side door this morning." },
          { from: "staff", name: "IT", at: "2026-10-05 08:30", body: "Your access record didn't sync from Zoho to MM3. We re-ran it and the fob works now." },
        ],
      },
    ],
  },
  devon: {
    id: "devon",
    label: "Group contact · billed to group",
    first: "Devon",
    last: "Price",
    email: "devon@kensingtonwoodworks.example",
    phone: "(267) 555-0110",
    address: "3201 Kensington Ave, Philadelphia, PA 19134",
    emergency: "Ana Price · (267) 555-0175",
    memberNumber: "7088",
    status: "Active",
    type: "Group",
    startDate: "2026-06-02",
    kind: "group",
    groupName: "Kensington Woodworks",
    isGroupContact: true,
    storage: [],
    access24: { status: "Approved", eligibleFrom: "2026-08-02", note: "24-hour access is active. Use the safety buddy finder before after-hours work." },
    tickets: [
      {
        id: "T-20388",
        subject: "Add two apprentices to our group",
        category: "Billing",
        status: "On hold",
        updated: "2026-11-20",
        thread: [
          { from: "member", name: "Devon Price", at: "2026-11-19 14:05", body: "We have two new apprentices starting December 1. Can they join under our group?" },
          { from: "staff", name: "Member Services", at: "2026-11-20 10:12", body: "Yes, send them the invite link from your Group page. We'll confirm once they sign." },
        ],
      },
    ],
    roster: [
      { name: "Devon Price", status: "Active", joined: "2026-06-02" },
      { name: "Priya Nair", status: "Active", joined: "2026-06-02" },
      { name: "Marcus Hill", status: "Active", joined: "2026-07-18" },
      { name: "Jo Alvarez", status: "Pending Payment", joined: "2026-11-24" },
    ],
  },
  sam: {
    id: "sam",
    label: "Subtenant · leased workshop",
    first: "Sam",
    last: "Ortiz",
    email: "sam@ortizceramics.example",
    phone: "(215) 555-0163",
    address: "Studio 4B, 2025 Washington Ave, Philadelphia, PA 19146",
    emergency: "Rita Ortiz · (215) 555-0128",
    memberNumber: "7350",
    status: "Active",
    type: "Subtenant",
    startDate: "2026-04-01",
    kind: "subtenant",
    groupName: "Ortiz Ceramics (subtenant)",
    storage: [],
    access24: { status: "Approved", eligibleFrom: "2026-06-01", note: "After-hours access to Studio 4B and the shared kiln room." },
    workshop: {
      name: "Studio 4B",
      lease: "Leased through 31 Mar 2027",
      notices: ["Fire alarm test Tue 8 Dec, 9–10am", "Freight elevator out of service 3–4 Dec"],
    },
    tickets: [
      {
        id: "T-20401",
        subject: "Studio 4B heater not turning on",
        category: "Workshop / lease",
        status: "Open",
        updated: "2026-11-28",
        thread: [{ from: "member", name: "Sam Ortiz", at: "2026-11-28 07:50", body: "The wall heater in 4B won't start. It's 52°F in here." }],
      },
    ],
  },
};

export const TICKET_CATEGORIES = ["Billing", "Door / access", "Equipment", "Storage", "Workshop / lease", "Something else"] as const;

/** Click-through demo with the mock personas. Off unless PORTAL_DEMO=1. */
export const demoEnabled = () => process.env.PORTAL_DEMO === "1";

export async function currentPersona(): Promise<Persona> {
  const id = (await cookies()).get("nf_portal_demo")?.value as PersonaId | undefined;
  return { ...PERSONAS[id && id in PERSONAS ? id : "maria"], demo: true };
}

export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n % 1 ? 2 : 0 });
export const niceDate = (d: string) =>
  !d ? "" :
  new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
