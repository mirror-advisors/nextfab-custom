-- QA hardening:
--  * per-staff passwords (scrypt hash) instead of one shared password
--  * the audit log can't be edited or deleted, even with the service key
--  * only one open cancellation request per member, even under concurrent submits
-- Written without DROP statements so it can be re-run safely.

alter table staff add column if not exists password_hash text;

create or replace function audit_log_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_no_update') then
    create trigger audit_log_no_update before update or delete on audit_log
      for each row execute function audit_log_is_append_only();
  end if;
end $$;

create unique index if not exists member_requests_one_open_cancel
  on member_requests (member_id) where type = 'cancel' and status in ('open', 'waiting_member');
