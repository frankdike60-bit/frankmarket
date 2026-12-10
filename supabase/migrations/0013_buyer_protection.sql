-- 0013: Buyer Protection fee.
-- A fee charged to the buyer on every order. It is paid together with the products and delivery in ONE Paystack payment,
-- it belongs to BlitzMarket (it is never part of the seller's share and never part of the commission base),
-- and it is not refunded (it covers protection costs). The admin sets it: a percentage of the products, a flat amount, or both.
-- Both start at 0, so nothing is charged until the admin sets a value on the Pricing page. Safe to run more than once. Run 0012 first.

alter table public.platform_settings add column if not exists buyer_protection_percent numeric(5,2) not null default 0 check (buyer_protection_percent >= 0 and buyer_protection_percent <= 20);
alter table public.platform_settings add column if not exists buyer_protection_flat numeric(12,2) not null default 0 check (buyer_protection_flat >= 0);
alter table public.orders add column if not exists buyer_protection_fee numeric(12,2) not null default 0 check (buyer_protection_fee >= 0);

-- The ONLY place the fee is calculated.
create or replace function public.buyer_protection_for(p_products numeric)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(round(s.buyer_protection_flat + coalesce(p_products, 0) * s.buyer_protection_percent / 100, 2), 0)
    from public.platform_settings s where s.id
$$;
revoke all on function public.buyer_protection_for(numeric) from public, anon;
grant execute on function public.buyer_protection_for(numeric) to authenticated;

-- Commission is on the products only; the protection fee is added to the order total and stays with BlitzMarket.
create or replace function public.apply_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_rate numeric := coalesce((select commission_rate from public.platform_settings where id), 0.05);
  v_products numeric := new.total - coalesce(new.delivery_fee, 0);   -- place_order inserts products + delivery
  v_prot numeric := public.buyer_protection_for(new.total - coalesce(new.delivery_fee, 0));
begin
  new.commission_rate := v_rate;
  new.commission_amount := round(v_products * v_rate, 2);
  new.seller_payout := v_products - new.commission_amount;
  new.buyer_protection_fee := v_prot;
  new.total := new.total + v_prot;
  return new;
end;
$$;

create or replace function public.lock_commission()
returns trigger language plpgsql as $$
begin
  if new.commission_rate is distinct from old.commission_rate or new.commission_amount is distinct from old.commission_amount
     or new.seller_payout is distinct from old.seller_payout or new.total is distinct from old.total
     or new.delivery_fee is distinct from old.delivery_fee or new.delivery_standard_fee is distinct from old.delivery_standard_fee
     or new.buyer_protection_fee is distinct from old.buyer_protection_fee then
    raise exception 'commission_locked';
  end if;
  return new;
end;
$$;

create or replace function public.admin_set_buyer_protection(p_percent numeric, p_flat numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_percent is null or p_percent < 0 or p_percent > 20 then raise exception 'invalid_protection'; end if;
  if p_flat is null or p_flat < 0 or p_flat > 100000 then raise exception 'invalid_protection'; end if;
  update public.platform_settings set buyer_protection_percent = round(p_percent, 2), buyer_protection_flat = round(p_flat, 2), updated_at = now() where id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'buyer_protection_changed', 'settings', null, jsonb_build_object('percent', p_percent, 'flat', p_flat));
end $$;
revoke all on function public.admin_set_buyer_protection(numeric, numeric) from public, anon;
grant execute on function public.admin_set_buyer_protection(numeric, numeric) to authenticated;

-- The checkout quote now includes the protection fee per shop.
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
  v_prot numeric := 0;
  v_p numeric;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  for v_row in
    select p.seller_id, sl.shop_name, sum(p.price * c.quantity) as subtotal
      from public.cart_items c join public.products p on p.id = c.product_id join public.sellers sl on sl.id = p.seller_id
     where c.customer_id = v_uid group by p.seller_id, sl.shop_name order by sl.shop_name
  loop
    v_q := public.compute_delivery_fee(v_row.seller_id, p_state, p_city, v_row.subtotal);
    v_p := public.buyer_protection_for(v_row.subtotal);
    v_lines := v_lines || jsonb_build_array(v_q || jsonb_build_object('seller_id', v_row.seller_id, 'shop_name', v_row.shop_name, 'subtotal', v_row.subtotal, 'protection', v_p));
    v_prot := v_prot + v_p;
    v_sub := v_sub + v_row.subtotal;
    v_fee := v_fee + (v_q->>'fee')::numeric;
  end loop;
  return jsonb_build_object('shops', v_lines, 'subtotal', v_sub, 'delivery_total', v_fee, 'protection_total', v_prot, 'total', v_sub + v_fee + v_prot);
end $$;
revoke all on function public.quote_delivery(text, text) from public, anon;
grant execute on function public.quote_delivery(text, text) to authenticated;

-- place_order returns the real saved total (products + delivery + protection).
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
  v_order_total numeric(12,2);
  v_protection numeric(12,2);
  v_currency text;
  v_currencies integer;
  v_q jsonb;
  v_fee numeric;
  v_result jsonb := '[]'::jsonb;
  v_state text := nullif(left(trim(coalesce(p_delivery_state, '')), 60), '');
  v_city text := nullif(left(trim(coalesce(p_delivery_city, '')), 80), '');
  v_method text := case when p_payment_method = 'transfer' then 'card' else p_payment_method end;   -- both card and bank transfer are Paystack payments
  v_channel text := case when p_payment_method = 'transfer' then 'transfer' else 'card' end;
begin
  if exists (select 1 from public.profiles where id = v_uid and is_blocked) then raise exception 'account_blocked'; end if;
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if coalesce(trim(p_delivery_name), '') = '' or coalesce(trim(p_delivery_phone), '') = ''
     or coalesce(trim(p_delivery_address), '') = '' then
    raise exception 'delivery_details_required';
  end if;
  if p_payment_method not in ('card', 'transfer', 'bank_transfer') then raise exception 'invalid_payment_method'; end if;
  -- the old "pay the seller by hand, seller ticks paid" flow is unverified; it stays off unless the owner switches it on in the database
  if p_payment_method = 'bank_transfer' and not coalesce((select allow_manual_bank_transfer from public.platform_settings where id), false) then
    raise exception 'invalid_payment_method';
  end if;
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
                               delivery_state, delivery_city, delivery_fee, delivery_standard_fee, delivery_free, delivery_distance_km, pay_channel)
    values (v_uid, v_seller.seller_id, v_total + v_fee, v_currency, left(trim(p_delivery_name), 100),
            left(trim(p_delivery_phone), 30), left(trim(p_delivery_address), 400),
            nullif(left(trim(coalesce(p_note, '')), 500), ''), p_placed_via, v_method,
            v_state, v_city, v_fee, (v_q->>'standard_fee')::numeric, (v_q->>'free')::boolean, nullif(v_q->>'distance_km', '')::numeric, v_channel)
    returning id, order_number, total, buyer_protection_fee into v_order_id, v_order_number, v_order_total, v_protection;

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
      'buyer_protection_fee', v_protection,
      'total', v_order_total,
      'currency', v_currency,
      'payment_method', v_method,
      'pay_channel', v_channel,
      'items', (select jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity,
                                                     'unit_price', oi.unit_price) order by oi.product_name)
                  from public.order_items oi where oi.order_id = v_order_id)));
  end loop;

  delete from public.cart_items where customer_id = v_uid;
  return v_result;
