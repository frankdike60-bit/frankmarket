-- =====================================================================
-- 0004: FrankMarket commission (default 5% of every order)
-- The rate is applied by the database when an order is created, so nobody can change it from the browser.
-- Changing the rate later only affects NEW orders; old orders keep the rate they were created with.
-- =====================================================================
create table if not exists public.platform_settings (
  id boolean primary key default true check (id),      -- exactly one row
  commission_rate numeric(5,4) not null default 0.05 check (commission_rate >= 0 and commission_rate <= 0.5),
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (true) on conflict do nothing;
alter table public.platform_settings enable row level security;
drop policy if exists "settings_admin_read" on public.platform_settings;
create policy "settings_admin_read" on public.platform_settings for select using (public.is_admin());
revoke insert, update, delete on public.platform_settings from anon, authenticated;

alter table public.orders
  add column if not exists commission_rate numeric(5,4) not null default 0,
  add column if not exists commission_amount numeric(12,2) not null default 0,
  add column if not exists seller_payout numeric(12,2) not null default 0;

-- Existing orders get the same 5% so the numbers are consistent.
update public.orders set commission_rate = 0.05,
  commission_amount = round(total * 0.05, 2), seller_payout = total - round(total * 0.05, 2)
 where commission_rate = 0;

create or replace function public.apply_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_rate numeric := coalesce((select commission_rate from public.platform_settings where id), 0.05);
begin
  new.commission_rate := v_rate;
  new.commission_amount := round(new.total * v_rate, 2);
  new.seller_payout := new.total - new.commission_amount;
  return new;
end;
$$;
drop trigger if exists orders_apply_commission on public.orders;
create trigger orders_apply_commission before insert on public.orders
  for each row execute function public.apply_commission();

-- Nobody (not even through an update) may rewrite commission fields after the order exists.
create or replace function public.lock_commission()
returns trigger language plpgsql as $$
begin
  if new.commission_rate is distinct from old.commission_rate or new.commission_amount is distinct from old.commission_amount
     or new.seller_payout is distinct from old.seller_payout or new.total is distinct from old.total then
    raise exception 'commission_locked';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_lock_commission on public.orders;
create trigger orders_lock_commission before update on public.orders
  for each row execute function public.lock_commission();

-- Admin overview numbers.
create or replace function public.admin_stats()
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'customers', (select count(*) from public.profiles where role = 'customer'),
    'sellers_active', (select count(*) from public.sellers where status = 'active'),
    'sellers_pending', (select count(*) from public.sellers where status = 'pending'),
    'sellers_suspended', (select count(*) from public.sellers where status = 'suspended'),
    'products', (select count(*) from public.products where is_active),
    'orders', (select count(*) from public.orders),
    'orders_pending', (select count(*) from public.orders where status = 'pending'),
    'sales_total', (select coalesce(sum(total), 0) from public.orders where status <> 'cancelled'),
    'commission_total', (select coalesce(sum(commission_amount), 0) from public.orders where status <> 'cancelled'),
    'commission_on_paid', (select coalesce(sum(commission_amount), 0) from public.orders where status <> 'cancelled' and payment_status = 'paid'),
    'commission_rate', (select commission_rate from public.platform_settings where id),
    'plan_requests_pending', (select count(*) from public.plan_requests where status = 'pending'));
end;
$$;
