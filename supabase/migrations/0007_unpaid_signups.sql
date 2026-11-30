-- Unpaid sign-ups: remember when the Stripe payment link stops working, and let a
-- sign-up be closed as "never paid" after 7 days (it stays on file and can be reopened).
alter table signups add column if not exists checkout_expires_at timestamptz;

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'signups_status_check' and pg_get_constraintdef(oid) not like '%never_paid%') then
    execute 'alter table signups drop constraint signups_status_check';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'signups_status_check') then
    execute $q$alter table signups add constraint signups_status_check
      check (status in ('submitted', 'pending_payment', 'paid', 'complete', 'error', 'never_paid'))$q$;
  end if;
end $$;
