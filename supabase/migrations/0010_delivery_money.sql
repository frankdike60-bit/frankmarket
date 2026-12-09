-- =====================================================================
-- 0010: Delivery charges, rider registration/verification, rider earnings, withdrawals, complaints.
-- Builds on 0009 (riders, deliveries, notifications). Nothing existing is dropped except the old
-- place_order signature, which is replaced by one that adds the delivery fee (so no order can skip it).
-- Safe to run more than once.
-- =====================================================================

-- 1. Delivery pricing (admin controlled) -----------------------------------------------------------
create table if not exists public.delivery_settings (
  id boolean primary key default true check (id),
  base_fee numeric(12,2) not null default 1000 check (base_fee >= 0),
  per_km_fee numeric(12,2) not null default 100 check (per_km_fee >= 0),
  default_distance_km numeric(8,2) not null default 10 check (default_distance_km >= 0),
  allow_unlisted_areas boolean not null default true,   -- areas without a rate row use base + per-km x default distance
  free_delivery_active boolean not null default false,  -- promotional free delivery, switched on by the admin only
  free_delivery_min_order numeric(12,2) check (free_delivery_min_order >= 0),
  free_delivery_ends_at timestamptz,
  free_delivery_note text,
  rider_share_percent numeric(5,2) not null default 80 check (rider_share_percent >= 0 and rider_share_percent <= 100),
  min_withdrawal numeric(12,2) not null default 1000 check (min_withdrawal >= 0),
  updated_at timestamptz not null default now()
);
insert into public.delivery_settings (id) values (true) on conflict do nothing;

create table if not exists public.delivery_rates (
  id uuid primary key default gen_random_uuid(),
  from_state text not null,         -- the seller's state
  to_state text not null,           -- the customer's state
  to_city text,                     -- null = whole state; a city makes the rate more specific
  distance_km numeric(8,2) check (distance_km >= 0),
  fixed_fee numeric(12,2) check (fixed_fee >= 0),   -- if set it is the fee; otherwise base + per_km x distance
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (fixed_fee is not null or distance_km is not null)
);
create unique index if not exists delivery_rates_unique on public.delivery_rates (lower(from_state), lower(to_state), lower(coalesce(to_city, '')));

alter table public.delivery_settings enable row level security;
alter table public.delivery_rates enable row level security;
drop policy if exists "delivery_settings_admin_read" on public.delivery_settings;
drop policy if exists "delivery_rates_admin_read" on public.delivery_rates;
create policy "delivery_settings_admin_read" on public.delivery_settings for select using (public.is_admin());
create policy "delivery_rates_admin_read" on public.delivery_rates for select using (public.is_admin());
revoke all on public.delivery_settings, public.delivery_rates from anon, authenticated;
grant select on public.delivery_settings, public.delivery_rates to authenticated;

-- 2. Orders carry the delivery fee separately from the products ---------------------------------------
alter table public.orders
  add column if not exists delivery_state text,
  add column if not exists delivery_city text,
  add column if not exists delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  add column if not exists delivery_standard_fee numeric(12,2) not null default 0,   -- fee before any free-delivery promotion
  add column if not exists delivery_free boolean not null default false,
  add column if not exists delivery_distance_km numeric(8,2);

-- Commission is charged on the products only, never on the delivery fee. The seller is paid on products only;
-- FrankMarket keeps commission + delivery fee (and pays the rider from it).
create or replace function public.apply_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_rate numeric := coalesce((select commission_rate from public.platform_settings where id), 0.05);
  v_products numeric := new.total - coalesce(new.delivery_fee, 0);
begin
  new.commission_rate := v_rate;
  new.commission_amount := round(v_products * v_rate, 2);
  new.seller_payout := v_products - new.commission_amount;
  return new;
end;
$$;

create or replace function public.lock_commission()
returns trigger language plpgsql as $$
begin
  if new.commission_rate is distinct from old.commission_rate or new.commission_amount is distinct from old.commission_amount
     or new.seller_payout is distinct from old.seller_payout or new.total is distinct from old.total
     or new.delivery_fee is distinct from old.delivery_fee or new.delivery_standard_fee is distinct from old.delivery_standard_fee then
    raise exception 'commission_locked';
  end if;
  return new;
end;
$$;

-- 3. Fee calculation (the ONLY place a fee is decided) -----------------------------------------------------
create or replace function public.compute_delivery_fee(p_seller uuid, p_state text, p_city text, p_subtotal numeric)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s public.delivery_settings;
  sl public.sellers;
  r public.delivery_rates;
  v_std numeric;
  v_km numeric;
  v_free boolean := false;
begin
  select * into s from public.delivery_settings where id;
  select * into sl from public.sellers where id = p_seller;
  if coalesce(trim(p_state), '') = '' then raise exception 'delivery_area_required'; end if;

  select * into r from public.delivery_rates
   where is_active and lower(trim(from_state)) = lower(trim(coalesce(sl.state, '')))
     and lower(trim(to_state)) = lower(trim(p_state))
     and (to_city is null or lower(trim(to_city)) = lower(trim(coalesce(p_city, ''))))
   order by (to_city is null) asc limit 1;      -- a city-specific rate beats a state-wide one

  if found then
    v_km := r.distance_km;
    v_std := coalesce(r.fixed_fee, s.base_fee + s.per_km_fee * coalesce(r.distance_km, 0));
  elsif s.allow_unlisted_areas then
    v_km := s.default_distance_km;
    v_std := s.base_fee + s.per_km_fee * s.default_distance_km;
  else
    raise exception 'delivery_not_available';
  end if;
  v_std := round(v_std, 0);

  if s.free_delivery_active and (s.free_delivery_ends_at is null or now() < s.free_delivery_ends_at)
     and coalesce(p_subtotal, 0) >= coalesce(s.free_delivery_min_order, 0) then
    v_free := true;
  end if;
  return jsonb_build_object('standard_fee', v_std, 'fee', case when v_free then 0 else v_std end,
                            'free', v_free, 'distance_km', v_km, 'promo_note', case when v_free then s.free_delivery_note end);
end $$;
revoke all on function public.compute_delivery_fee(uuid, text, text, numeric) from public, anon, authenticated;

