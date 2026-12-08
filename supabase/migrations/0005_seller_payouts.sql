-- =====================================================================
-- 0005: Seller payout accounts + automatic split of card payments
-- Each seller saves their OWN bank account. For card payments, Paystack sends the seller's share
-- (order total minus FrankMarket's commission) straight to the seller's account and keeps the commission
-- in the FrankMarket Paystack account. Accounts are created by the payment function only (service role).
-- =====================================================================
create table if not exists public.seller_payout_accounts (
  seller_id uuid primary key references public.sellers (id) on delete cascade,
  bank_code text not null,
  bank_name text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  account_name text not null,
  name_verified boolean not null default false,
  subaccount_code text,
  subaccount_mode text check (subaccount_mode in ('test', 'live')),
  updated_at timestamptz not null default now()
);
alter table public.seller_payout_accounts enable row level security;
drop policy if exists "payout_read" on public.seller_payout_accounts;
create policy "payout_read" on public.seller_payout_accounts for select using (
  public.is_admin() or exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid()));
revoke insert, update, delete on public.seller_payout_accounts from anon, authenticated;

-- Written only by the payment function.
create or replace function public.save_payout_account(
  p_owner uuid, p_bank_code text, p_bank_name text, p_account_number text, p_account_name text,
  p_verified boolean, p_subaccount_code text, p_mode text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_seller uuid;
begin
  select id into v_seller from public.sellers where owner_id = p_owner;
  if v_seller is null then raise exception 'no_shop'; end if;
  insert into public.seller_payout_accounts as a (seller_id, bank_code, bank_name, account_number, account_name,
      name_verified, subaccount_code, subaccount_mode, updated_at)
  values (v_seller, p_bank_code, left(p_bank_name, 100), p_account_number, left(p_account_name, 120),
      coalesce(p_verified, false), p_subaccount_code, p_mode, now())
  on conflict (seller_id) do update set bank_code = excluded.bank_code, bank_name = excluded.bank_name,
      account_number = excluded.account_number, account_name = excluded.account_name,
      name_verified = excluded.name_verified, subaccount_code = excluded.subaccount_code,
      subaccount_mode = excluded.subaccount_mode, updated_at = now();
  return jsonb_build_object('seller_id', v_seller);
end;
$$;
revoke execute on function public.save_payout_account(uuid, text, text, text, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.save_payout_account(uuid, text, text, text, text, boolean, text, text) to service_role;

-- A seller cannot be chosen for card / bank-transfer orders until they have saved a payout account.
create or replace function public.check_payout_ready()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.payment_method = 'card' and not exists (
       select 1 from public.seller_payout_accounts where seller_id = new.seller_id and subaccount_code is not null) then
    raise exception 'seller_card_unavailable';
  end if;
  if new.payment_method = 'bank_transfer' and not exists (
       select 1 from public.seller_payout_accounts where seller_id = new.seller_id) then
    raise exception 'seller_bank_unavailable';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_check_payout_ready on public.orders;
create trigger orders_check_payout_ready before insert on public.orders
  for each row execute function public.check_payout_ready();

-- Which payment methods can the current cart use? (every seller in the cart must have set up payouts)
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
       where ci.customer_id = auth.uid() and a.seller_id is null));
$$;

-- A customer may see the seller's bank details for THEIR OWN bank-transfer order, so they know where to pay.
create or replace function public.seller_bank_for_order(p_order_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_res jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select jsonb_build_object('bank_name', a.bank_name, 'account_number', a.account_number,
                            'account_name', a.account_name, 'amount', o.total, 'currency', o.currency,
                            'order_number', o.order_number)
    into v_res
    from public.orders o join public.seller_payout_accounts a on a.seller_id = o.seller_id
   where o.id = p_order_id and o.customer_id = auth.uid() and o.payment_method = 'bank_transfer';
  if v_res is null then raise exception 'not_found'; end if;
  return v_res;
end;
$$;
revoke execute on function public.cart_payment_options(), public.seller_bank_for_order(uuid) from public, anon;
grant execute on function public.cart_payment_options(), public.seller_bank_for_order(uuid) to authenticated;

-- Card payments now carry the split: each seller's subaccount and their share (kobo). The remainder stays
-- with FrankMarket (the commission).
create or replace function public.create_card_payment(p_customer uuid, p_order_ids uuid[], p_reference text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[] := (select array_agg(distinct x) from unnest(p_order_ids) x);
  v_found integer;
  v_amount bigint;
  v_pid uuid;
  v_splits jsonb;
  v_modes jsonb;
begin
  if p_customer is null or v_ids is null or array_length(v_ids, 1) is null then raise exception 'no_orders'; end if;
  if coalesce(p_reference, '') !~ '^FM-[A-Za-z0-9-]{8,60}$' then raise exception 'bad_reference'; end if;

  select count(*), sum(round(o.total * 100))::bigint into v_found, v_amount
    from public.orders o
   where o.id = any (v_ids) and o.customer_id = p_customer and o.payment_method = 'card'
     and o.payment_status = 'unpaid' and o.status = 'pending' and o.currency = 'NGN';
  if v_found <> array_length(v_ids, 1) then raise exception 'orders_not_payable'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'orders_not_payable'; end if;

  select jsonb_agg(jsonb_build_object('subaccount', a.subaccount_code, 'share', x.share) order by a.subaccount_code),
         jsonb_agg(distinct a.subaccount_mode)
    into v_splits, v_modes
    from (select o.seller_id, sum(round(o.seller_payout * 100))::bigint as share
            from public.orders o where o.id = any (v_ids) group by o.seller_id) x
    join public.seller_payout_accounts a on a.seller_id = x.seller_id and a.subaccount_code is not null;
  if v_splits is null or jsonb_array_length(v_splits) <> (select count(distinct seller_id) from public.orders where id = any (v_ids)) then
    raise exception 'seller_card_unavailable';
  end if;

  insert into public.payments (reference, customer_id, amount_kobo, currency)
  values (p_reference, p_customer, v_amount, 'NGN') returning id into v_pid;
  insert into public.payment_orders (payment_id, order_id, amount_kobo)
  select v_pid, o.id, round(o.total * 100)::bigint from public.orders o where o.id = any (v_ids);

  return jsonb_build_object('payment_id', v_pid, 'amount_kobo', v_amount, 'reference', p_reference,
                            'splits', v_splits, 'modes', v_modes);
end;
$$;
