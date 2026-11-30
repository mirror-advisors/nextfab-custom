-- Member portal sign-in: one-time 6-digit codes sent by email.
-- Only a keyed hash of the code is stored. A code expires after 10 minutes,
-- allows 5 wrong tries, and is used once. Older codes for the same email are
-- marked used when a new one is sent.
create table if not exists portal_login_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  member_id uuid references members(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used_at timestamptz,
  ip text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists portal_login_codes_email_idx on portal_login_codes(email, created_at desc);
alter table portal_login_codes enable row level security;
