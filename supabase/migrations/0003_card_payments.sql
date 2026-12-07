-- =====================================================================
-- 0003: Card payments (Paystack)
-- Money is only ever marked as received by the server-side payment function after Paystack itself
-- confirms the transaction (right amount, right currency). Browsers can never mark an order paid.
-- =====================================================================

-- 1. Orders may now be paid by card.
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders
  add constraint orders_payment_method_check check (payment_method in ('pay_on_delivery', 'bank_transfer', 'card'));

-- 2. Payment records. One payment can cover several orders (one checkout = one order per seller).
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  customer_id uuid not null references public.profiles (id),
  amount_kobo bigint not null check (amount_kobo > 0),
  currency text not null default 'NGN',
  gateway text not null default 'paystack',
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists payments_customer_idx on public.payments (customer_id);

create table if not exists public.payment_orders (
  payment_id uuid not null references public.payments (id) on delete cascade,
  order_id uuid not null references public.orders (id),
  amount_kobo bigint not null check (amount_kobo > 0),
  primary key (payment_id, order_id)
);
create index if not exists payment_orders_order_idx on public.payment_orders (order_id);

alter table public.payments enable row level security;
alter table public.payment_orders enable row level security;
drop policy if exists "payments_read" on public.payments;
create policy "payments_read" on public.payments for select using (customer_id = auth.uid() or public.is_admin());
drop policy if exists "payment_orders_read" on public.payment_orders;
create policy "payment_orders_read" on public.payment_orders for select using (
  public.is_admin() or exists (select 1 from public.payments p where p.id = payment_id and p.customer_id = auth.uid()));
-- No insert/update/delete policies: clients can never write payment records.
revoke insert, update, delete on public.payments, public.payment_orders from anon, authenticated;

-- 3. place_order now accepts payment method 'card' (everything else is unchanged).
create or replace function public.place_order(
  p_delivery_name text,
  p_delivery_phone text,
  p_delivery_address text,
  p_note text default null,
  p_payment_method text default 'pay_on_delivery',
  p_placed_via text default 'web')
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
  v_result jsonb := '[]'::jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if coalesce(trim(p_delivery_name), '') = '' or coalesce(trim(p_delivery_phone), '') = ''
     or coalesce(trim(p_delivery_address), '') = '' then
    raise exception 'delivery_details_required';
  end if;
  if p_payment_method not in ('pay_on_delivery', 'bank_transfer', 'card') then raise exception 'invalid_payment_method'; end if;
  if p_placed_via not in ('web', 'whatsapp') then raise exception 'invalid_channel'; end if;
  if not exists (select 1 from public.cart_items where customer_id = v_uid) then raise exception 'cart_empty'; end if;

  -- Validate every cart line against the live catalogue (prices and stock come from the database only).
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

  -- One order per seller.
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

    insert into public.orders (customer_id, seller_id, total, currency, delivery_name, delivery_phone,
                               delivery_address, note, placed_via, payment_method)
    values (v_uid, v_seller.seller_id, v_total, v_currency, left(trim(p_delivery_name), 100),
            left(trim(p_delivery_phone), 30), left(trim(p_delivery_address), 400),
            nullif(left(trim(coalesce(p_note, '')), 500), ''), p_placed_via, p_payment_method)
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
      'total', v_total,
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

