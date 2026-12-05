-- Phase 5 payment hooks: Kọ́léNest's own products (the full materials list, the "Get quotes" pool, a verified profile,
-- per-lead fees; seller boost stays in promotion_purchases). All switched off in the public beta: nothing can be bought
-- unless payments are on, the product's flag is on and the owner has approved its price. Kọ́léNest never takes payment
-- for goods between buyers and sellers; these are separate.
--
-- Also: "Get quotes" from the materials list shares the customer's phone number with the 3 to 5 sellers they chose
-- (quote_requests.share_phone), and only then.

create table product_purchases (
  id uuid primary key,
  product_code text not null check (product_code in ('materials_list', 'quotes_pool', 'verified_profile', 'lead_fee')),
  price_key text not null,
  buyer_user_id uuid not null references users(id),
  -- The paying organization: a seller's business, or the customer's own personal organization.
  org_id uuid not null references organizations(id),
  -- What it is for: a project key (materials list), an area code (pool), the organization (verified), a lead charge.
  subject text not null check (char_length(subject) between 1 and 120),
  -- The price experiment and the level this buyer saw (by user id, half and half), kept with the purchase.
  experiment_id text not null,
  price_level text not null check (price_level in ('a', 'b')),
  net_minor bigint not null check (net_minor >= 0), tax_minor bigint not null check (tax_minor >= 0), gross_minor bigint not null check (gross_minor >= 0),
  currency text not null,
  status text not null default 'pending_payment' check (status in ('pending_payment', 'paid', 'cancelled')),
  checkout_ref text unique,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index product_purchases_buyer on product_purchases (buyer_user_id, product_code, subject);

-- What a paid purchase gives, and until when. Written only when the provider's signed webhook confirms payment.
create table entitlements (
  id uuid primary key,
  product_code text not null,
  user_id uuid references users(id),
  org_id uuid references organizations(id),
  subject text not null,
  purchase_id uuid not null unique references product_purchases(id),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  check (user_id is not null or org_id is not null)
);
create index entitlements_lookup on entitlements (product_code, subject);

-- Per-lead fees: one row per quote request a tradesperson or professional receives while the fee is switched on.
create table lead_charges (
  id uuid primary key,
  quote_request_id uuid not null unique references quote_requests(id),
  org_id uuid not null references organizations(id),
  price_key text not null check (price_key in ('trade', 'professional')),
  status text not null default 'due' check (status in ('due', 'paid', 'waived')),
  purchase_id uuid references product_purchases(id),
  created_at timestamptz not null default now()
);
create index lead_charges_org on lead_charges (org_id, status);

-- Seller boost is the existing promotion; its purchases record the experiment too.
alter table promotion_purchases add column experiment_id text, add column price_level text check (price_level in ('a', 'b'));

-- Invoices cover either kind of purchase.
alter table platform_fees alter column purchase_id drop not null;
alter table platform_fees add column product_purchase_id uuid unique references product_purchases(id);
alter table platform_fees add constraint platform_fees_one_purchase check (num_nonnulls(purchase_id, product_purchase_id) = 1);

-- "Get quotes": the customer chose to share their phone number with this seller.
alter table quote_requests add column share_phone boolean not null default false;

-- ---------------------------------------------------------------- row-level security (016 style)
alter table product_purchases enable row level security;
create policy ppu_read on product_purchases for select to app_user using (buyer_user_id = app_user_id() or org_id in (select app_user_orgs()) or app_is_staff());
create policy ppu_insert on product_purchases for insert to app_user
  with check (buyer_user_id = app_user_id() and org_id in (select app_user_orgs()) and status = 'pending_payment' and paid_at is null);
revoke all on product_purchases from app_user;
grant select, insert on product_purchases to app_user;

alter table entitlements enable row level security;
create policy ent_read on entitlements for select to app_user using (user_id = app_user_id() or org_id in (select app_user_orgs()) or app_is_staff());
revoke all on entitlements from app_user;
grant select on entitlements to app_user;

-- The buyer's quote request records the charge (its seller cannot add or change one); the seller and staff read them.
alter table lead_charges enable row level security;
create policy lc_read on lead_charges for select to app_user using (org_id in (select app_user_orgs()) or app_is_staff());
create policy lc_insert on lead_charges for insert to app_user
  with check (status = 'due' and purchase_id is null
    and exists (select 1 from quote_requests q where q.id = quote_request_id and q.buyer_user_id = app_user_id() and q.seller_org_id = org_id));
revoke all on lead_charges from app_user;
grant select, insert on lead_charges to app_user;

-- A promotion's experiment fields are fixed like its price (the 016 guard, with the two new columns).
create or replace function promotion_purchases_guard() returns trigger language plpgsql as $$
begin
  if current_user <> 'app_user' or app_is_staff() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status = 'pending_payment' and new.paid_at is null then return new; end if;
    if new.status = 'paid' and new.gross_minor = 0 and new.checkout_ref is null
       and exists (select 1 from promotion_credits c where c.org_id = new.org_id and c.used_by_purchase_id is null and c.seconds = new.remaining_seconds) then return new; end if;
    raise exception 'Promotions are paid through checkout.' using errcode = '42501';
  end if;
  if new.org_id <> old.org_id or new.listing_id <> old.listing_id or new.product_code <> old.product_code or new.kind <> old.kind
     or new.net_minor <> old.net_minor or new.tax_minor <> old.tax_minor or new.gross_minor <> old.gross_minor or new.currency <> old.currency
     or new.checkout_ref is distinct from old.checkout_ref or new.slot_weight <> old.slot_weight or new.paid_at is distinct from old.paid_at
     or new.created_by <> old.created_by or new.remaining_seconds > old.remaining_seconds
     or new.experiment_id is distinct from old.experiment_id or new.price_level is distinct from old.price_level
     or (new.status = 'paid' and old.status <> 'paid')
     or (old.status = 'pending_payment' and new.status not in ('pending_payment', 'cancelled')) then
    raise exception 'This promotion change is not allowed.' using errcode = '42501';
  end if;
  return new;
end $$;

-- The buyer's phone number, for a member of the seller organization, and only on a quote request where the buyer chose
-- to share it ("Get quotes"). Deleting the account clears users.phone_e164, so it is gone from here too.
create or replace function quote_request_buyer_phone(qr uuid) returns text language sql stable security definer set search_path = public as $$
  select u.phone_e164 from quote_requests q join users u on u.id = q.buyer_user_id
   where q.id = qr and q.share_phone and q.seller_org_id in (select org_id from org_members where user_id = app_user_id())
$$;
revoke all on function quote_request_buyer_phone(uuid) from public;
grant execute on function quote_request_buyer_phone(uuid) to app_user;