-- What will the delivery cost for the signed-in customer's cart? (one fee per shop)
create or replace function public.quote_delivery(p_state text, p_city text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_q jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_sub numeric := 0;
  v_fee numeric := 0;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  for v_row in
    select p.seller_id, sl.shop_name, sum(p.price * c.quantity) as subtotal
      from public.cart_items c join public.products p on p.id = c.product_id join public.sellers sl on sl.id = p.seller_id
     where c.customer_id = v_uid group by p.seller_id, sl.shop_name order by sl.shop_name
  loop
    v_q := public.compute_delivery_fee(v_row.seller_id, p_state, p_city, v_row.subtotal);
    v_lines := v_lines || jsonb_build_array(v_q || jsonb_build_object('seller_id', v_row.seller_id, 'shop_name', v_row.shop_name, 'subtotal', v_row.subtotal));
    v_sub := v_sub + v_row.subtotal;
    v_fee := v_fee + (v_q->>'fee')::numeric;
  end loop;
  return jsonb_build_object('shops', v_lines, 'subtotal', v_sub, 'delivery_total', v_fee, 'total', v_sub + v_fee);
end $$;

-- 4. place_order with delivery (replaces the old 6-argument version) --------------------------------------
drop function if exists public.place_order(text, text, text, text, text, text);
create or replace function public.place_order(
  p_delivery_name text,
  p_delivery_phone text,
  p_delivery_address text,
  p_note text default null,
  p_payment_method text default 'card',
  p_placed_via text default 'web',
  p_delivery_state text default null,
  p_delivery_city text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_line record;
  v_seller record;
  v_order_id uuid;
  v_order_number bigint;
  v_total numeric(12,2);
  v_currency text;
  v_currencies integer;
  v_q jsonb;
  v_fee numeric;
  v_result jsonb := '[]'::jsonb;
  v_state text := nullif(left(trim(coalesce(p_delivery_state, '')), 60), '');
  v_city text := nullif(left(trim(coalesce(p_delivery_city, '')), 80), '');
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if coalesce(trim(p_delivery_name), '') = '' or coalesce(trim(p_delivery_phone), '') = ''
     or coalesce(trim(p_delivery_address), '') = '' then
    raise exception 'delivery_details_required';
  end if;
  if p_payment_method not in ('bank_transfer', 'card') then raise exception 'invalid_payment_method'; end if;
  if p_placed_via not in ('web', 'whatsapp') then raise exception 'invalid_channel'; end if;
  if not exists (select 1 from public.cart_items where customer_id = v_uid) then raise exception 'cart_empty'; end if;

  for v_line in
    select c.quantity, p.name, p.stock, p.is_active, s.status as seller_status, s.owner_id
      from public.cart_items c
      join public.products p on p.id = c.product_id
      join public.sellers s on s.id = p.seller_id
     where c.customer_id = v_uid
     order by p.id
       for update of p
  loop
    if not v_line.is_active or v_line.seller_status <> 'active' then
      raise exception 'product_unavailable: %', v_line.name;
    end if;
    if v_line.owner_id = v_uid then raise exception 'own_product: %', v_line.name; end if;
    if v_line.stock is not null and v_line.stock < v_line.quantity then
      raise exception 'insufficient_stock: %', v_line.name;
    end if;
  end loop;

  for v_seller in
    select distinct p.seller_id
      from public.cart_items c join public.products p on p.id = c.product_id
     where c.customer_id = v_uid
     order by 1
  loop
    select sum(p.price * c.quantity), min(p.currency), count(distinct p.currency)
      into v_total, v_currency, v_currencies
      from public.cart_items c join public.products p on p.id = c.product_id
     where c.customer_id = v_uid and p.seller_id = v_seller.seller_id;
    if v_currencies > 1 then raise exception 'mixed_currency'; end if;

    -- the delivery fee is decided here, on the server, from the admin's pricing
    v_q := public.compute_delivery_fee(v_seller.seller_id, v_state, v_city, v_total);
    v_fee := (v_q->>'fee')::numeric;
    -- the fee is collected by Paystack with the products, so a delivery fee cannot be paid by bank transfer
    if p_payment_method = 'bank_transfer' and v_fee > 0 then raise exception 'delivery_fee_requires_card'; end if;

    insert into public.orders (customer_id, seller_id, total, currency, delivery_name, delivery_phone,
                               delivery_address, note, placed_via, payment_method,
                               delivery_state, delivery_city, delivery_fee, delivery_standard_fee, delivery_free, delivery_distance_km)
    values (v_uid, v_seller.seller_id, v_total + v_fee, v_currency, left(trim(p_delivery_name), 100),
            left(trim(p_delivery_phone), 30), left(trim(p_delivery_address), 400),
            nullif(left(trim(coalesce(p_note, '')), 500), ''), p_placed_via, p_payment_method,
            v_state, v_city, v_fee, (v_q->>'standard_fee')::numeric, (v_q->>'free')::boolean, nullif(v_q->>'distance_km', '')::numeric)
    returning id, order_number into v_order_id, v_order_number;

    insert into public.order_items (order_id, product_id, product_name, unit_price, quantity)
    select v_order_id, p.id, p.name, p.price, c.quantity
      from public.cart_items c join public.products p on p.id = c.product_id
     where c.customer_id = v_uid and p.seller_id = v_seller.seller_id;

    update public.products p set stock = p.stock - c.quantity
      from public.cart_items c
     where c.product_id = p.id and c.customer_id = v_uid and p.seller_id = v_seller.seller_id and p.stock is not null;

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'order_id', v_order_id,
      'order_number', v_order_number,
      'seller_name', (select shop_name from public.sellers where id = v_seller.seller_id),
      'whatsapp_number', (select whatsapp_number from public.sellers where id = v_seller.seller_id),
      'subtotal', v_total,
      'delivery_fee', v_fee,
      'total', v_total + v_fee,
      'currency', v_currency,
      'payment_method', p_payment_method,
      'items', (select jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity,
                                                     'unit_price', oi.unit_price) order by oi.product_name)
                  from public.order_items oi where oi.order_id = v_order_id)));
  end loop;

  delete from public.cart_items where customer_id = v_uid;
  return v_result;
end;
$$;
revoke all on function public.place_order(text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, text, text) to authenticated;
revoke all on function public.quote_delivery(text, text) from public, anon;
grant execute on function public.quote_delivery(text, text) to authenticated;

-- 5. Admin: pricing --------------------------------------------------------------------------------------------
create or replace function public.admin_save_delivery_settings(
  p_base_fee numeric, p_per_km_fee numeric, p_default_distance_km numeric, p_allow_unlisted boolean,
  p_free_active boolean, p_free_min_order numeric, p_free_ends_at timestamptz, p_free_note text,
  p_rider_share numeric, p_min_withdrawal numeric)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  update public.delivery_settings set
    base_fee = p_base_fee, per_km_fee = p_per_km_fee, default_distance_km = p_default_distance_km,
    allow_unlisted_areas = p_allow_unlisted, free_delivery_active = p_free_active,
    free_delivery_min_order = p_free_min_order, free_delivery_ends_at = p_free_ends_at,
    free_delivery_note = nullif(left(trim(coalesce(p_free_note, '')), 200), ''),
    rider_share_percent = p_rider_share, min_withdrawal = p_min_withdrawal, updated_at = now()
   where id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'delivery_settings_changed', 'delivery_settings', null,
          jsonb_build_object('base_fee', p_base_fee, 'per_km_fee', p_per_km_fee, 'free_active', p_free_active, 'rider_share', p_rider_share));
end $$;

