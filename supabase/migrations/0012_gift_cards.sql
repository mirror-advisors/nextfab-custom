-- Gift cards. The giver pays once (Stripe Checkout, payment mode); the amount then sits as a
-- credit on the recipient's Stripe customer, which Stripe takes off their membership invoices
-- (first month, then later months until it runs out). A recipient who isn't a member yet gets a
-- Lead, so the sign-up that converts the Lead finds the same Stripe customer by email.
-- status: pending (checkout open) → active (credit on the recipient's account) → redeemed (code
-- used on a sign-up, credit moved to that member's account if the email differs) | cancelled.
create table if not exists gift_cards (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  amount_cents integer not null check (amount_cents between 2500 and 100000),
  status text not null default 'pending' check (status in ('pending', 'active', 'redeemed', 'cancelled')),
  giver_first_name text not null,
  giver_last_name text,
  giver_email text not null check (giver_email = lower(giver_email)),
  recipient_first_name text not null,
  recipient_last_name text,
  recipient_email text not null check (recipient_email = lower(recipient_email)),
  message text check (message is null or char_length(message) <= 300),
  stripe_session_id text unique,
  giver_customer_id text,
  recipient_customer_id text,
  credit_txn_id text,
  member_id uuid references members(id) on delete set null,
  lead_id uuid references leads(id) on delete set null,
  paid_at timestamptz,
  redeemed_at timestamptz,
  redeemed_signup_id uuid references signups(id) on delete set null,
  redeemed_customer_id text,
  moved_cents integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists gift_cards_recipient_idx on gift_cards(recipient_email);
alter table gift_cards enable row level security;

-- A gift code typed on the sign-up form (moves the credit when the member signs up with another email).
alter table signups add column if not exists gift_code text;
