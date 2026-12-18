-- Maker Series: membership included with the course runs until this date (a free trial on a
-- Discounted Month-to-Month subscription, first charged on this date). Empty = no membership.
alter table courses add column if not exists membership_until date;
