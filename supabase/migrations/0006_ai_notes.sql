-- AI helpers (staff console): saved AI results, so the same question about the same
-- data isn't sent to the AI provider twice. cache_key = feature:target:hash(inputs).
create table if not exists ai_notes (
  id uuid primary key default gen_random_uuid(),
  cache_key text not null unique,
  kind text not null,          -- member_brief, discount_proof, insurance, photo, request_reply, weekly
  target_id text,              -- member / sign-up / request id, or the week
  model text,
  output jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists ai_notes_target_idx on ai_notes(kind, target_id);
alter table ai_notes enable row level security;
