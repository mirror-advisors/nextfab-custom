-- Zoho CRM sync bookkeeping (src/lib/zoho-sync.ts). Kept off the app's own tables so app
-- saves never depend on it. Server-only: RLS on, no policies.

-- One row per synced app record: its Zoho record ID and the last push result.
create table if not exists zoho_links (
  id uuid primary key default gen_random_uuid(),
  tbl text not null check (tbl in ('members','leads','groups')),
  row_id uuid not null,
  zoho_id text,
  status text not null default 'pending' check (status in ('pending','ok','error')),
  error text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (tbl, row_id),
  unique (tbl, zoho_id)
);
create index if not exists zoho_links_status on zoho_links (status) where status <> 'ok';
alter table zoho_links enable row level security;

-- Small key/value store: the catch-up's "modified since" cursor per Zoho module.
create table if not exists zoho_state (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  value text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
alter table zoho_state enable row level security;
