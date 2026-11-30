-- Staff console, phase 2: member requests (from the portal or logged by staff),
-- storage / hold-tag tracking for the cancellation check, and a group contact.

create table if not exists member_requests (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references members(id) on delete cascade,
  type text not null check (type in ('cancel','plan_change','group_remove','other')),
  status text not null default 'open' check (status in ('open','waiting_member','approved','rejected')),
  source text not null default 'portal' check (source in ('portal','staff')),
  reason text,            -- cancellation reason picked by the member
  note text,              -- what the member wrote
  details jsonb,          -- e.g. { "plan": "annual", "addons": ["adobe"] } for a plan change
  created_by_name text,   -- staff name when logged by staff
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,     -- reply to the member, or why it was rejected
  effective_date date,    -- when a cancellation or change takes effect
  stripe_ref text,        -- subscription the change was applied to
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists member_requests_member_idx on member_requests(member_id);
create index if not exists member_requests_status_idx on member_requests(status);
alter table member_requests enable row level security;

-- Where storage lives is still to confirm with Ross; this is the stand-in the check reads.
alter table members add column if not exists hold_tags_out integer default 0; -- empty in the form = none out
alter table members add column if not exists cancel_effective_date date;
alter table members add column if not exists cancel_reason text;

alter table groups add column if not exists contact_member_id uuid references members(id) on delete set null;