create or replace function public.admin_save_delivery_rate(
  p_id uuid, p_from_state text, p_to_state text, p_to_city text, p_distance_km numeric, p_fixed_fee numeric, p_active boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_from_state), '') = '' or coalesce(trim(p_to_state), '') = '' then raise exception 'delivery_area_required'; end if;
  if p_distance_km is null and p_fixed_fee is null then raise exception 'rate_needs_fee_or_distance'; end if;
  if p_id is null then
    insert into public.delivery_rates (from_state, to_state, to_city, distance_km, fixed_fee, is_active)
    values (trim(p_from_state), trim(p_to_state), nullif(trim(coalesce(p_to_city, '')), ''), p_distance_km, p_fixed_fee, coalesce(p_active, true))
    returning id into v_id;
  else
    update public.delivery_rates set from_state = trim(p_from_state), to_state = trim(p_to_state),
      to_city = nullif(trim(coalesce(p_to_city, '')), ''), distance_km = p_distance_km, fixed_fee = p_fixed_fee, is_active = coalesce(p_active, true)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'rate_not_found'; end if;
  end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'delivery_rate_saved', 'delivery_rate', v_id, jsonb_build_object('from', p_from_state, 'to', p_to_state, 'city', p_to_city));
  return v_id;
end $$;

create or replace function public.admin_delete_delivery_rate(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  delete from public.delivery_rates where id = p_id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'delivery_rate_deleted', 'delivery_rate', p_id, '{}'::jsonb);
end $$;

-- 6. Rider verification: applications, suspension, profile --------------------------------------------------------
alter table public.riders
  add column if not exists verified_at timestamptz,
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_reason text,
  add column if not exists plate_number text,
  add column if not exists city text,
  add column if not exists state text;
update public.riders set verified_at = coalesce(verified_at, created_at) where verified_at is null;   -- riders you already added count as verified

create table if not exists public.rider_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  full_name text not null,
  phone text not null,
  whatsapp_number text not null,
  vehicle text,
  plate_number text,
  city text,
  state text,
  photo_path text,                       -- profile photo (public 'rider-photos' bucket, folder = user id)
  id_doc_path text,                      -- identity document (private 'rider-docs' bucket, only admin can open it)
  status public.application_status not null default 'pending',
  admin_note text,
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists rider_applications_one_pending on public.rider_applications (user_id) where status = 'pending';
alter table public.rider_applications enable row level security;
drop policy if exists "rider_apps_read" on public.rider_applications;
create policy "rider_apps_read" on public.rider_applications for select using (user_id = auth.uid() or public.is_admin());
revoke all on public.rider_applications from anon, authenticated;
grant select on public.rider_applications to authenticated;

