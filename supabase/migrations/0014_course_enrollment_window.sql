-- Maker Series: when registration opens and closes, separate from the course's own dates
-- (start_date / end_date = first and last class). Either may be empty: no limit on that side.
alter table courses add column if not exists enroll_opens_at timestamptz;
alter table courses add column if not exists enroll_closes_at timestamptz;
