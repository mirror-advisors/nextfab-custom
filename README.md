# NextFab: Zoho replacement prototype

This is a Next.js 15 and Supabase app. It replaces the **Zoho Creator** sign-up form and the **Zoho CRM** Leads, Members and Accounts modules that are described in *NextFab Member Sign-Up & CRM Walkthrough*. The public pages copy the look of nextfab.com.

```bash
npm install
npm run dev -- -p 3005     # http://localhost:3005
```

The app runs with **no setup**. Without Supabase or Stripe keys, it stores data in `.data/db.json` and `.data/uploads/`, and it shows a demo checkout page instead of Stripe. Seed groups, courses, coupons (`WELCOME25`, `MAKER10`) and leads are created on first run.

Staff console: `/admin`. Sign in with a demo staff account (`manager@`, `memberservices@`, `frontdesk@`, `it@` or `readonly@nextfab.test`) and the staff password (`nextfab`, or whatever you set in `ADMIN_PASSWORD`). Supabase: run `supabase/migrations/0003_staff_admin.sql`.

## Staff console (phase 1)

| Page | What staff do there |
|---|---|
| `/admin/inbox` | **Needs attention**: failed renewals, sign-ups that weren't paid after 30 minutes, sign-up errors, 24-hour requests and refund approvals. Staff can take an item, snooze it or close it. Items clear by themselves once the problem is fixed. |
| `/admin/members/[id]` | **Member 360**: CRM record and Stripe billing side by side. Actions: card-update link (Stripe Customer Portal), new payment link, retry a failed invoice, partial or full refund, a manager's approve/reject for refund requests, and a timeline. |
| `/admin/payments` | Failed invoices, recent payments and recent refunds from Stripe |
| `/admin/coupons` | Create Stripe coupons and promotion codes (amount or %, first payment / N months / forever, expiry, use limit, specific products) with a live price preview; pause, resume or end them |
| `/admin/staff` | Staff accounts, roles, refund limits, and the searchable audit log |

- **Roles:** Front desk, Member Services, Manager, IT and Read-only (permissions in `src/lib/auth.ts`). Every page and server action checks the role on the server. The middleware checks the session cookie's signature on every `/admin` request.
- **Refund limits:** a refund above a person's limit becomes a request that a manager approves or rejects.
- **Money safety:** any money action needs a second click that shows the exact amount. Stripe calls carry idempotency keys. A TEST/LIVE badge stays on screen.
- **Audit log:** every write a signed-in staff member makes is logged by the data layer, with before and after values. Stripe actions add their own entries.
### Phase 2