create or replace function public.apply_as_rider(
  p_full_name text, p_phone text, p_whatsapp text, p_vehicle text, p_plate text, p_state text, p_city text,
  p_photo_path text, p_id_doc_path text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_name text := nullif(left(trim(coalesce(p_full_name, '')), 100), '');
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  v_wa text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select role into v_role from public.profiles where id = v_uid;
  if v_role is distinct from 'customer' then raise exception 'not_allowed_for_role'; end if;
  if exists (select 1 from public.riders where user_id = v_uid) then raise exception 'already_a_rider'; end if;
  if v_name is null then raise exception 'rider_name_required'; end if;
  if regexp_replace(v_phone, '\D', '', 'g') !~ '^[0-9]{8,15}$' then raise exception 'invalid_phone'; end if;
  if v_wa !~ '^[0-9]{8,15}$' then raise exception 'invalid_whatsapp_number'; end if;
  if coalesce(p_id_doc_path, '') = '' or coalesce(p_photo_path, '') = '' then raise exception 'rider_documents_required'; end if;
  -- uploads must sit in the applicant's own folder
  if split_part(p_photo_path, '/', 1) <> v_uid::text or split_part(p_id_doc_path, '/', 1) <> v_uid::text then raise exception 'bad_document_path'; end if;
  if exists (select 1 from public.rider_applications where user_id = v_uid and status = 'pending') then raise exception 'application_already_pending'; end if;
  insert into public.rider_applications (user_id, full_name, phone, whatsapp_number, vehicle, plate_number, state, city, photo_path, id_doc_path)
  values (v_uid, v_name, v_phone, v_wa, nullif(left(trim(coalesce(p_vehicle, '')), 80), ''), nullif(left(trim(coalesce(p_plate, '')), 20), ''),
          nullif(left(trim(coalesce(p_state, '')), 60), ''), nullif(left(trim(coalesce(p_city, '')), 80), ''), p_photo_path, p_id_doc_path)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_decide_rider_application(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare a public.rider_applications;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into a from public.rider_applications where id = p_id for update;
  if not found then raise exception 'application_not_found'; end if;
  if a.status <> 'pending' then raise exception 'application_not_pending'; end if;
  if p_approve then
    insert into public.riders (user_id, full_name, phone, whatsapp_number, vehicle, plate_number, state, city, photo_path, is_active, verified_at)
    values (a.user_id, a.full_name, a.phone, a.whatsapp_number, a.vehicle, a.plate_number, a.state, a.city, a.photo_path, true, now())
    on conflict (user_id) do nothing;
  end if;
  update public.rider_applications set status = case when p_approve then 'approved'::public.application_status else 'rejected'::public.application_status end,
    admin_note = nullif(left(trim(coalesce(p_note, '')), 500), ''), decided_by = auth.uid(), decided_at = now() where id = a.id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_approve then 'rider_application_approved' else 'rider_application_rejected' end, 'rider_application', a.id,
          jsonb_build_object('user_id', a.user_id));
end $$;

create or replace function public.admin_suspend_rider(p_rider_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if exists (select 1 from public.deliveries where rider_id = p_rider_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way')) then
    raise exception 'rider_has_active_deliveries';
  end if;
  update public.riders set is_active = false, suspended_at = now(), suspended_reason = nullif(left(trim(coalesce(p_reason, '')), 300), '') where id = p_rider_id;
  if not found then raise exception 'rider_not_found'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'rider_suspended', 'rider', p_rider_id, jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.admin_reinstate_rider(p_rider_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  update public.riders set is_active = true, suspended_at = null, suspended_reason = null where id = p_rider_id;
  if not found then raise exception 'rider_not_found'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'rider_reinstated', 'rider', p_rider_id, '{}'::jsonb);
end $$;

-- A suspended rider can still open their profile (to see why) but is_active is false so they get no deliveries.
create or replace function public.rider_update_profile(p_phone text, p_whatsapp text, p_vehicle text, p_plate text, p_photo_path text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  v_wa text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if regexp_replace(v_phone, '\D', '', 'g') !~ '^[0-9]{8,15}$' then raise exception 'invalid_phone'; end if;
  if v_wa !~ '^[0-9]{8,15}$' then raise exception 'invalid_whatsapp_number'; end if;
  if p_photo_path is not null and split_part(p_photo_path, '/', 1) <> auth.uid()::text then raise exception 'bad_document_path'; end if;
  update public.riders set phone = v_phone, whatsapp_number = v_wa,
    vehicle = nullif(left(trim(coalesce(p_vehicle, '')), 80), ''), plate_number = nullif(left(trim(coalesce(p_plate, '')), 20), ''),
    photo_path = coalesce(p_photo_path, photo_path)
   where user_id = auth.uid();
  if not found then raise exception 'not_a_rider'; end if;
end $$;

-- 7. Delivery confirmation code, earnings ledger --------------------------------------------------------------------
alter table public.deliveries
  add column if not exists confirmation_code text,
  add column if not exists code_attempts integer not null default 0,
  add column if not exists rider_earning numeric(12,2),
  add column if not exists confirmed_by_admin boolean not null default false;
-- live deliveries from before this migration also get a code
update public.deliveries set confirmation_code = lpad((floor(random() * 1000000))::int::text, 6, '0')
 where confirmation_code is null and status in ('assigned', 'accepted', 'picked_up', 'on_the_way');

create table if not exists public.rider_transactions (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.riders (id),
  type text not null check (type in ('earning', 'earning_reversal', 'withdrawal', 'withdrawal_reversal')),
  amount numeric(12,2) not null,                 -- credits are positive, debits negative
  delivery_id uuid references public.deliveries (id),
  withdrawal_id uuid,
  reference text not null unique,                -- transaction reference, one per record
  note text,
  created_at timestamptz not null default now()
);
-- the guarantees that stop double payment
create unique index if not exists rider_tx_one_earning_per_delivery on public.rider_transactions (delivery_id) where type = 'earning';
create unique index if not exists rider_tx_one_reversal_per_delivery on public.rider_transactions (delivery_id) where type = 'earning_reversal';
create unique index if not exists rider_tx_one_debit_per_withdrawal on public.rider_transactions (withdrawal_id) where type = 'withdrawal';
create unique index if not exists rider_tx_one_refund_per_withdrawal on public.rider_transactions (withdrawal_id) where type = 'withdrawal_reversal';
create index if not exists rider_tx_rider_idx on public.rider_transactions (rider_id, created_at desc);

create table if not exists public.rider_payout_accounts (
  rider_id uuid primary key references public.riders (id) on delete cascade,
  bank_code text not null,
  bank_name text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  account_name text not null,
  name_verified boolean not null default false,
  recipient_code text,                         -- Paystack transfer recipient
  recipient_mode text check (recipient_mode in ('test', 'live')),
  updated_at timestamptz not null default now()
);

create table if not exists public.rider_withdrawals (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.riders (id),
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'requested' check (status in ('requested', 'processing', 'paid', 'rejected', 'failed')),
  reference text not null unique,              -- also the Paystack transfer reference (Paystack refuses a reused reference)
  bank_name text not null, account_number text not null, account_name text not null,
  method text check (method in ('paystack', 'manual')),
  external_reference text,                     -- Paystack transfer code or the manual bank reference
  admin_note text,
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  processed_by uuid references public.profiles (id)
);
create unique index if not exists rider_one_open_withdrawal on public.rider_withdrawals (rider_id) where status in ('requested', 'processing');

create table if not exists public.delivery_complaints (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  delivery_id uuid references public.deliveries (id),
  customer_id uuid not null references public.profiles (id),
  category text not null check (category in ('late', 'not_received', 'damaged', 'rider_conduct', 'extra_charge', 'other')),
  details text not null,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  admin_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id)
);
create index if not exists delivery_complaints_status_idx on public.delivery_complaints (status, created_at desc);

alter table public.rider_transactions enable row level security;
alter table public.rider_payout_accounts enable row level security;
alter table public.rider_withdrawals enable row level security;
alter table public.delivery_complaints enable row level security;
drop policy if exists "rider_tx_read" on public.rider_transactions;
drop policy if exists "rider_payout_read" on public.rider_payout_accounts;
drop policy if exists "rider_wd_read" on public.rider_withdrawals;
drop policy if exists "complaints_read" on public.delivery_complaints;
create policy "rider_tx_read" on public.rider_transactions for select using (
  public.is_admin() or exists (select 1 from public.riders r where r.id = rider_id and r.user_id = auth.uid()));
create policy "rider_payout_read" on public.rider_payout_accounts for select using (
  public.is_admin() or exists (select 1 from public.riders r where r.id = rider_id and r.user_id = auth.uid()));
create policy "rider_wd_read" on public.rider_withdrawals for select using (
  public.is_admin() or exists (select 1 from public.riders r where r.id = rider_id and r.user_id = auth.uid()));
create policy "complaints_read" on public.delivery_complaints for select using (customer_id = auth.uid() or public.is_admin());
revoke all on public.rider_transactions, public.rider_payout_accounts, public.rider_withdrawals, public.delivery_complaints from anon, authenticated;
grant select on public.rider_transactions, public.rider_payout_accounts, public.rider_withdrawals, public.delivery_complaints to authenticated;

-- 8. Assignment now creates the confirmation code ---------------------------------------------------------------------
create or replace function public.admin_assign_rider(p_order_id uuid, p_rider_id uuid, p_eta_minutes integer default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  r public.riders;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if o.payment_status <> 'paid' then raise exception 'order_not_paid'; end if;
  if o.status not in ('confirmed', 'processing', 'shipped') then raise exception 'order_not_ready_for_rider'; end if;
  select * into r from public.riders where id = p_rider_id;
  if not found then raise exception 'rider_not_found'; end if;
  if not r.is_active then raise exception 'rider_inactive'; end if;
  if p_eta_minutes is not null and (p_eta_minutes < 1 or p_eta_minutes > 10080) then raise exception 'invalid_eta'; end if;
  if exists (select 1 from public.deliveries where order_id = p_order_id and rider_id = p_rider_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way')) then
    raise exception 'rider_already_assigned';
  end if;
  update public.deliveries set status = 'reassigned' where order_id = p_order_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way');
  insert into public.deliveries (order_id, rider_id, assigned_by, estimated_delivery_at, confirmation_code)
  values (p_order_id, p_rider_id, auth.uid(), case when p_eta_minutes is null then null else now() + make_interval(mins => p_eta_minutes) end,
          lpad((floor(random() * 1000000))::int::text, 6, '0'))
  returning id into v_id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'rider_assigned', 'order', p_order_id, jsonb_build_object('rider_id', p_rider_id));
  return v_id;
end $$;

-- 9. Finishing a delivery records the rider's earning exactly once ---------------------------------------------------------
create or replace function public.finish_delivery(p_delivery_id uuid, p_by_admin boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  d public.deliveries;
  o public.orders;
  s public.delivery_settings;
  v_earn numeric(12,2);
begin
  select * into d from public.deliveries where id = p_delivery_id for update;
  select * into o from public.orders where id = d.order_id;
  select * into s from public.delivery_settings where id;
  update public.deliveries set status = 'delivered', delivered_at = now(), on_the_way_at = coalesce(on_the_way_at, now()),
         confirmed_by_admin = p_by_admin where id = d.id;
  update public.orders set status = 'delivered', updated_at = now() where id = d.order_id and status in ('shipped', 'processing', 'confirmed');
  -- the rider earns a share of the STANDARD fee, even when the customer got promotional free delivery (FrankMarket pays it)
  v_earn := round(o.delivery_standard_fee * s.rider_share_percent / 100, 2);
  update public.deliveries set rider_earning = v_earn where id = d.id;
  if v_earn > 0 then
    insert into public.rider_transactions (rider_id, type, amount, delivery_id, reference, note)
    values (d.rider_id, 'earning', v_earn, d.id, 'EARN-' || replace(d.id::text, '-', ''), 'Delivery of order #' || o.order_number)
    on conflict do nothing;
  end if;
end $$;
revoke all on function public.finish_delivery(uuid, boolean) from public, anon, authenticated;

-- Rider updates. "delivered" needs the customer's confirmation code. A wrong code is counted and returned as a result
-- (not an exception, so the counter is kept); after 5 wrong tries only an admin can finish the delivery.
drop function if exists public.rider_update_delivery(uuid, text, text, integer);
create or replace function public.rider_update_delivery(p_delivery_id uuid, p_action text, p_reason text default null,
                                                        p_eta_minutes integer default null, p_code text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  d public.deliveries;
  v_rider uuid;
begin
  select id into v_rider from public.riders where user_id = auth.uid() and is_active;
  if v_rider is null then raise exception 'not_a_rider'; end if;
  select * into d from public.deliveries where id = p_delivery_id and rider_id = v_rider for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if p_eta_minutes is not null and (p_eta_minutes < 1 or p_eta_minutes > 10080) then raise exception 'invalid_eta'; end if;

  if p_action = 'accept' then
    if d.status <> 'assigned' then raise exception 'invalid_delivery_change'; end if;
    update public.deliveries set status = 'accepted', accepted_at = now(),
      estimated_delivery_at = coalesce(case when p_eta_minutes is null then null else now() + make_interval(mins => p_eta_minutes) end, estimated_delivery_at)
      where id = d.id;
  elsif p_action = 'reject' then
    if d.status <> 'assigned' then raise exception 'invalid_delivery_change'; end if;
    update public.deliveries set status = 'rejected', reject_reason = nullif(left(trim(coalesce(p_reason, '')), 300), '') where id = d.id;
  elsif p_action = 'picked_up' then
    if d.status <> 'accepted' then raise exception 'invalid_delivery_change'; end if;
    update public.deliveries set status = 'picked_up', picked_up_at = now(),
      estimated_delivery_at = coalesce(case when p_eta_minutes is null then null else now() + make_interval(mins => p_eta_minutes) end, estimated_delivery_at)
      where id = d.id;
    update public.orders set status = 'shipped', updated_at = now() where id = d.order_id and status in ('confirmed', 'processing');
  elsif p_action = 'on_the_way' then
    if d.status <> 'picked_up' then raise exception 'invalid_delivery_change'; end if;
    update public.deliveries set status = 'on_the_way', on_the_way_at = now(),
      estimated_delivery_at = coalesce(case when p_eta_minutes is null then null else now() + make_interval(mins => p_eta_minutes) end, estimated_delivery_at)
      where id = d.id;
  elsif p_action = 'delivered' then
    if d.status not in ('picked_up', 'on_the_way') then raise exception 'invalid_delivery_change'; end if;
    if d.code_attempts >= 5 then return jsonb_build_object('ok', false, 'error', 'code_locked'); end if;
    if d.confirmation_code is null or coalesce(trim(p_code), '') <> d.confirmation_code then
      update public.deliveries set code_attempts = code_attempts + 1 where id = d.id;
      return jsonb_build_object('ok', false, 'error', case when d.code_attempts + 1 >= 5 then 'code_locked' else 'wrong_code' end,
                                'attempts_left', greatest(0, 4 - d.code_attempts));
    end if;
    perform public.finish_delivery(d.id, false);
  else
    raise exception 'invalid_delivery_action';
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.rider_update_delivery(uuid, text, text, integer, text) from public, anon;
grant execute on function public.rider_update_delivery(uuid, text, text, integer, text) to authenticated;

-- Admin can finish a delivery by hand (for example the customer lost the code). Recorded in the audit log.
create or replace function public.admin_complete_delivery(p_delivery_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.deliveries;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into d from public.deliveries where id = p_delivery_id for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.status not in ('picked_up', 'on_the_way') then raise exception 'invalid_delivery_change'; end if;
  perform public.finish_delivery(d.id, true);
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'delivery_completed_by_admin', 'delivery', d.id, jsonb_build_object('note', p_note));
end $$;

-- 10. Rider portal data -----------------------------------------------------------------------------------------------------
create or replace function public.rider_balance(p_rider uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from public.rider_transactions where rider_id = p_rider
$$;
revoke all on function public.rider_balance(uuid) from public, anon, authenticated;

create or replace function public.rider_earnings_summary()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rider uuid; s public.delivery_settings;
begin
  select id into v_rider from public.riders where user_id = auth.uid();
  if v_rider is null then raise exception 'not_a_rider'; end if;
  select * into s from public.delivery_settings where id;
  return jsonb_build_object(
    'balance', public.rider_balance(v_rider),
    'total_earned', (select coalesce(sum(amount), 0) from public.rider_transactions where rider_id = v_rider and type in ('earning', 'earning_reversal')),
    'completed_deliveries', (select count(*) from public.deliveries where rider_id = v_rider and status = 'delivered'),
    'min_withdrawal', s.min_withdrawal,
    'transactions', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'type', t.type, 'amount', t.amount, 'reference', t.reference, 'note', t.note, 'created_at', t.created_at) order by t.created_at desc)
                               from (select * from public.rider_transactions where rider_id = v_rider order by created_at desc limit 100) t), '[]'::jsonb),
    'withdrawals', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'status', w.status, 'reference', w.reference, 'requested_at', w.requested_at, 'processed_at', w.processed_at, 'admin_note', w.admin_note) order by w.requested_at desc)
                              from (select * from public.rider_withdrawals where rider_id = v_rider order by requested_at desc limit 50) w), '[]'::jsonb),
    'payout_account', (select jsonb_build_object('bank_name', a.bank_name, 'account_number', a.account_number, 'account_name', a.account_name, 'name_verified', a.name_verified)
                        from public.rider_payout_accounts a where a.rider_id = v_rider));
