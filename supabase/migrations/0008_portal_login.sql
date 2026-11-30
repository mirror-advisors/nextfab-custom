-- Member portal sign-in: one-time 6-digit codes sent by email.
-- Only a keyed hash of the code is stored. A code expires after 10 minutes,
-- allows 5 tries, and is used once. Older codes for the same email are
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
create index if not exists portal_login_codes_ip_idx on portal_login_codes(ip, created_at desc);

-- Atomic steps for checking a code, so parallel guesses can't share one attempt and a
-- code can't start two sessions. Called with the service key only.

-- Claims one try on a live code. Returns the new attempt count, or nothing if the code
-- is used, expired or out of tries (then the guess isn't checked at all).
create or replace function portal_claim_code_attempt(p_id uuid) returns integer
language sql as $$
  update portal_login_codes set attempts = attempts + 1, updated_at = now()
  where id = p_id and used_at is null and attempts < 5 and expires_at > now()
  returning attempts;
$$;

-- Marks a code used. Returns true only for the one caller that actually used it.
create or replace function portal_use_code(p_id uuid) returns boolean
language sql as $$
  with u as (
    update portal_login_codes set used_at = now(), updated_at = now()
    where id = p_id and used_at is null
    returning id
  )
  select exists (select 1 from u);
$$;

revoke all on function portal_claim_code_attempt(uuid) from public, anon, authenticated;
revoke all on function portal_use_code(uuid) from public, anon, authenticated;
grant execute on function portal_claim_code_attempt(uuid) to service_role;
grant execute on function portal_use_code(uuid) to service_role;