| Page | What staff do there |
|---|---|
| `/admin/requests` | Requests queue: cancellations, plan or add-on changes, leaving a group, and other requests. Each shows what approving would do (Stripe's prorated preview, the end date, and the storage / hold-tag check). Staff approve, reject, or ask the member a question. Approving changes Stripe and the member record. |
| `/admin/members/[id]` | Adds **Log a request** for requests made in person or by phone, the member's request history, and hold tags and cancellation date on the CRM card |
| `/admin/groups/[id]` | Roster with each member's Stripe status, seat count, group contact, invite link, and **Remove from group** (ends their zero-cost group subscription) |
| `/admin/reports` | Members by plan, joins and cancellations, monthly recurring revenue, one-time revenue and refunds, the sign-up funnel, payment health, coupon use, leads by source and why members cancel. Every report exports to CSV. Revenue reports are for managers and read-only users only. |

- **Member portal → requests:** the portal lives in this app, so its server code calls `createRequest()` in `src/lib/requests.ts` directly (source `"portal"`). Take the member from the signed-in session, never from a form field.
- **Approved cancellations** run to the end of the paid period (`cancel_at_period_end`). The webhook sets the member to Cancelled on `customer.subscription.deleted`.
- **Changing between monthly and six-month billing** restarts the billing period, so Stripe charges the new period at once, minus credit for unused time. Other plan changes are prorated onto the next invoice.
- **24-hour access:** approving can add the 24-hour access price to the member's subscription (monthly, or 6-monthly on the bundle).
- **Maker Series:** each course shows who enrolled, what they paid and which coupon they used.
- **Supabase:** run `supabase/migrations/0004_requests_storage.sql`, then seed the new 24-hour prices with `node --env-file=.env.local scripts/stripe-seed.mjs`.

### AI helpers (Gemini)

Turned on with `GEMINI_API_KEY` and `AI_ENABLED=true`; with either missing, no AI panel appears and the console works as before. The AI only drafts, reads and summarises. Staff decide and press every button, and nothing AI writes moves money or changes a record. Results are saved in `ai_notes` (migration `0006_ai_notes.sql`) so the same question about the same data is asked once.

| Where | What it does |
|---|---|
| Dashboard | **Today brief:** the few decisions that matter today, each with the button that fixes it and chips linking to the records behind it. The code groups and counts the Needs-attention items; the AI only ranks and words them. (Idea from Tyron's Tetra Ops morning brief.) |
| Member 360 and Needs attention | **Member brief:** what's going on, up to three next steps using the console's own buttons, and a drafted email to the member (with `[link]` where staff paste a payment link). In the inbox it loads only when staff click **AI brief**. |
| Sign-up page | **Discount proof check:** is it the right kind of document for the category, does the name match, has it expired. Discounted sign-ups now also appear in Needs attention as **Discount proof** until someone closes them. |
| 24-hour access page | **Insurance check:** insured name, insurer, policy dates, general liability limit, whether NextFab is named; flags a policy end date that differs from the form and can fill it in. |
| Member and sign-up photos | **Photo check:** one person, face visible, usable for a door badge. |
| Requests | **Draft a note:** approval, question and rejection notes to pick from, plus a plan to offer when a cancellation is about cost or low use. The audit log records when a note started as an AI draft. |
| Reports | **This week, in plain words:** the code counts the last 7 days against the 7 before; the AI only writes it up. Money figures only for roles that can see revenue. |

**Limits and safety (tested before merge):**
- **Cost:** at most `AI_DAILY_LIMIT` real AI requests per day for everyone (default 300; counted in `ai_calls`), 20 a minute and 200 an hour per staff member. Saved answers are free and still show after the limit. The dashboard brief refreshes at most every 15 minutes, so spam sign-ups can't make every page load call the AI.
- **Input:** free text is clipped before it's sent (member notes 600 characters, staff notes 2,000), PDFs over 20 pages and files over 8 MB are refused before anything is sent, and answers are capped in length. A file that can never be read is remembered, so reloading doesn't retry it.
- **Prompt injection:** member text and documents are treated as data. Instructions hidden in them are ignored and flagged to staff only ("For staff:" warning, or a concern on a document check). Links are stripped from anything written to a member.
- **Bad answers:** every AI answer is checked and repaired into the expected shape before the page uses it.
- **Secrets:** the Gemini key and prompts stay on the server; the browser never sees them.

Code: `src/lib/ai.ts` (Gemini calls, model fallback when one is busy, saved results), `src/lib/ai-features.ts` (the prompts and what each one is allowed to see), `src/lib/weekly.ts`, `src/components/admin/ai/`. Addresses, phone numbers and dates of birth are never sent.

### Before going live (QA hardening)

- **Migration:** run `supabase/migrations/0005_qa_hardening.sql`. It adds per-staff passwords, makes the audit log append-only, and allows only one open cancellation per member.
- **Signing secret:** set `ADMIN_SECRET` to a random string of 32+ characters. In production the app refuses to start staff sessions without it.
- **Staff passwords:** a manager sets each person's password on Staff & audit log. Demo accounts (seeded only by `supabase/seed.sql`) accept the shared `ADMIN_PASSWORD` on a developer's machine only, never in production.
- **Group sign-ups:** these (including subtenants) become **Pending Approval** after paying or saving a card. Staff confirm them from Needs attention → Group approval. Anyone can pick a group on the public form, so this check matters.
- **Existing members:** a sign-up with an existing member's email doesn't change their record until payment goes through. Someone who already has an active membership is sent to Member Services instead of getting a second subscription.
- **Coupons:** only promotion codes are accepted, not raw coupon IDs. The app checks their expiry, use limit and customer restriction itself. A coupon can't make a Maker Series course free online.
- **Rate limits:** coupon checks, sign-ups, tours, the contact form and staff sign-in are rate limited per server instance. Use a shared store when running many instances.
- **Upload size:** uploads are limited to 4 MB per file (Vercel's request limit is 4.5 MB). Phone photos are shrunk in the browser before upload.

- **Prototype sign-in:** staff email plus a shared password. Production replaces that one check with Google sign-in; sessions, roles and audit stay the same.

## Pages

| Path | Replaces |
|---|---|
| `/`, `/join` | nextfab.com home and Join pages (same layout, copy and images) |
| `/join/membership-sign-up?type=membership\|group\|maker-series` | The Creator *New Membership Agreement Form*. The URL is the same as today. |
| `/join/junior` | Junior Membership Form (ages 10–17) |
| `/join/24-hour-access` | **New.** Active members request 24-hour access (no Zoho equivalent) |
| `/tour`, footer contact, newsletter | Zoho Forms. These now create **Leads** directly. |
| `/admin/signups` | Creator records, plus Integration Status/Error with a **Retry** button |
| `/admin/leads` | CRM Leads: create, status history, visit log, **Convert**, with duplicate check and merge |
| `/admin/members` | CRM Members (Contacts), with every section from B.4 |
| `/admin/groups` | CRM Accounts. Feeds the Group ID dropdown and has a Subtenant flag. |
| `/admin/courses` | Maker Series course set-up, date rules, registration link, Close course |
| `/admin/access24` | **New.** 24-hour access queue: safety calls, trainings, insurance certificate, approval checklist |

## Embedding the sign-up form on nextfab.com

nextfab.com is WordPress and shows the sign-up form in an iframe. The pages under `/embed` are the form on its own, without this mirror's header, hero or footer. Paste this into a **Custom HTML** block on the WordPress page:

```html
<div data-nextfab-form="membership-sign-up" data-type="membership" data-app="https://nextfab-custom.vercel.app"></div>
<script src="https://nextfab-custom.vercel.app/embed.js" async></script>
```

- `data-app`: where the form is hosted. Keep it even though the script can work it out: WordPress speed plugins (WP Rocket "delay JS", Cloudflare Rocket Loader, JS combining) can hide or move the script tag. Without it in that case, nothing loads and the browser console says so.
- `data-type`: `membership`, `group` or `maker-series`. A `?type=` in the page URL wins, and `plan`, `addon`, `course` and `group` in the page URL are passed through, so existing links keep working.
- `data-scroll-offset`: how far below a sticky site header to scroll to (default 100 px).
- **What the script does:** grows the iframe to fit the form, so there's no inner scrollbar (until the form reports its height, the iframe scrolls, so nothing is cut off on phones); scrolls the page to the first error; opens Stripe in the whole tab (Stripe refuses to load inside an iframe); and when someone leaves Stripe without paying, brings them back to the same WordPress page with their entries filled in. The token that reopens their entries travels in the fragment (`#nf_resume=`), so it never reaches the WordPress server, its logs or page caches, and the script removes it from the address bar right after load. A tracking tag that reads the full page URL before that could still see it; if that matters, swap the token for a short-lived one-time code.
- **Without the script**, a plain `<iframe src="https://nextfab-custom.vercel.app/embed/membership-sign-up?type=membership">` still works, but it has a fixed height with its own scrollbar.
- **Who may embed it:** set `EMBED_ALLOWED_ORIGINS` to every site that shows the form, e.g. `https://nextfab.com,https://www.nextfab.com` plus any WordPress staging site. It is sent as `frame-ancestors`, and it is also the only place Stripe's "back" link may point. Every other page still refuses to be framed. The header is fixed at build time, so **redeploy after changing it**.
- **After payment**, members land on this app's welcome page (`/join/thank-you`). Links from there, and the card-update page's return link, go to `MAIN_SITE_URL` (default `https://nextfab.com`, pages listed in `src/lib/main-site.ts`). This app's own public pages stay only as the prototype mirror.
- **Sign-up links** ("Finish payment", Stripe's back link when the form wasn't embedded, staff **Retry**, the group invite and course links in the console and portal) stay on this app's `/join/membership-sign-up` until **`SIGNUP_EMBED_LIVE=1`**. Set it only after the WordPress page shows the embed: until then, nextfab.com's sign-up page still loads the old Zoho form, and members sent there would lose their entries.

## What changed from the Zoho setup

1. **No iframe.** The sign-up form is part of the site. The Zoho embed on nextfab.com currently loads as a blank white box.
2. **The server sets the price.** Plan, add-on, course and coupon prices are recalculated on the server from `src/lib/pricing.ts`. The amount the browser sends is ignored. (Tested: a submission claiming `total=1` was still charged $146.70.)
3. **One database.** Sign-ups, Members, Leads and Groups are tables in one Postgres database, so nothing has to sync between Creator and CRM.
4. **Duplicate emails are blocked.** Emails are stored in lowercase and must be unique. Signing up again updates the existing Member.
5. **Leads convert automatically on sign-up.** If someone signs up with an email that matches an open Lead, the Lead is converted and its history (source, referral, tour) moves to the Member.
6. **Safer resume links.** Returning from payment uses a random token. The old link put the raw record ID in the URL, so anyone with the link could see that person's details.
7. **Failures show up for staff.** If an integration step fails, the sign-up is still saved and marked as an error on the dashboard, and staff can retry it. The person sees a plain message instead of losing their entries.
8. **Error messages appear next to the field.** Inputs are no longer wiped. Messages such as "Emails do not match" and "Member age has to be above 18 years" keep their current wording.
9. **Course status is calculated when the page loads.** Courses close by themselves after their end date, with no scheduled job to fall behind.
10. **The signed agreement is kept.** It stores the signature image, time, IP address and terms version, and it has a printable agreement page.

## 24-Hour Access requests

NextFab asked for a way to handle 24-hour member access requests. The PDF only lists the fields on the member record (B.4, "24 Hour Access" and "Safety Call Fulfilment"); nothing fed them.

1. An active member fills in `/join/24-hour-access`: email and date of birth (both must match their membership), what they'll work on, which controlled areas they'll use (hazardous materials, compressed gas, paint booth), their Certificate of Insurance (optional at this point) and agreement to the rules. An unknown email and a wrong date of birth get the same message, so the form can't be used to look up who is a member.
2. Staff work the request at `/admin/access24`: log safety calls (staff person, time, EOC decision details), record the EOC rating, the insurance end date, the trainings and the onboarding date.
3. **Approve** stays locked until every checklist item is done, and the server checks the list again when it's clicked. Trainings are only required for the areas the member said they'll use. Approval writes the result onto the member's 24 Hour Access section.
4. The queue page warns when an approved member's insurance ends within 30 days.

Assumptions to confirm with NextFab: only Active members can apply; the three trainings are required only for the matching areas; the rules text is a placeholder; the $49/month is not billed automatically yet (staff add it in Stripe).

Supabase: run `supabase/migrations/0002_access24.sql` after `0001_init.sql`.

## Connecting Supabase

1. Create a project, then run the files in `supabase/migrations/` in order, followed by `supabase/seed.sql` (SQL editor or `supabase db push`).
2. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
3. Restart. The admin sidebar should show **DB: Supabase**. Files go to the private `member-files` bucket and are viewed through signed URLs.

## Connecting Stripe

1. Set `STRIPE_SECRET_KEY` (and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`) in `.env.local`. Start with test keys.
2. Seed test mode once: `node --env-file=.env.local scripts/stripe-seed.mjs`. This creates every plan, add-on, group and Maker Series price from `src/lib/stripe-catalog.json` (found by lookup key `nf_<key>`), plus four test coupons with matching promotion codes. The script refuses to run against a live key.
3. Restart the dev server.

How payment works:

- **Prices** come from Stripe Price IDs, looked up by lookup key, so Stripe reports show real products. For NextFab's real account, put the same lookup keys on their existing prices.
- **Coupons** are what members type: a Stripe promotion code (case-insensitive) or a coupon ID. The form checks them live and shows what's due today and later. The server re-checks them (validity, minimum order, products they apply to) and hands them to Checkout as a promotion code, so Stripe enforces expiry and redemption limits.
- **Anything recurring is a subscription**, even when $0 is due today (100% coupon, $0 group membership). The card is saved and the subscription exists. Maker Series is a one-time payment with an invoice. Setup mode is only for a $0 one-time order.
- **Six-Month Bundle add-ons** are billed 6 months at a time (6 × the monthly price), on the same cycle as the bundle.
- **Re-submitting** a sign-up expires its earlier open payment page, so nobody can pay twice for one agreement. An existing Stripe customer with the same email is reused.
- **Prices show in USD only** (Stripe's adaptive currency conversion is off).
- **Confirming payment:** the thank-you page checks the Checkout Session with Stripe, so members go Active even without a webhook. For production, also add a webhook to `/api/stripe/webhook` (`checkout.session.completed`, `checkout.session.async_payment_succeeded`) and set `STRIPE_WEBHOOK_SECRET`. To test it locally, run `stripe listen --forward-to localhost:3005/api/stripe/webhook`.

Test coupons: `WELCOME25` ($25 off the first payment), `MAKER10` (10% off every payment), `FRIENDS20` (20% off for 3 months) and `TEST100` (100% off the first payment, for testing without charges). Test card: 4242 4242 4242 4242, any future date and any CVC.

## Connecting Zoho CRM (in progress)

Zoho CRM becomes the master for leads, members and groups; see `docs/zoho-field-map.md`. The sign-up flow doesn't call Zoho yet.

1. Set the `ZOHO_*` variables from `.env.example`. Use a Zoho CRM **sandbox**: writes to a live org are refused unless `ZOHO_ALLOW_LIVE_WRITES=1`.
2. Supabase: run `supabase/migrations/0010_zoho_token.sql`. All server instances share one access token through it, because Zoho allows only 10 token refreshes per 10 minutes. Without it, each instance refreshes its own and logs a warning.
3. Zoho → app: point Zoho workflow webhooks at `/api/zoho/webhook` with the `X-NF-Webhook-Key` header set to `ZOHO_WEBHOOK_KEY`.
4. **Two-way sync** (`src/lib/zoho-sync.ts`): run `supabase/migrations/0011_zoho_sync.sql`, then set `ZOHO_SYNC=1`.
   - **App → Zoho:** every staff or sign-up save of a member, lead or group is sent to Zoho right after the response. Only changed fields are sent, and never empty values. Fields Zoho owns (MM3 ID, badge, access level, last visit, SSS rating) and membership status are never sent. A failed send shows on the record's **Zoho CRM** card with a Retry button.
   - **Zoho → App:** the webhook writes the changed record into the app. Those writes aren't sent back to Zoho.
   - **Catch-up:** `GET /api/zoho/sync` with `Authorization: Bearer $CRON_SECRET` retries failed sends and pulls anything changed in Zoho since the last run, because Zoho doesn't retry webhooks. Schedule it, for example every 15 minutes. The first run only sets the starting point; copying existing Zoho records in is a separate backfill.
   - **Matching:** members match on Email (unique in Zoho). Leads and groups match on a unique `App_Record_ID` field, which has to exist in Zoho.

## Before production

- Replace the shared staff password with Supabase Auth staff accounts and roles.
- Get the real Terms & Conditions text (the text in the form is a placeholder).
- Decide how 24-Hour Access is billed. Sign-up records "notify me when eligible", and approval does not start billing yet.
- Move images and video off nextfab.com hot-links and into this project. FF DIN is replaced by Barlow, which has an open license.
- Integrations not yet built: QReserve, NFAS, MM3, Jot Form, and moving existing data out of Zoho.