end $$;

-- Rider asks for a withdrawal. The amount is reserved immediately (a debit in the ledger), so the same money
-- can never be requested twice. Only one open request at a time.
create or replace function public.rider_request_withdrawal(p_amount numeric)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_rider public.riders;
  s public.delivery_settings;
  a public.rider_payout_accounts;
  v_id uuid := gen_random_uuid();
  v_ref text;
begin
  select * into v_rider from public.riders where user_id = auth.uid() for update;
  if not found then raise exception 'not_a_rider'; end if;
  if not v_rider.is_active then raise exception 'rider_inactive'; end if;
  select * into s from public.delivery_settings where id;
  select * into a from public.rider_payout_accounts where rider_id = v_rider.id;
  if not found then raise exception 'payout_account_required'; end if;   -- live mode only ever saves bank-verified names (the payment function enforces it)
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'invalid_amount'; end if;
  if p_amount < s.min_withdrawal then raise exception 'below_minimum_withdrawal'; end if;
  if p_amount > public.rider_balance(v_rider.id) then raise exception 'insufficient_balance'; end if;
  if exists (select 1 from public.rider_withdrawals where rider_id = v_rider.id and status in ('requested', 'processing')) then
    raise exception 'withdrawal_already_open';
  end if;
  v_ref := 'WD-' || replace(v_id::text, '-', '');
  insert into public.rider_withdrawals (id, rider_id, amount, reference, bank_name, account_number, account_name)
  values (v_id, v_rider.id, p_amount, v_ref, a.bank_name, a.account_number, a.account_name);
  insert into public.rider_transactions (rider_id, type, amount, withdrawal_id, reference, note)
  values (v_rider.id, 'withdrawal', -p_amount, v_id, 'DEBIT-' || v_ref, 'Withdrawal request');
  return v_id;
