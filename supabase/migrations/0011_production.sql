-- =====================================================================
-- 0011: Production hardening.
--  * Bank transfer AND card are both real Paystack payments (verified by the server) for every order, delivery fee included.
--  * Unpaid orders expire; customers can be blocked; commission is editable by the admin; real finance reports.
-- Safe to run more than once. Run 0010 first.
-- =====================================================================
alter table public.platform_settings add column if not exists allow_manual_bank_transfer boolean not null default false;
alter table public.orders add column if not exists pay_channel text not null default 'card';
alter table public.orders drop constraint if exists orders_pay_channel_check;
alter table public.orders add constraint orders_pay_channel_check check (pay_channel in ('card', 'transfer'));
alter table public.profiles add column if not exists is_blocked boolean not null default false;
alter table public.profiles add column if not exists blocked_reason text;

create or replace function public.guard_profile_update()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then raise exception 'role_change_forbidden'; end if;
    if new.is_blocked is distinct from old.is_blocked or new.blocked_reason is distinct from old.blocked_reason then raise exception 'role_change_forbidden'; end if;
    new.email := old.email;
  end if;
  if new.id is distinct from old.id then raise exception 'id_change_forbidden'; end if;
  new.updated_at := now();
  return new;
end;
$$;

-- place_order: the customer chooses 'card' or 'transfer' (Paystack bank transfer). Both are paid only through Paystack.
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
revoke all on function public.place_order(text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, text, text) to authenticated;

-- Payment options: both need the seller's Paystack subaccount (the seller is paid through the split).
create or replace function public.cart_payment_options()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'card', not exists (
      select 1 from public.cart_items ci join public.products p on p.id = ci.product_id
        left join public.seller_payout_accounts a on a.seller_id = p.seller_id
       where ci.customer_id = auth.uid() and a.subaccount_code is null),
    'bank_transfer', not exists (
      select 1 from public.cart_items ci join public.products p on p.id = ci.product_id
        left join public.seller_payout_accounts a on a.seller_id = p.seller_id
       where ci.customer_id = auth.uid() and a.seller_id is null),
    'transfer', not exists (
      select 1 from public.cart_items ci join public.products p on p.id = ci.product_id
        left join public.seller_payout_accounts a on a.seller_id = p.seller_id
       where ci.customer_id = auth.uid() and a.subaccount_code is null));
$$;
revoke all on function public.cart_payment_options() from public, anon;
grant execute on function public.cart_payment_options() to authenticated;

-- Unpaid Paystack orders do not hold stock forever. An order is cancelled only if nothing was paid for it and no payment
-- was started in the last 3 hours (so a customer in the middle of a bank transfer is never cancelled under them).
create or replace function public.expire_unpaid_orders(p_hours integer default 24)
returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in
    select o.id from public.orders o
     where o.status = 'pending' and o.payment_status = 'unpaid' and o.payment_method = 'card'
       and o.created_at < now() - make_interval(hours => greatest(p_hours, 1))
       and not exists (select 1 from public.payment_orders po join public.payments p on p.id = po.payment_id
                        where po.order_id = o.id and (p.status = 'success' or p.created_at > now() - interval '3 hours'))
     for update of o skip locked
  loop
    perform public.restock_order(r.id);
    update public.orders set status = 'cancelled', updated_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.expire_unpaid_orders(integer) from public, anon, authenticated;
grant execute on function public.expire_unpaid_orders(integer) to service_role;
create or replace function public.admin_expire_unpaid_orders(p_hours integer default 24)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return public.expire_unpaid_orders(p_hours);
end $$;
revoke all on function public.admin_expire_unpaid_orders(integer) from public, anon;
grant execute on function public.admin_expire_unpaid_orders(integer) to authenticated;

-- Commission rate (new orders only; old orders keep their rate).
create or replace function public.admin_set_commission(p_rate numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_rate is null or p_rate < 0 or p_rate > 0.5 then raise exception 'invalid_commission'; end if;
  update public.platform_settings set commission_rate = round(p_rate, 4), updated_at = now() where id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'commission_changed', 'settings', null, jsonb_build_object('rate', p_rate));
end $$;
revoke all on function public.admin_set_commission(numeric) from public, anon;
grant execute on function public.admin_set_commission(numeric) to authenticated;

-- Block / unblock a customer or seller account from ordering (admins cannot be blocked).
create or replace function public.admin_set_user_blocked(p_user uuid, p_blocked boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if exists (select 1 from public.profiles where id = p_user and role = 'admin') then raise exception 'cannot_block_admin'; end if;
  update public.profiles set is_blocked = p_blocked, blocked_reason = case when p_blocked then nullif(left(trim(coalesce(p_reason, '')), 300), '') end where id = p_user;
  if not found then raise exception 'user_not_found'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_blocked then 'user_blocked' else 'user_unblocked' end, 'user', p_user, jsonb_build_object('reason', p_reason));
end $$;
revoke all on function public.admin_set_user_blocked(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_user_blocked(uuid, boolean, text) to authenticated;

-- Real money report. Only PAID orders count. Every number can be traced to the orders / ledger rows below it.
create or replace function public.admin_finance_summary()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select jsonb_build_object(
    'paid_orders', count(*),
    'customers_paid', coalesce(sum(total), 0),
    'products_value', coalesce(sum(total - delivery_fee), 0),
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
      'channel', o.pay_channel, 'shop', s.shop_name, 'total', o.total, 'products', o.total - o.delivery_fee, 'delivery_fee', o.delivery_fee,
      'delivery_free', o.delivery_free, 'commission', o.commission_amount, 'seller_payout', o.seller_payout,
      'rider_earning', (select coalesce(sum(t.amount), 0) from public.rider_transactions t join public.deliveries d on d.id = t.delivery_id where d.order_id = o.id),
      'platform_net', o.commission_amount + o.delivery_fee - (select coalesce(sum(t.amount), 0) from public.rider_transactions t join public.deliveries d on d.id = t.delivery_id where d.order_id = o.id)) as x
    from public.orders o join public.sellers s on s.id = o.seller_id
    where o.payment_status in ('paid', 'refunded') order by o.paid_at desc nulls last limit greatest(least(p_limit, 500), 1)) q), '[]'::jsonb);
end $$;
revoke all on function public.admin_finance_summary(), public.admin_finance_orders(integer) from public, anon;
grant execute on function public.admin_finance_summary(), public.admin_finance_orders(integer) to authenticated;
