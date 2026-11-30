-- Staff console, phase 1: staff accounts with roles, an append-only audit log,
-- and inbox state (owner / done / snoozed) for "Needs attention" items.

create table if not exists staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role text not null check (role in ('front_desk','member_services','manager','it','read_only')),
  refund_limit numeric(10,2) not null default 0,
  active boolean not null default true,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references staff(id) on delete set null,
  staff_name text,
  action text not null,
  target_type text,
  target_id text,
  member_id uuid references members(id) on delete set null,
  summary text not null,
  amount numeric(10,2),
  stripe_id text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists audit_log_member_idx on audit_log(member_id);
create index if not exists audit_log_created_idx on audit_log(created_at desc);

-- One row per inbox item someone has touched, keyed by the item (e.g. 'invoice:in_123').
-- Manual items (refund requests over a staff member's limit) also live here, with kind + payload.
create table if not exists inbox_state (
  id uuid primary key default gen_random_uuid(),
  item_key text not null unique,
  kind text,
  payload jsonb,
  status text not null default 'open' check (status in ('open','snoozed','done')),
  owner_staff_id uuid references staff(id) on delete set null,
  owner_name text,
  snoozed_until timestamptz,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

alter table staff enable row level security;
alter table audit_log enable row level security;
alter table inbox_state enable row level security;

-- Demo staff, one per role. Replace with real NextFab staff before go-live.
insert into staff (email, name, role, refund_limit) values
  ('manager@nextfab.test', 'Demo Manager', 'manager', 100000),
  ('memberservices@nextfab.test', 'Demo Member Services', 'member_services', 150),
  ('frontdesk@nextfab.test', 'Demo Front Desk', 'front_desk', 0),
  ('it@nextfab.test', 'Demo IT', 'it', 0),
  ('readonly@nextfab.test', 'Demo Read-only', 'read_only', 0)
on conflict (email) do nothing;