end $$;

-- Written by the payment function only (service role) after Paystack resolves the account name.
create or replace function public.save_rider_payout_account(
  p_user uuid, p_bank_code text, p_bank_name text, p_account_number text, p_account_name text, p_verified boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_rider uuid;
begin
  select id into v_rider from public.riders where user_id = p_user and is_active;
  if v_rider is null then raise exception 'not_a_rider'; end if;
  if exists (select 1 from public.rider_withdrawals where rider_id = v_rider and status in ('requested', 'processing')) then
    raise exception 'withdrawal_already_open';   -- the account cannot change while a payout is waiting
  end if;
  insert into public.rider_payout_accounts as a (rider_id, bank_code, bank_name, account_number, account_name, name_verified, recipient_code, recipient_mode, updated_at)
  values (v_rider, p_bank_code, left(p_bank_name, 100), p_account_number, left(p_account_name, 120), coalesce(p_verified, false), null, null, now())
  on conflict (rider_id) do update set bank_code = excluded.bank_code, bank_name = excluded.bank_name, account_number = excluded.account_number,
      account_name = excluded.account_name, name_verified = excluded.name_verified, recipient_code = null, recipient_mode = null, updated_at = now();
  return jsonb_build_object('rider_id', v_rider);
end $$;

-- 11. Admin: payouts ------------------------------------------------------------------------------------------------------------
create or replace function public.admin_rider_payouts()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'withdrawals', coalesce((select jsonb_agg(jsonb_build_object(
        'id', w.id, 'rider_id', w.rider_id, 'rider_name', r.full_name, 'amount', w.amount, 'status', w.status, 'reference', w.reference,
        'bank_name', w.bank_name, 'account_number', w.account_number, 'account_name', w.account_name, 'method', w.method,
        'external_reference', w.external_reference, 'admin_note', w.admin_note, 'requested_at', w.requested_at, 'processed_at', w.processed_at,
        'balance', public.rider_balance(w.rider_id)) order by w.requested_at desc)
      from (select * from public.rider_withdrawals order by requested_at desc limit 200) w join public.riders r on r.id = w.rider_id), '[]'::jsonb),
    'riders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'full_name', r.full_name, 'balance', public.rider_balance(r.id),
        'earned', (select coalesce(sum(amount), 0) from public.rider_transactions t where t.rider_id = r.id and t.type in ('earning', 'earning_reversal')),
        'paid_out', (select coalesce(sum(amount), 0) from public.rider_withdrawals w where w.rider_id = r.id and w.status = 'paid')
      ) order by r.full_name) from public.riders r), '[]'::jsonb),
    'recent_transactions', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'rider_name', r.full_name, 'type', t.type, 'amount', t.amount, 'reference', t.reference, 'note', t.note, 'created_at', t.created_at) order by t.created_at desc)
      from (select * from public.rider_transactions order by created_at desc limit 100) t join public.riders r on r.id = t.rider_id), '[]'::jsonb));
end $$;

create or replace function public.admin_reject_withdrawal(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare w public.rider_withdrawals;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into w from public.rider_withdrawals where id = p_id for update;
  if not found then raise exception 'withdrawal_not_found'; end if;
  if w.status <> 'requested' then raise exception 'withdrawal_not_open'; end if;
  update public.rider_withdrawals set status = 'rejected', admin_note = nullif(left(trim(coalesce(p_note, '')), 300), ''), processed_at = now(), processed_by = auth.uid() where id = w.id;
  insert into public.rider_transactions (rider_id, type, amount, withdrawal_id, reference, note)
  values (w.rider_id, 'withdrawal_reversal', w.amount, w.id, 'REFUND-' || w.reference, 'Withdrawal rejected')
  on conflict do nothing;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'withdrawal_rejected', 'withdrawal', w.id, jsonb_build_object('amount', w.amount));
end $$;

-- Paid outside the app (you sent the money from your own bank). Needs your bank's transaction reference.
create or replace function public.admin_mark_withdrawal_paid(p_id uuid, p_reference text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare w public.rider_withdrawals;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_reference), '') = '' then raise exception 'reference_required'; end if;
  select * into w from public.rider_withdrawals where id = p_id for update;
  if not found then raise exception 'withdrawal_not_found'; end if;
  if w.status not in ('requested') then raise exception 'withdrawal_not_open'; end if;
  update public.rider_withdrawals set status = 'paid', method = 'manual', external_reference = left(trim(p_reference), 100),
    admin_note = nullif(left(trim(coalesce(p_note, '')), 300), ''), processed_at = now(), processed_by = auth.uid() where id = w.id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'withdrawal_paid_manually', 'withdrawal', w.id, jsonb_build_object('amount', w.amount, 'reference', p_reference));
  perform public.notify((select user_id from public.riders where id = w.rider_id), 'Withdrawal paid', 'Your withdrawal of ₦' || w.amount || ' was paid.', null);
end $$;