-- 4. Server-side functions used ONLY by the payment edge function (service role). Nobody else can run them.
create or replace function public.create_card_payment(p_customer uuid, p_order_ids uuid[], p_reference text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[] := (select array_agg(distinct x) from unnest(p_order_ids) x);
  v_found integer;
  v_amount bigint;
  v_pid uuid;
begin
  if p_customer is null or v_ids is null or array_length(v_ids, 1) is null then raise exception 'no_orders'; end if;
  if coalesce(p_reference, '') !~ '^FM-[A-Za-z0-9-]{8,60}$' then raise exception 'bad_reference'; end if;

  select count(*), sum(round(o.total * 100))::bigint into v_found, v_amount
    from public.orders o
   where o.id = any (v_ids) and o.customer_id = p_customer and o.payment_method = 'card'
     and o.payment_status = 'unpaid' and o.status = 'pending' and o.currency = 'NGN';
  if v_found <> array_length(v_ids, 1) then raise exception 'orders_not_payable'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'orders_not_payable'; end if;

  insert into public.payments (reference, customer_id, amount_kobo, currency)
  values (p_reference, p_customer, v_amount, 'NGN') returning id into v_pid;
  insert into public.payment_orders (payment_id, order_id, amount_kobo)
  select v_pid, o.id, round(o.total * 100)::bigint from public.orders o where o.id = any (v_ids);

  return jsonb_build_object('payment_id', v_pid, 'amount_kobo', v_amount, 'reference', p_reference);
end;
$$;

-- Called only after Paystack has confirmed the transaction. Safe to call many times (verify page + webhook).
create or replace function public.confirm_card_payment(p_reference text, p_amount_kobo bigint, p_currency text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
  v_updated integer;
  v_cancelled integer;
begin
  select * into v_pay from public.payments where reference = p_reference for update;
  if not found then raise exception 'payment_not_found'; end if;
  if v_pay.status = 'success' then
    return jsonb_build_object('status', 'success', 'already_confirmed', true, 'payment_id', v_pay.id);
  end if;
  if p_amount_kobo is distinct from v_pay.amount_kobo or upper(coalesce(p_currency, '')) <> v_pay.currency then
    raise exception 'amount_mismatch';
  end if;

  update public.payments set status = 'success', paid_at = now() where id = v_pay.id;
  update public.orders o set payment_status = 'paid', payment_reference = v_pay.reference,
         paid_at = now(), updated_at = now()
   where o.id in (select order_id from public.payment_orders where payment_id = v_pay.id)
     and o.payment_status <> 'paid';
  get diagnostics v_updated = row_count;
  select count(*) into v_cancelled from public.orders o
   where o.id in (select order_id from public.payment_orders where payment_id = v_pay.id) and o.status = 'cancelled';
  return jsonb_build_object('status', 'success', 'already_confirmed', false, 'payment_id', v_pay.id,
                            'orders_marked_paid', v_updated, 'cancelled_orders_needing_refund', v_cancelled);
end;
$$;

create or replace function public.fail_card_payment(p_reference text)
returns void
language sql security definer set search_path = public as $$
  update public.payments set status = 'failed' where reference = p_reference and status = 'pending';
$$;

-- Which orders belong to a payment reference (used by the verify page to show the result).
create or replace function public.payment_summary(p_reference text, p_customer uuid)
returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object('status', p.status, 'amount_kobo', p.amount_kobo,
           'orders', coalesce((select jsonb_agg(jsonb_build_object('order_number', o.order_number, 'payment_status', o.payment_status)
                                                 order by o.order_number)
                                 from public.payment_orders po join public.orders o on o.id = po.order_id
                                where po.payment_id = p.id), '[]'::jsonb))
    from public.payments p where p.reference = p_reference and p.customer_id = p_customer;
$$;

revoke execute on function
  public.create_card_payment(uuid, uuid[], text),
  public.confirm_card_payment(text, bigint, text),
  public.fail_card_payment(text),
  public.payment_summary(text, uuid)
from public, anon, authenticated;
grant execute on function
  public.create_card_payment(uuid, uuid[], text),
  public.confirm_card_payment(text, bigint, text),
  public.fail_card_payment(text),
  public.payment_summary(text, uuid)
to service_role;

-- 5. Customers cannot cancel an order they already paid for by card (a refund must be handled by the seller/admin).
create or replace function public.cancel_my_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_order public.orders;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id and customer_id = auth.uid() for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status <> 'pending' then raise exception 'order_not_cancellable'; end if;
  if v_order.payment_status = 'paid' then raise exception 'paid_order_contact_seller'; end if;
  perform public.restock_order(p_order_id);
  update public.orders set status = 'cancelled', updated_at = now() where id = p_order_id;
end;
$$;

-- 6. Sellers/admins cannot hand-mark a card order as paid/unpaid (only the payment function does that).
--    After a real refund they may mark a paid card order as 'refunded'.
create or replace function public.set_order_payment(p_order_id uuid, p_status public.payment_status, p_reference text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_order public.orders;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not (public.is_admin() or exists (select 1 from public.sellers s where s.id = v_order.seller_id and s.owner_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  if v_order.payment_method = 'card' then
    if not (p_status = 'refunded' and v_order.payment_status = 'paid') then
      raise exception 'card_payments_are_automatic';
    end if;
  end if;
  update public.orders set
    payment_status = p_status,
    payment_reference = case when v_order.payment_method = 'card' then v_order.payment_reference
                             else nullif(left(trim(coalesce(p_reference, '')), 100), '') end,
    paid_at = case when p_status = 'paid' then now() when v_order.payment_method = 'card' then v_order.paid_at else null end,
    updated_at = now()
  where id = p_order_id;
end;
$$;
