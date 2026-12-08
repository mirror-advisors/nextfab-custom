-- One shared Zoho CRM access token for every server instance. Zoho issues at most 10 access
-- tokens per refresh token per 10 minutes (and keeps 15 active), so instances must not each
-- refresh their own. Server-only: RLS on, no policies, so only the service role can read it.
create table if not exists zoho_token (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  access_token text not null,
  api_domain text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
alter table zoho_token enable row level security;