-- Functions used only by the payment function (service role): claim a withdrawal for a Paystack transfer, then settle it.
create or replace function public.claim_withdrawal_for_transfer(p_id uuid, p_admin uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w public.rider_withdrawals; a public.rider_payout_accounts;
begin
  if not exists (select 1 from public.profiles where id = p_admin and role = 'admin') then raise exception 'forbidden'; end if;
  select * into w from public.rider_withdrawals where id = p_id for update;
  if not found then raise exception 'withdrawal_not_found'; end if;
  if w.status <> 'requested' then raise exception 'withdrawal_not_open'; end if;   -- a second click finds it already claimed
  select * into a from public.rider_payout_accounts where rider_id = w.rider_id;
  update public.rider_withdrawals set status = 'processing', method = 'paystack', processed_by = p_admin where id = w.id;
  return jsonb_build_object('id', w.id, 'reference', w.reference, 'amount', w.amount, 'amount_kobo', round(w.amount * 100)::bigint,
    'account_name', w.account_name, 'account_number', w.account_number, 'bank_code', a.bank_code, 'recipient_code', a.recipient_code, 'recipient_mode', a.recipient_mode);
end $$;

create or replace function public.save_rider_recipient(p_rider uuid, p_code text, p_mode text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.rider_payout_accounts set recipient_code = p_code, recipient_mode = p_mode where rider_id = p_rider;
end $$;

-- Settle by reference. Safe to call many times (webhook retries): a finished withdrawal is never touched again.
create or replace function public.settle_withdrawal(p_reference text, p_outcome text, p_transfer_code text, p_note text)
returns text language plpgsql security definer set search_path = public as $$
declare w public.rider_withdrawals;
begin
  select * into w from public.rider_withdrawals where reference = p_reference for update;
  if not found then return 'unknown'; end if;
  if w.status in ('paid', 'rejected', 'failed') then return 'already_' || w.status; end if;
  if p_outcome = 'success' then
    update public.rider_withdrawals set status = 'paid', external_reference = coalesce(p_transfer_code, external_reference), processed_at = now() where id = w.id;
    perform public.notify((select user_id from public.riders where id = w.rider_id), 'Withdrawal paid', 'Your withdrawal of ₦' || w.amount || ' was paid to ' || w.bank_name || '.', null);
    return 'paid';
  elsif p_outcome = 'failed' then
    update public.rider_withdrawals set status = 'failed', admin_note = left(coalesce(p_note, 'Transfer failed'), 300), processed_at = now() where id = w.id;
    insert into public.rider_transactions (rider_id, type, amount, withdrawal_id, reference, note)
    values (w.rider_id, 'withdrawal_reversal', w.amount, w.id, 'REFUND-' || w.reference, 'Transfer failed')
    on conflict do nothing;
    return 'failed';
  end if;
  return 'unchanged';
end $$;
-- A transfer that never started (Paystack refused it before sending) goes back to "requested" so the admin can retry safely.
create or replace function public.release_withdrawal_claim(p_reference text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.rider_withdrawals set status = 'requested', method = null, processed_by = null where reference = p_reference and status = 'processing';
end $$;
revoke all on function public.claim_withdrawal_for_transfer(uuid, uuid), public.save_rider_recipient(uuid, text, text),
  public.settle_withdrawal(text, text, text, text), public.release_withdrawal_claim(text), public.save_rider_payout_account(uuid, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_withdrawal_for_transfer(uuid, uuid), public.save_rider_recipient(uuid, text, text),
  public.settle_withdrawal(text, text, text, text), public.release_withdrawal_claim(text), public.save_rider_payout_account(uuid, text, text, text, text, boolean)
  to service_role;

-- 12. Complaints -----------------------------------------------------------------------------------------------------------------------
create or replace function public.customer_file_complaint(p_order_id uuid, p_category text, p_details text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_del uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.orders where id = p_order_id and customer_id = auth.uid()) then raise exception 'order_not_found'; end if;
  if coalesce(trim(p_details), '') = '' then raise exception 'details_required'; end if;
  if exists (select 1 from public.delivery_complaints where order_id = p_order_id and customer_id = auth.uid() and status = 'open') then raise exception 'complaint_already_open'; end if;
  select id into v_del from public.deliveries where order_id = p_order_id order by created_at desc limit 1;
  insert into public.delivery_complaints (order_id, delivery_id, customer_id, category, details)
  values (p_order_id, v_del, auth.uid(), p_category, left(trim(p_details), 1000)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_complaints()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'order_number', o.order_number, 'category', c.category, 'details', c.details, 'status', c.status, 'admin_note', c.admin_note,
      'created_at', c.created_at, 'customer_name', o.delivery_name, 'customer_phone', o.delivery_phone, 'delivery_id', c.delivery_id,
      'rider_name', r.full_name, 'delivery_fee', o.delivery_fee, 'earning', d.rider_earning,
      'earning_reversed', exists (select 1 from public.rider_transactions t where t.delivery_id = c.delivery_id and t.type = 'earning_reversal')
    ) order by (c.status = 'open') desc, c.created_at desc)
    from (select * from public.delivery_complaints order by created_at desc limit 200) c
    join public.orders o on o.id = c.order_id
    left join public.deliveries d on d.id = c.delivery_id
    left join public.riders r on r.id = d.rider_id), '[]'::jsonb);
end $$;

create or replace function public.admin_resolve_complaint(p_id uuid, p_status text, p_note text, p_reverse_earning boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
declare c public.delivery_complaints; d public.deliveries;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_status not in ('resolved', 'dismissed') then raise exception 'invalid_status'; end if;
  select * into c from public.delivery_complaints where id = p_id for update;
  if not found then raise exception 'complaint_not_found'; end if;
  if c.status <> 'open' then raise exception 'complaint_not_open'; end if;
  if p_reverse_earning then
    select * into d from public.deliveries where id = c.delivery_id;
    if d.id is not null and d.rider_earning is not null and d.rider_earning > 0 then
      insert into public.rider_transactions (rider_id, type, amount, delivery_id, reference, note)
      values (d.rider_id, 'earning_reversal', -d.rider_earning, d.id, 'REV-' || replace(d.id::text, '-', ''), 'Reversed after complaint')
      on conflict do nothing;   -- a delivery can only be reversed once
    end if;
  end if;
  update public.delivery_complaints set status = p_status, admin_note = nullif(left(trim(coalesce(p_note, '')), 500), ''), resolved_at = now(), resolved_by = auth.uid() where id = c.id;
  perform public.notify(c.customer_id, 'Your delivery complaint was reviewed', coalesce(nullif(left(trim(coalesce(p_note, '')), 200), ''), 'FrankMarket has reviewed your complaint.'), c.order_id);
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'complaint_' || p_status, 'complaint', c.id, jsonb_build_object('reversed_earning', p_reverse_earning));
end $$;

-- 13. order_delivery_info now also returns the confirmation code, to the CUSTOMER only ----------------------------------------------------
create or replace function public.order_delivery_info(p_order_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', d.order_id, 'status', d.status, 'estimated_delivery_at', d.estimated_delivery_at,
      'accepted_at', d.accepted_at, 'picked_up_at', d.picked_up_at, 'on_the_way_at', d.on_the_way_at, 'delivered_at', d.delivered_at,
      'rider_name',      case when d.status in ('accepted', 'picked_up', 'on_the_way', 'delivered') then r.full_name end,
      'rider_phone',     case when d.status in ('accepted', 'picked_up', 'on_the_way', 'delivered') then r.phone end,
      'rider_whatsapp',  case when d.status in ('accepted', 'picked_up', 'on_the_way', 'delivered') then r.whatsapp_number end,
      'rider_photo_path',case when d.status in ('accepted', 'picked_up', 'on_the_way', 'delivered') then r.photo_path end,
      'confirmation_code', case when o.customer_id = auth.uid() and d.status in ('accepted', 'picked_up', 'on_the_way') then d.confirmation_code end,
      'code_locked', d.code_attempts >= 5 and d.status in ('picked_up', 'on_the_way')
    ))
    from public.deliveries d
    join public.orders o on o.id = d.order_id
    join public.riders r on r.id = d.rider_id
    where d.order_id = any (p_order_ids)
      and d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered')
      and (o.customer_id = auth.uid() or public.is_admin()
           or exists (select 1 from public.sellers s where s.id = o.seller_id and s.owner_id = auth.uid()))
  ), '[]'::jsonb);
