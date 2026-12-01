-- The announcement line across the top of the public site. Staff edit it in the console
-- (Website banner); the site uses the oldest row. ends_on = last day it shows, after which
-- it hides by itself.
create table if not exists site_banner (
  id uuid primary key default gen_random_uuid(),
  message text not null default '' check (char_length(message) <= 140),
  link_url text check (link_url is null or link_url ~ '^(/[^/]|/$|https://)'),
  link_label text check (link_label is null or char_length(link_label) <= 30),
  enabled boolean not null default false,
  ends_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
alter table site_banner enable row level security;

insert into site_banner (message, link_url, link_label, enabled)
select 'Come see the shop: free tours of our North Philadelphia makerspace', '/tour', 'Book a tour', true
where not exists (select 1 from site_banner);