end;
$$;
grant execute on function public.place_order(text, text, text, text, text, text, text, text) to authenticated;

-- Finance report: protection is its own line and part of what BlitzMarket keeps.
create or replace function public.admin_finance_summary()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select jsonb_build_object(
    'paid_orders', count(*),
    'customers_paid', coalesce(sum(total), 0),
    'products_value', coalesce(sum(total - delivery_fee - buyer_protection_fee), 0),
    'buyer_protection', coalesce(sum(buyer_protection_fee), 0),
    'delivery_collected', coalesce(sum(delivery_fee), 0),
    'commission', coalesce(sum(commission_amount), 0),
    'seller_payouts', coalesce(sum(seller_payout), 0),
    'free_delivery_cost', coalesce(sum(delivery_standard_fee) filter (where delivery_free), 0),
    'refunded_orders', (select count(*) from public.orders where payment_status = 'refunded'))
   into v from public.orders where payment_status = 'paid' and status <> 'cancelled';
  return v || jsonb_build_object(
    'rider_earned', (select coalesce(sum(amount), 0) from public.rider_transactions where type in ('earning', 'earning_reversal')),
    'rider_paid_out', (select coalesce(sum(amount), 0) from public.rider_withdrawals where status = 'paid'),
    'rider_owed', (select coalesce(sum(amount), 0) from public.rider_transactions),
    'withdrawals_waiting', (select coalesce(sum(amount), 0) from public.rider_withdrawals where status in ('requested', 'processing')),
    'commission_rate', (select commission_rate from public.platform_settings where id),
    'unpaid_open_orders', (select count(*) from public.orders where payment_status = 'unpaid' and status = 'pending'));
end $$;

create or replace function public.admin_finance_orders(p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(x order by x->>'paid_at' desc) from (
    select jsonb_build_object('order_id', o.id, 'order_number', o.order_number, 'status', o.status, 'paid_at', o.paid_at, 'reference', o.payment_reference,
      'channel', o.pay_channel, 'shop', s.shop_name, 'total', o.total, 'products', o.total - o.delivery_fee - o.buyer_protection_fee, 'protection', o.buyer_protection_fee, 'delivery_fee', o.delivery_fee,
      'delivery_free', o.delivery_free, 'commission', o.commission_amount, 'seller_payout', o.seller_payout,
      'rider_earning', (select coalesce(sum(t.amount), 0) from public.rider_transactions t join public.deliveries d on d.id = t.delivery_id where d.order_id = o.id),
      'platform_net', o.commission_amount + o.delivery_fee + o.buyer_protection_fee - (select coalesce(sum(t.amount), 0) from public.rider_transactions t join public.deliveries d on d.id = t.delivery_id where d.order_id = o.id)) as x
    from public.orders o join public.sellers s on s.id = o.seller_id
    where o.payment_status in ('paid', 'refunded') order by o.paid_at desc nulls last limit greatest(least(p_limit, 500), 1)) q), '[]'::jsonb);
end $$;
revoke all on function public.admin_finance_summary(), public.admin_finance_orders(integer) from public, anon;
grant execute on function public.admin_finance_summary(), public.admin_finance_orders(integer) to authenticated;