end $$;

-- 14. Riders overview (admin) now includes balance and verification ---------------------------------------------------------------------------
create or replace function public.admin_riders_overview()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'user_id', r.user_id, 'full_name', r.full_name, 'phone', r.phone, 'whatsapp_number', r.whatsapp_number,
      'vehicle', r.vehicle, 'plate_number', r.plate_number, 'photo_path', r.photo_path, 'is_active', r.is_active, 'email', p.email,
      'verified_at', r.verified_at, 'suspended_reason', r.suspended_reason,
      'balance', public.rider_balance(r.id),
      'active_deliveries', (select count(*) from public.deliveries d where d.rider_id = r.id and d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way')),
      'completed_deliveries', (select count(*) from public.deliveries d where d.rider_id = r.id and d.status = 'delivered')
    ) order by r.full_name)
    from public.riders r join public.profiles p on p.id = r.user_id), '[]'::jsonb);
end $$;

-- 15. rider_deliveries: add the fee info a rider needs (their own earning, never a charge to collect) -----------------------------------------
create or replace function public.rider_deliveries()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rider uuid; s public.delivery_settings;
begin
  select id into v_rider from public.riders where user_id = auth.uid() and is_active;
  if v_rider is null then raise exception 'not_a_rider'; end if;
  select * into s from public.delivery_settings where id;
  return coalesce((
    select jsonb_agg(x order by (x->>'assigned_at') desc) from (
      select jsonb_build_object(
        'delivery_id', d.id, 'status', d.status, 'assigned_at', d.assigned_at, 'accepted_at', d.accepted_at,
        'picked_up_at', d.picked_up_at, 'delivered_at', d.delivered_at, 'estimated_delivery_at', d.estimated_delivery_at,
        'order_number', o.order_number, 'total', o.total, 'currency', o.currency, 'order_status', o.status,
        'payment_status', o.payment_status,
        'your_earning', coalesce(d.rider_earning, round(o.delivery_standard_fee * s.rider_share_percent / 100, 2)),
        'customer_name',   case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then o.delivery_name end,
        'customer_phone',  case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then o.delivery_phone end,
        'customer_address',case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then o.delivery_address end,
        'note',            case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way') then o.note end,
        'shop_name', s2.shop_name,
        'pickup_address', case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then nullif(concat_ws(', ', s2.address_line, s2.city, s2.state), '') end,
        'shop_whatsapp', case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way') then s2.whatsapp_number end,
        'code_locked', d.code_attempts >= 5,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.product_name, 'quantity', i.quantity)), '[]'::jsonb) from public.order_items i where i.order_id = o.id)
      ) as x
      from public.deliveries d join public.orders o on o.id = d.order_id join public.sellers s2 on s2.id = o.seller_id
      where d.rider_id = v_rider
    ) q), '[]'::jsonb);
end $$;

-- 16. Permissions ------------------------------------------------------------------------------------------------------------------------------------
revoke all on function
  public.admin_save_delivery_settings(numeric, numeric, numeric, boolean, boolean, numeric, timestamptz, text, numeric, numeric),
  public.admin_save_delivery_rate(uuid, text, text, text, numeric, numeric, boolean), public.admin_delete_delivery_rate(uuid),
  public.apply_as_rider(text, text, text, text, text, text, text, text, text), public.admin_decide_rider_application(uuid, boolean, text),
  public.admin_suspend_rider(uuid, text), public.admin_reinstate_rider(uuid),
  public.rider_update_profile(text, text, text, text, text), public.admin_complete_delivery(uuid, text),
  public.rider_earnings_summary(), public.rider_request_withdrawal(numeric), public.admin_rider_payouts(),
  public.admin_reject_withdrawal(uuid, text), public.admin_mark_withdrawal_paid(uuid, text, text),
  public.customer_file_complaint(uuid, text, text), public.admin_complaints(), public.admin_resolve_complaint(uuid, text, text, boolean),
  public.order_delivery_info(uuid[]), public.admin_riders_overview(), public.rider_deliveries(), public.admin_assign_rider(uuid, uuid, integer)
from public, anon;
grant execute on function
  public.admin_save_delivery_settings(numeric, numeric, numeric, boolean, boolean, numeric, timestamptz, text, numeric, numeric),
  public.admin_save_delivery_rate(uuid, text, text, text, numeric, numeric, boolean), public.admin_delete_delivery_rate(uuid),
  public.apply_as_rider(text, text, text, text, text, text, text, text, text), public.admin_decide_rider_application(uuid, boolean, text),
  public.admin_suspend_rider(uuid, text), public.admin_reinstate_rider(uuid),
  public.rider_update_profile(text, text, text, text, text), public.admin_complete_delivery(uuid, text),
  public.rider_earnings_summary(), public.rider_request_withdrawal(numeric), public.admin_rider_payouts(),
  public.admin_reject_withdrawal(uuid, text), public.admin_mark_withdrawal_paid(uuid, text, text),
  public.customer_file_complaint(uuid, text, text), public.admin_complaints(), public.admin_resolve_complaint(uuid, text, text, boolean),
  public.order_delivery_info(uuid[]), public.admin_riders_overview(), public.rider_deliveries(), public.admin_assign_rider(uuid, uuid, integer)
to authenticated;

-- 17. Storage: riders upload their own photo (public) and identity document (private) -----------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rider-docs', 'rider-docs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "rider_docs_owner_insert" on storage.objects;
drop policy if exists "rider_docs_read" on storage.objects;
drop policy if exists "rider_photos_owner_insert" on storage.objects;
create policy "rider_docs_owner_insert" on storage.objects for insert with check (bucket_id = 'rider-docs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "rider_docs_read" on storage.objects for select using (bucket_id = 'rider-docs' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy "rider_photos_owner_insert" on storage.objects for insert with check (bucket_id = 'rider-photos' and (storage.foldername(name))[1] = auth.uid()::text);
