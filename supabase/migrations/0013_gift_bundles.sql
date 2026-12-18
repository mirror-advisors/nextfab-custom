-- Gift cards can be a membership bundle (plan + add-ons for some months): up to $2,500, so a
-- Six-Month Bundle with add-ons fits, and the gift remembers what it was chosen to cover.
alter table gift_cards drop constraint if exists gift_cards_amount_cents_check;
alter table gift_cards add constraint gift_cards_amount_cents_check check (amount_cents between 2500 and 250000);
alter table gift_cards add column if not exists covers text check (covers is null or char_length(covers) <= 200);
-- The bundle itself ({plan, months, addons}), so the recipient's "claim" link opens the sign-up form with it picked.
alter table gift_cards add column if not exists bundle jsonb;
