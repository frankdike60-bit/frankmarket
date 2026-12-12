-- BlitzMarket initial schema. Run in Supabase > SQL Editor (or via the Supabase CLI).
-- Covers: profiles/roles, sellers, subscription plans, categories, products, orders.

-- ---------- Enums ----------
create type public.user_role as enum ('customer', 'seller', 'admin');
create type public.seller_status as enum ('pending', 'active', 'suspended');
create type public.order_status as enum ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled');
create type public.subscription_status as enum ('active', 'past_due', 'cancelled', 'expired');

-- ---------- Profiles (one per auth user) ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null default 'customer',
  full_name text,
  phone text,
  created_at timestamptz not null default now()
);

-- Security-definer helpers avoid recursive RLS lookups.
create or replace function public.current_user_role()
returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

-- Create a profile automatically at signup. Only customer/seller can be chosen by the user;
-- admin can never be self-assigned (promote manually in SQL).
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role, full_name, phone)
  values (
    new.id,
    case when new.raw_user_meta_data->>'role' = 'seller' then 'seller'::public.user_role else 'customer'::public.user_role end,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'phone'
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Subscription plans (monetization foundation) ----------
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,            -- e.g. 'free', 'growth', 'pro'
  name text not null,
  price_monthly numeric(12,2) not null default 0,
  currency text not null default 'NGN',
  max_products integer,                 -- null = unlimited
  commission_percent numeric(5,2) not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.plans (code, name, price_monthly, max_products, commission_percent)
values ('free', 'Free', 0, 20, 0);

-- ---------- Sellers ----------
create table public.sellers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles (id) on delete cascade,
  shop_name text not null,
  slug text not null unique,
  description text,
  whatsapp_number text not null,        -- international format, digits only, e.g. 2348012345678
  logo_url text,
  status public.seller_status not null default 'pending',
  plan_id uuid references public.plans (id),
  created_at timestamptz not null default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  plan_id uuid not null references public.plans (id),
  status public.subscription_status not null default 'active',
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  payment_reference text,               -- filled when a payment provider is connected
  created_at timestamptz not null default now()
);

-- ---------- Catalog ----------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  sort_order integer not null default 0
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  category_id uuid references public.categories (id),
  name text not null,
  description text,
  price numeric(12,2) not null check (price >= 0),
  currency text not null default 'NGN',
  stock integer,                        -- null = not tracked
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index products_seller_idx on public.products (seller_id);
create index products_category_idx on public.products (category_id);
create index products_search_idx on public.products
  using gin (to_tsvector('simple', name || ' ' || coalesce(description, '')));

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  storage_path text not null,           -- path inside the 'product-images' bucket
  sort_order integer not null default 0
);

-- ---------- Orders (one order per seller; a mixed cart is split at checkout) ----------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles (id),
  seller_id uuid not null references public.sellers (id),
  status public.order_status not null default 'pending',
  total numeric(12,2) not null check (total >= 0),
  currency text not null default 'NGN',
  delivery_name text not null,
  delivery_phone text not null,
  delivery_address text not null,
  note text,
  placed_via text not null default 'web',   -- 'web' or 'whatsapp'
  created_at timestamptz not null default now()
);
create index orders_customer_idx on public.orders (customer_id);
create index orders_seller_idx on public.orders (seller_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,           -- snapshot at purchase time
  unit_price numeric(12,2) not null,
  quantity integer not null check (quantity > 0)
);

-- ---------- Row Level Security ----------
alter table public.profiles       enable row level security;
alter table public.plans          enable row level security;
alter table public.sellers        enable row level security;
alter table public.subscriptions  enable row level security;
alter table public.categories     enable row level security;
alter table public.products       enable row level security;
alter table public.product_images enable row level security;
alter table public.orders         enable row level security;
alter table public.order_items    enable row level security;

-- profiles: read/update own; admin reads all. Role cannot be changed by the user.
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin());
create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and role = public.current_user_role());
create policy "profiles_admin_update" on public.profiles
  for update using (public.is_admin()) with check (public.is_admin());

-- plans & categories: public read, admin write
create policy "plans_public_read" on public.plans for select using (is_active or public.is_admin());
create policy "plans_admin_write" on public.plans for all using (public.is_admin()) with check (public.is_admin());
create policy "categories_public_read" on public.categories for select using (true);
create policy "categories_admin_write" on public.categories for all using (public.is_admin()) with check (public.is_admin());

-- sellers: public sees active shops; owner sees/edits own; admin everything.
-- Owners cannot change their own status or plan (admin only).
create policy "sellers_public_read_active" on public.sellers
  for select using (status = 'active' or owner_id = auth.uid() or public.is_admin());
create policy "sellers_owner_insert" on public.sellers
  for insert with check (
    owner_id = auth.uid() and public.current_user_role() = 'seller' and status = 'pending'
  );
create policy "sellers_owner_update" on public.sellers
  for update using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and status = (select s.status from public.sellers s where s.id = sellers.id)
    and plan_id is not distinct from (select s.plan_id from public.sellers s where s.id = sellers.id)
  );
create policy "sellers_admin_all" on public.sellers
  for all using (public.is_admin()) with check (public.is_admin());

-- subscriptions: owner reads own; only admin writes (payments will write via server-side code later)
create policy "subscriptions_owner_read" on public.subscriptions
  for select using (
    public.is_admin() or exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid())
  );
create policy "subscriptions_admin_write" on public.subscriptions
  for all using (public.is_admin()) with check (public.is_admin());

-- products: public reads active products of active sellers; seller manages own
create policy "products_public_read" on public.products
  for select using (
    (is_active and exists (select 1 from public.sellers s where s.id = seller_id and s.status = 'active'))
    or exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid())
    or public.is_admin()
  );
create policy "products_owner_write" on public.products
  for all using (exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid() and s.status = 'active'));
create policy "products_admin_write" on public.products
  for all using (public.is_admin()) with check (public.is_admin());

create policy "product_images_public_read" on public.product_images
  for select using (exists (select 1 from public.products p where p.id = product_id));
create policy "product_images_owner_write" on public.product_images
  for all using (exists (
    select 1 from public.products p join public.sellers s on s.id = p.seller_id
    where p.id = product_id and s.owner_id = auth.uid()))
  with check (exists (
    select 1 from public.products p join public.sellers s on s.id = p.seller_id
    where p.id = product_id and s.owner_id = auth.uid()));

-- orders: customer sees own; seller sees orders for their shop and may update status; admin sees all
create policy "orders_customer_read" on public.orders for select using (customer_id = auth.uid());
create policy "orders_seller_read" on public.orders
  for select using (exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid()));
create policy "orders_admin_read" on public.orders for select using (public.is_admin());
create policy "orders_customer_insert" on public.orders
  for insert with check (customer_id = auth.uid() and status = 'pending');
create policy "orders_seller_update" on public.orders
  for update using (exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid()));

create policy "order_items_read" on public.order_items
  for select using (exists (
    select 1 from public.orders o
    where o.id = order_id
      and (o.customer_id = auth.uid()
           or public.is_admin()
           or exists (select 1 from public.sellers s where s.id = o.seller_id and s.owner_id = auth.uid()))));
create policy "order_items_customer_insert" on public.order_items
  for insert with check (exists (select 1 from public.orders o where o.id = order_id and o.customer_id = auth.uid()));

-- ---------- Storage for product images ----------
insert into storage.buckets (id, name, public) values ('product-images', 'product-images', true)
on conflict (id) do nothing;

create policy "product_images_bucket_public_read" on storage.objects
  for select using (bucket_id = 'product-images');
-- Sellers may only write inside a folder named after their own user id: <uid>/<file>
create policy "product_images_bucket_owner_write" on storage.objects
  for insert with check (bucket_id = 'product-images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "product_images_bucket_owner_delete" on storage.objects
  for delete using (bucket_id = 'product-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- Seed categories ----------
insert into public.categories (name, slug, sort_order) values
  ('Fashion', 'fashion', 1),
  ('Phones & Gadgets', 'phones-gadgets', 2),
  ('Food & Groceries', 'food-groceries', 3),
  ('Beauty & Health', 'beauty-health', 4),
  ('Home & Living', 'home-living', 5),
  ('Services', 'services', 6);
-- FrankMarket backend, part 2. Builds on 0001_init.sql (does not delete anything from it).
-- Adds: profile/seller details, cart, order payment fields, secure order functions,
-- subscription plan requests, admin functions, audit log, product search, storage limits.

-- =====================================================================
-- 1. Types
-- =====================================================================
create type public.payment_status as enum ('unpaid', 'paid', 'failed', 'refunded');
create type public.request_status as enum ('pending', 'approved', 'rejected');

-- =====================================================================
-- 2. Profiles and sellers: extra fields
-- =====================================================================
alter table public.profiles
  add column if not exists email text,
  add column if not exists address_line text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.sellers
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists address_line text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.sellers
  add constraint sellers_whatsapp_format check (whatsapp_number ~ '^[0-9]{8,15}$');

alter table public.plans
  add column if not exists features text[] not null default '{}',
  add column if not exists sort_order integer not null default 0;

-- Plans: keep the free plan from 0001, add paid tiers. Prices are placeholders the admin can edit.
update public.plans set name = 'Free', sort_order = 1,
  features = array['Up to 20 products', 'Your own shop page', 'WhatsApp orders'] where code = 'free';
insert into public.plans (code, name, price_monthly, max_products, commission_percent, sort_order, features) values
  ('growth', 'Growth', 3000, 100, 0, 2, array['Up to 100 products', 'Priority listing support']),
  ('pro', 'Pro', 8000, null, 0, 3, array['Unlimited products', 'Priority listing support'])
on conflict (code) do nothing;

-- =====================================================================
-- 3. Orders: payment fields and tighter write access
-- =====================================================================
alter table public.orders
  add column if not exists order_number bigint generated by default as identity,
  add column if not exists payment_status public.payment_status not null default 'unpaid',
  add column if not exists payment_method text not null default 'pay_on_delivery',
  add column if not exists payment_reference text,
  add column if not exists paid_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.orders
  add constraint orders_payment_method_check check (payment_method in ('pay_on_delivery', 'bank_transfer')),
  add constraint orders_placed_via_check check (placed_via in ('web', 'whatsapp'));

-- Orders are created and changed ONLY by the secure functions below. Clients can read what RLS allows
-- but can never insert or edit prices, totals or statuses directly.
drop policy if exists "orders_customer_insert" on public.orders;
drop policy if exists "orders_seller_update" on public.orders;
drop policy if exists "order_items_customer_insert" on public.order_items;
revoke insert, update, delete on public.orders from anon, authenticated;
revoke insert, update, delete on public.order_items from anon, authenticated;

-- =====================================================================
-- 4. Cart (one row per customer + product)
-- =====================================================================
create table public.cart_items (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity integer not null check (quantity between 1 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, product_id)
);
create index cart_items_customer_idx on public.cart_items (customer_id);
alter table public.cart_items enable row level security;

create policy "cart_select_own" on public.cart_items for select using (customer_id = auth.uid());
create policy "cart_insert_own" on public.cart_items for insert
  with check (customer_id = auth.uid() and exists (select 1 from public.products p where p.id = product_id and p.is_active));
create policy "cart_update_own" on public.cart_items for update
  using (customer_id = auth.uid()) with check (customer_id = auth.uid());
create policy "cart_delete_own" on public.cart_items for delete using (customer_id = auth.uid());

-- =====================================================================
-- 5. Subscription requests (manual payment now, payment gateway later) and audit log
-- =====================================================================
create table public.plan_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  plan_id uuid not null references public.plans (id),
  status public.request_status not null default 'pending',
  seller_note text,
  admin_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id)
);
create unique index plan_requests_one_pending on public.plan_requests (seller_id) where status = 'pending';
alter table public.plan_requests enable row level security;
create policy "plan_requests_read" on public.plan_requests for select using (
  public.is_admin() or exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid()));
revoke insert, update, delete on public.plan_requests from anon, authenticated;

create table public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_id uuid references public.profiles (id),
  action text not null,
  target_type text,
  target_id uuid,
  details jsonb,
  created_at timestamptz not null default now()
);
alter table public.admin_audit_log enable row level security;
create policy "audit_admin_read" on public.admin_audit_log for select using (public.is_admin());
revoke insert, update, delete on public.admin_audit_log from anon, authenticated;

-- Hide private tables from anonymous (logged-out) visitors entirely.
revoke all on public.profiles, public.subscriptions, public.cart_items, public.orders,
  public.order_items, public.plan_requests, public.admin_audit_log from anon;

-- =====================================================================
-- 6. Signup trigger (replaces 0001): profile + email + seller shop created in one step
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role public.user_role;
  v_name text := nullif(left(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), 100), '');
  v_phone text := nullif(left(trim(coalesce(new.raw_user_meta_data->>'phone', '')), 30), '');
  v_shop text;
  v_wa text;
  v_base text;
begin
  -- Only 'customer' or 'seller' can be requested at signup. Admin can never be self-assigned.
  v_role := case when new.raw_user_meta_data->>'role' = 'seller' then 'seller'::public.user_role
                 else 'customer'::public.user_role end;

  insert into public.profiles (id, role, full_name, phone, email)
  values (new.id, v_role, v_name, v_phone, new.email);

  if v_role = 'seller' then
    v_shop := nullif(left(trim(coalesce(new.raw_user_meta_data->>'shop_name', '')), 80), '');
    v_wa := regexp_replace(coalesce(new.raw_user_meta_data->>'whatsapp_number', ''), '\D', '', 'g');
    if v_shop is null then raise exception 'shop_name_required'; end if;
    if v_wa !~ '^[0-9]{8,15}$' then raise exception 'invalid_whatsapp_number'; end if;
    v_base := trim(both '-' from lower(regexp_replace(v_shop, '[^a-zA-Z0-9]+', '-', 'g')));
    if v_base = '' then v_base := 'shop'; end if;
    insert into public.sellers (owner_id, shop_name, slug, whatsapp_number, plan_id, status)
    values (new.id, v_shop, v_base || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 5), v_wa,
            (select id from public.plans where code = 'free'), 'pending');
  end if;
  return new;
end;
$$;

-- A signed-in user can never change their own role or email copy; only an admin (or the SQL editor) can.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then raise exception 'role_change_forbidden'; end if;
    new.email := old.email;
  end if;
  if new.id is distinct from old.id then raise exception 'id_change_forbidden'; end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

-- Shops are created by the signup trigger only.
drop policy if exists "sellers_owner_insert" on public.sellers;

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end; $$;
create trigger sellers_touch before update on public.sellers for each row execute function public.touch_updated_at();
create trigger cart_touch before update on public.cart_items for each row execute function public.touch_updated_at();

-- =====================================================================
-- 7. Plan limits
-- =====================================================================
-- The plan a seller is on right now: latest active, unexpired subscription, otherwise the free plan.
create or replace function public.seller_plan(p_seller uuid)
returns public.plans
language sql stable security definer set search_path = public as $$
  select p.* from public.plans p where p.id = coalesce(
    (select sub.plan_id from public.subscriptions sub
      where sub.seller_id = p_seller and sub.status = 'active'
        and (sub.current_period_end is null or sub.current_period_end > now())
      order by sub.created_at desc limit 1),
    (select id from public.plans where code = 'free'));
$$;

create or replace function public.enforce_product_limit()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_max integer; v_count integer;
begin
  if new.is_active then
    select (public.seller_plan(new.seller_id)).max_products into v_max;
    if v_max is not null then
      select count(*) into v_count from public.products
       where seller_id = new.seller_id and is_active and id is distinct from new.id;
      if v_count >= v_max then raise exception 'product_limit_reached'; end if;
    end if;
  end if;
  return new;
end;
$$;
create trigger products_limit before insert or update of is_active on public.products
  for each row execute function public.enforce_product_limit();

create or replace function public.enforce_image_limit()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.product_images where product_id = new.product_id) >= 6 then
    raise exception 'image_limit_reached';
  end if;
  return new;
end;
$$;
create trigger product_images_limit before insert on public.product_images
  for each row execute function public.enforce_image_limit();

-- =====================================================================
-- 8. Order functions (the only way orders are created or changed)
-- =====================================================================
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
  if p_payment_method not in ('pay_on_delivery', 'bank_transfer') then raise exception 'invalid_payment_method'; end if;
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

-- Internal helper: put reserved stock back when an order is cancelled.
create or replace function public.restock_order(p_order_id uuid)
returns void
language sql security definer set search_path = public as $$
  update public.products p set stock = p.stock + oi.quantity
    from public.order_items oi
   where oi.order_id = p_order_id and oi.product_id = p.id and p.stock is not null;
$$;
revoke execute on function public.restock_order(uuid) from public, anon, authenticated;

create or replace function public.update_order_status(p_order_id uuid, p_status public.order_status)
returns void
language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not (public.is_admin() or exists (select 1 from public.sellers s where s.id = v_order.seller_id and s.owner_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  v_ok := case v_order.status
    when 'pending'    then p_status in ('confirmed', 'cancelled')
    when 'confirmed'  then p_status in ('processing', 'cancelled')
    when 'processing' then p_status in ('shipped', 'cancelled')
    when 'shipped'    then p_status in ('delivered')
    else false end;
  if not v_ok then raise exception 'invalid_status_change: % to %', v_order.status, p_status; end if;
  if p_status = 'cancelled' then perform public.restock_order(p_order_id); end if;
  update public.orders set status = p_status, updated_at = now() where id = p_order_id;
end;
$$;

create or replace function public.cancel_my_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_order public.orders;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id and customer_id = auth.uid() for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status <> 'pending' then raise exception 'order_not_cancellable'; end if;
  perform public.restock_order(p_order_id);
  update public.orders set status = 'cancelled', updated_at = now() where id = p_order_id;
end;
$$;

-- Seller (or admin) records payment received outside the app (cash, bank transfer).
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
  update public.orders set
    payment_status = p_status,
    payment_reference = nullif(left(trim(coalesce(p_reference, '')), 100), ''),
    paid_at = case when p_status = 'paid' then now() else null end,
    updated_at = now()
  where id = p_order_id;
end;
$$;

-- =====================================================================
-- 9. Subscription and admin functions
-- =====================================================================
create or replace function public.request_plan(p_plan_id uuid, p_note text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_seller uuid; v_id uuid;
begin
  select id into v_seller from public.sellers where owner_id = auth.uid();
  if v_seller is null then raise exception 'not_a_seller'; end if;
  if not exists (select 1 from public.plans where id = p_plan_id and is_active) then raise exception 'plan_not_found'; end if;
  insert into public.plan_requests (seller_id, plan_id, seller_note)
  values (v_seller, p_plan_id, nullif(left(trim(coalesce(p_note, '')), 300), ''))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.admin_decide_plan_request(
  p_request_id uuid, p_approve boolean, p_note text default null, p_months integer default 1)
returns void
language plpgsql security definer set search_path = public as $$
declare v_req public.plan_requests;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into v_req from public.plan_requests where id = p_request_id and status = 'pending' for update;
  if not found then raise exception 'request_not_found'; end if;
  if p_approve then
    update public.subscriptions set status = 'cancelled' where seller_id = v_req.seller_id and status = 'active';
    insert into public.subscriptions (seller_id, plan_id, status, current_period_start, current_period_end)
    values (v_req.seller_id, v_req.plan_id, 'active', now(), now() + make_interval(months => greatest(p_months, 1)));
    update public.sellers set plan_id = v_req.plan_id where id = v_req.seller_id;
  end if;
  update public.plan_requests set
    status = case when p_approve then 'approved'::public.request_status else 'rejected'::public.request_status end,
    admin_note = nullif(left(trim(coalesce(p_note, '')), 300), ''), decided_at = now(), decided_by = auth.uid()
  where id = p_request_id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_approve then 'plan_request_approved' else 'plan_request_rejected' end,
          'plan_request', p_request_id, jsonb_build_object('months', p_months));
end;
$$;

create or replace function public.admin_set_seller_status(p_seller_id uuid, p_status public.seller_status)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  update public.sellers set status = p_status where id = p_seller_id;
  if not found then raise exception 'seller_not_found'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'seller_status_changed', 'seller', p_seller_id, jsonb_build_object('status', p_status));
end;
$$;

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
    'plan_requests_pending', (select count(*) from public.plan_requests where status = 'pending'));
end;
$$;

-- =====================================================================
-- 10. Product search (runs with the caller's permissions, so RLS still applies)
-- =====================================================================
create or replace function public.search_products(
  p_query text default null, p_category text default null, p_seller text default null,
  p_limit integer default 24, p_offset integer default 0)
returns table (
  id uuid, name text, description text, price numeric, currency text, stock integer,
  category_name text, category_slug text, seller_id uuid, seller_name text, seller_slug text,
  image_path text, created_at timestamptz)
language sql stable security invoker set search_path = public as $$
  select p.id, p.name, p.description, p.price, p.currency, p.stock,
         c.name, c.slug, s.id, s.shop_name, s.slug,
         (select pi.storage_path from public.product_images pi where pi.product_id = p.id
           order by pi.sort_order, pi.id limit 1),
         p.created_at
    from public.products p
    join public.sellers s on s.id = p.seller_id
    left join public.categories c on c.id = p.category_id
   where p.is_active and s.status = 'active'
     and (coalesce(trim(p_query), '') = ''
          or p.name ilike '%' || replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          or coalesce(p.description, '') ilike '%' || replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%')
     and (p_category is null or c.slug = p_category)
     and (p_seller is null or s.slug = p_seller)
   order by p.created_at desc
   limit least(greatest(p_limit, 1), 60) offset greatest(p_offset, 0);
$$;

-- =====================================================================
-- 11. Storage limits for product images (5 MB, images only)
-- =====================================================================
update storage.buckets
   set file_size_limit = 5242880,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'product-images';

-- =====================================================================
-- 12. Function permissions: only signed-in users may call the private functions
-- =====================================================================
revoke execute on function
  public.place_order(text, text, text, text, text, text),
  public.update_order_status(uuid, public.order_status),
  public.cancel_my_order(uuid),
  public.set_order_payment(uuid, public.payment_status, text),
  public.request_plan(uuid, text),
  public.admin_decide_plan_request(uuid, boolean, text, integer),
  public.admin_set_seller_status(uuid, public.seller_status),
  public.admin_stats()
from public, anon;
grant execute on function
  public.place_order(text, text, text, text, text, text),
  public.update_order_status(uuid, public.order_status),
  public.cancel_my_order(uuid),
  public.set_order_payment(uuid, public.payment_status, text),
  public.request_plan(uuid, text),
  public.admin_decide_plan_request(uuid, boolean, text, integer),
  public.admin_set_seller_status(uuid, public.seller_status),
  public.admin_stats()
to authenticated;
grant execute on function public.search_products(text, text, text, integer, integer) to anon, authenticated;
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
-- =====================================================================
-- 0006: A seller cannot cancel an order the customer has already paid for by card.
-- (The money has already been split to the seller, so a cancellation needs a real refund first.
--  Only an administrator can cancel such an order.)
-- =====================================================================
create or replace function public.update_order_status(p_order_id uuid, p_status public.order_status)
returns void
language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not (public.is_admin() or exists (select 1 from public.sellers s where s.id = v_order.seller_id and s.owner_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  v_ok := case v_order.status
    when 'pending'    then p_status in ('confirmed', 'cancelled')
    when 'confirmed'  then p_status in ('processing', 'cancelled')
    when 'processing' then p_status in ('shipped', 'cancelled')
    when 'shipped'    then p_status in ('delivered')
    else false end;
  if not v_ok then raise exception 'invalid_status_change: % to %', v_order.status, p_status; end if;
  if p_status = 'cancelled' and v_order.payment_method = 'card' and v_order.payment_status = 'paid' and not public.is_admin() then
    raise exception 'paid_card_order_cannot_cancel';
  end if;
  if p_status = 'cancelled' then perform public.restock_order(p_order_id); end if;
  update public.orders set status = p_status, updated_at = now() where id = p_order_id;
end;
$$;
-- 0007: Pay on delivery is removed. New orders can only be paid by card (Paystack) or bank transfer.
-- Old orders that already say 'pay_on_delivery' keep their record (the table check still allows that value),
-- but nobody can create a new one.
create or replace function public.place_order(
  p_delivery_name text,
  p_delivery_phone text,
  p_delivery_address text,
  p_note text default null,
  p_payment_method text default 'card',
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
  if p_payment_method not in ('bank_transfer', 'card') then raise exception 'invalid_payment_method'; end if;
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

revoke all on function public.place_order(text, text, text, text, text, text) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text) to authenticated;
-- 0008: Customer -> seller approval system. (Safe to run more than once.)
-- Nobody becomes a seller by signing up or by editing requests. A customer submits an application,
-- and ONLY an admin can approve it (which is the only thing that grants the seller role).

-- 1. Signup always creates a customer (seller/admin can no longer be requested at signup).
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(left(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), 100), '');
  v_phone text := nullif(left(trim(coalesce(new.raw_user_meta_data->>'phone', '')), 30), '');
begin
  insert into public.profiles (id, role, full_name, phone, email)
  values (new.id, 'customer', v_name, v_phone, new.email);
  return new;
end;
$$;

-- 2. Applications table. Written only through the functions below.
do $$ begin
  create type public.application_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

create table if not exists public.seller_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  shop_name text not null,
  whatsapp_number text not null,
  description text,
  status public.application_status not null default 'pending',
  admin_note text,
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists seller_applications_one_pending on public.seller_applications (user_id) where status = 'pending';
create index if not exists seller_applications_status_idx on public.seller_applications (status, created_at desc);

alter table public.seller_applications enable row level security;
drop policy if exists "applications_read_own_or_admin" on public.seller_applications;
create policy "applications_read_own_or_admin" on public.seller_applications
  for select using (user_id = auth.uid() or public.is_admin());
revoke all on public.seller_applications from anon, authenticated;
grant select on public.seller_applications to authenticated;

-- 3. A customer applies. Role stays 'customer'.
create or replace function public.apply_to_become_seller(p_shop_name text, p_whatsapp text, p_description text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_shop text := nullif(left(trim(coalesce(p_shop_name, '')), 80), '');
  v_wa text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select role into v_role from public.profiles where id = v_uid;
  if v_role is null then raise exception 'profile_not_found'; end if;
  if v_role = 'seller' then raise exception 'already_a_seller'; end if;
  if v_role <> 'customer' then raise exception 'not_allowed_for_role'; end if;
  if v_shop is null then raise exception 'shop_name_required'; end if;
  if v_wa !~ '^[0-9]{8,15}$' then raise exception 'invalid_whatsapp_number'; end if;
  if exists (select 1 from public.seller_applications where user_id = v_uid and status = 'pending') then
    raise exception 'application_already_pending';
  end if;
  insert into public.seller_applications (user_id, shop_name, whatsapp_number, description)
  values (v_uid, v_shop, v_wa, nullif(left(trim(coalesce(p_description, '')), 1000), ''))
  returning id into v_id;
  return jsonb_build_object('application_id', v_id, 'status', 'pending');
end;
$$;

-- 4. Only an admin decides. Approve = seller role + an active shop; reject = stays a customer.
create or replace function public.admin_decide_seller_application(p_application_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  a public.seller_applications;
  v_role public.user_role;
  v_base text;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into a from public.seller_applications where id = p_application_id for update;
  if not found then raise exception 'application_not_found'; end if;
  if a.status <> 'pending' then raise exception 'application_not_pending'; end if;

  if p_approve then
    select role into v_role from public.profiles where id = a.user_id for update;
    if v_role = 'admin' then raise exception 'not_allowed_for_role'; end if;
    update public.profiles set role = 'seller' where id = a.user_id;
    v_base := trim(both '-' from lower(regexp_replace(a.shop_name, '[^a-zA-Z0-9]+', '-', 'g')));
    if v_base = '' then v_base := 'shop'; end if;
    insert into public.sellers (owner_id, shop_name, slug, whatsapp_number, description, plan_id, status)
    values (a.user_id, a.shop_name, v_base || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 5),
            a.whatsapp_number, a.description, (select id from public.plans where code = 'free'), 'active')
    on conflict (owner_id) do update set status = 'active';
  end if;

  update public.seller_applications
     set status = case when p_approve then 'approved'::public.application_status else 'rejected'::public.application_status end,
         admin_note = nullif(left(trim(coalesce(p_note, '')), 500), ''), decided_by = auth.uid(), decided_at = now()
   where id = a.id;

  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_approve then 'seller_application_approved' else 'seller_application_rejected' end,
          'seller_application', a.id, jsonb_build_object('user_id', a.user_id, 'shop_name', a.shop_name));
end;
$$;

revoke all on function public.apply_to_become_seller(text, text, text) from public, anon;
revoke all on function public.admin_decide_seller_application(uuid, boolean, text) from public, anon;
grant execute on function public.apply_to_become_seller(text, text, text) to authenticated;
grant execute on function public.admin_decide_seller_application(uuid, boolean, text) to authenticated;

-- 5. Shops that were created by the old signup but never approved (status 'pending', nothing sold or listed)
--    are turned into proper applications: the person keeps their account as a customer and the shop details
--    appear in your Seller Applications list. Approved/active/suspended shops are not touched.
do $$
declare s record;
begin
  for s in
    select sl.* from public.sellers sl
    join public.profiles p on p.id = sl.owner_id and p.role = 'seller'
    where sl.status = 'pending'
      and not exists (select 1 from public.products x where x.seller_id = sl.id)
      and not exists (select 1 from public.orders o where o.seller_id = sl.id)
      and not exists (select 1 from public.seller_applications a where a.user_id = sl.owner_id and a.status = 'pending')
  loop
    insert into public.seller_applications (user_id, shop_name, whatsapp_number, description, created_at)
    values (s.owner_id, s.shop_name, s.whatsapp_number, s.description, s.created_at);
    delete from public.sellers where id = s.id;
    update public.profiles set role = 'customer' where id = s.owner_id;
  end loop;
end $$;
-- =====================================================================
-- 0009: Delivery management (riders, assignments, tracking, notifications)
-- A rider is a normal registered account that the admin links in the Delivery section (by email).
-- Nothing here is writable directly by the browser: every change goes through the functions below.
-- =====================================================================

-- 1. Tables ---------------------------------------------------------------
create table public.riders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles (id) on delete cascade,
  full_name text not null,
  phone text not null,
  whatsapp_number text not null,
  vehicle text,
  photo_path text,                       -- path inside the public 'rider-photos' bucket
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create type public.delivery_status as enum
  ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered', 'rejected', 'reassigned', 'cancelled');

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  rider_id uuid not null references public.riders (id),
  status public.delivery_status not null default 'assigned',
  assigned_by uuid references public.profiles (id),
  assigned_at timestamptz not null default now(),
  accepted_at timestamptz,
  picked_up_at timestamptz,
  on_the_way_at timestamptz,
  delivered_at timestamptz,
  estimated_delivery_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now()
);
-- only one live delivery per order
create unique index deliveries_one_active_per_order on public.deliveries (order_id)
  where status in ('assigned', 'accepted', 'picked_up', 'on_the_way');
create index deliveries_rider_idx on public.deliveries (rider_id, status);
create index deliveries_order_idx on public.deliveries (order_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  order_id uuid references public.orders (id) on delete cascade,
  title text not null,
  body text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- 2. Row Level Security ------------------------------------------------------
alter table public.riders enable row level security;
alter table public.deliveries enable row level security;
alter table public.notifications enable row level security;

create policy "riders_own_or_admin_read" on public.riders for select using (user_id = auth.uid() or public.is_admin());
create policy "deliveries_admin_read" on public.deliveries for select using (public.is_admin());
create policy "notifications_own_read" on public.notifications for select using (user_id = auth.uid());

revoke all on public.riders, public.deliveries, public.notifications from anon, authenticated;
grant select on public.riders, public.deliveries, public.notifications to authenticated;

-- 3. Helpers ------------------------------------------------------------------
create or replace function public.is_rider()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.riders where user_id = auth.uid() and is_active)
$$;

create or replace function public.notify(p_user uuid, p_title text, p_body text, p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is not null then
    insert into public.notifications (user_id, order_id, title, body) values (p_user, p_order, p_title, p_body);
  end if;
end $$;
revoke all on function public.notify(uuid, text, text, uuid) from public, anon, authenticated;

-- 4. Order events -> notifications ----------------------------------------------
create or replace function public.orders_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  v_has_delivery boolean;
  v_num text := '#' || new.order_number;
begin
  select owner_id into v_owner from public.sellers where id = new.seller_id;
  if tg_op = 'INSERT' then
    perform public.notify(v_owner, 'New order ' || v_num, 'A customer placed a new order.', new.id);
    return new;
  end if;
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    perform public.notify(new.customer_id, 'Payment confirmed', 'We received your payment for order ' || v_num || '.', new.id);
    perform public.notify(v_owner, 'Order ' || v_num || ' is paid', 'Please confirm and prepare it.', new.id);
  end if;
  if new.status is distinct from old.status then
    select exists (select 1 from public.deliveries d where d.order_id = new.id and d.status in ('picked_up', 'on_the_way', 'delivered')) into v_has_delivery;
    if new.status = 'confirmed' then
      perform public.notify(new.customer_id, 'Seller confirmed your order', 'Order ' || v_num || ' was confirmed by the seller.', new.id);
    elsif new.status = 'processing' then
      perform public.notify(new.customer_id, 'Preparing your order', 'The seller is preparing order ' || v_num || '.', new.id);
    elsif new.status = 'shipped' and not v_has_delivery then
      perform public.notify(new.customer_id, 'Your order is on the way', 'Order ' || v_num || ' is out for delivery.', new.id);
    elsif new.status = 'delivered' and not v_has_delivery then
      perform public.notify(new.customer_id, 'Order delivered', 'Order ' || v_num || ' was delivered.', new.id);
    elsif new.status = 'cancelled' then
      perform public.notify(new.customer_id, 'Order cancelled', 'Order ' || v_num || ' was cancelled.', new.id);
      -- a live delivery for a cancelled order is cancelled and its rider told
      update public.deliveries set status = 'cancelled' where order_id = new.id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way');
    end if;
  end if;
  return new;
end $$;
create trigger orders_notify_insert after insert on public.orders for each row execute function public.orders_notify();
create trigger orders_notify_update after update of status, payment_status on public.orders for each row execute function public.orders_notify();

-- 5. Delivery events -> notifications ---------------------------------------------
create or replace function public.deliveries_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  r public.riders;
  v_owner uuid;
  v_admin record;
  v_num text;
begin
  select * into o from public.orders where id = new.order_id;
  select * into r from public.riders where id = new.rider_id;
  select owner_id into v_owner from public.sellers where id = o.seller_id;
  v_num := '#' || o.order_number;

  if tg_op = 'INSERT' then
    perform public.notify(r.user_id, 'New delivery for you', 'Order ' || v_num || ' is waiting for you to accept.', o.id);
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;

  if new.status = 'accepted' then
    perform public.notify(o.customer_id, 'Rider assigned', r.full_name || ' will deliver order ' || v_num || '.', o.id);
    perform public.notify(v_owner, 'Rider assigned', r.full_name || ' will collect order ' || v_num || '.', o.id);
  elsif new.status = 'rejected' then
    for v_admin in select id from public.profiles where role = 'admin' loop
      perform public.notify(v_admin.id, 'Rider rejected a delivery', r.full_name || ' rejected order ' || v_num || '. Please assign another rider.', o.id);
    end loop;
  elsif new.status = 'picked_up' then
    perform public.notify(o.customer_id, 'Order picked up', 'Your rider picked up order ' || v_num || '.', o.id);
    perform public.notify(v_owner, 'Order picked up', 'The rider collected order ' || v_num || '.', o.id);
  elsif new.status = 'on_the_way' then
    perform public.notify(o.customer_id, 'Out for delivery', 'Order ' || v_num || ' is on the way to you.', o.id);
  elsif new.status = 'delivered' then
    perform public.notify(o.customer_id, 'Order delivered', 'Order ' || v_num || ' was delivered. Enjoy!', o.id);
    perform public.notify(v_owner, 'Order delivered', 'Order ' || v_num || ' was delivered to the customer.', o.id);
  elsif new.status = 'reassigned' then
    perform public.notify(r.user_id, 'Delivery reassigned', 'Order ' || v_num || ' was given to another rider.', o.id);
  elsif new.status = 'cancelled' then
    perform public.notify(r.user_id, 'Delivery cancelled', 'Order ' || v_num || ' was cancelled.', o.id);
  end if;
  return new;
end $$;
create trigger deliveries_notify_ins after insert on public.deliveries for each row execute function public.deliveries_notify();
create trigger deliveries_notify_upd after update of status on public.deliveries for each row execute function public.deliveries_notify();

-- 6. Seller can no longer mark orders shipped/delivered when riders handle delivery ----------
create or replace function public.update_order_status(p_order_id uuid, p_status public.order_status)
returns void
language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not (public.is_admin() or exists (select 1 from public.sellers s where s.id = v_order.seller_id and s.owner_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  v_ok := case v_order.status
    when 'pending'    then p_status in ('confirmed', 'cancelled')
    when 'confirmed'  then p_status in ('processing', 'cancelled')
    when 'processing' then p_status in ('shipped', 'cancelled')
    when 'shipped'    then p_status in ('delivered')
    else false end;
  if not v_ok then raise exception 'invalid_status_change: % to %', v_order.status, p_status; end if;
  if p_status = 'cancelled' and v_order.payment_method = 'card' and v_order.payment_status = 'paid' and not public.is_admin() then
    raise exception 'paid_card_order_cannot_cancel';
  end if;
  -- Sellers hand the order to a FrankMarket rider; the rider marks it picked up / delivered.
  if not public.is_admin() then
    if p_status = 'shipped' then raise exception 'rider_delivery_required'; end if;
    if p_status = 'delivered' and exists (select 1 from public.deliveries d where d.order_id = p_order_id) then
      raise exception 'rider_delivery_required';
    end if;
  end if;
  if p_status = 'cancelled' then perform public.restock_order(p_order_id); end if;
  update public.orders set status = p_status, updated_at = now() where id = p_order_id;
end;
$$;

-- 7. Admin: riders ----------------------------------------------------------------
create or replace function public.admin_save_rider(
  p_rider_id uuid, p_email text, p_full_name text, p_phone text, p_whatsapp text,
  p_vehicle text default null, p_photo_path text default null, p_active boolean default true)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(left(trim(coalesce(p_full_name, '')), 100), '');
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  v_wa text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_user uuid;
  v_role public.user_role;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if v_name is null then raise exception 'rider_name_required'; end if;
  if regexp_replace(v_phone, '\D', '', 'g') !~ '^[0-9]{8,15}$' then raise exception 'invalid_phone'; end if;
  if v_wa !~ '^[0-9]{8,15}$' then raise exception 'invalid_whatsapp_number'; end if;

  if p_rider_id is null then
    select id, role into v_user, v_role from public.profiles where lower(email) = lower(trim(coalesce(p_email, '')));
    if v_user is null then raise exception 'user_not_found'; end if;
    if v_role = 'admin' then raise exception 'not_allowed_for_role'; end if;
    if exists (select 1 from public.riders where user_id = v_user) then raise exception 'already_a_rider'; end if;
    insert into public.riders (user_id, full_name, phone, whatsapp_number, vehicle, photo_path, is_active)
    values (v_user, v_name, v_phone, v_wa, nullif(left(trim(coalesce(p_vehicle, '')), 80), ''), p_photo_path, coalesce(p_active, true))
    returning id into v_id;
  else
    if coalesce(p_active, true) = false and exists (select 1 from public.deliveries where rider_id = p_rider_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way')) then
      raise exception 'rider_has_active_deliveries';
    end if;
    update public.riders set full_name = v_name, phone = v_phone, whatsapp_number = v_wa,
      vehicle = nullif(left(trim(coalesce(p_vehicle, '')), 80), ''),
      photo_path = coalesce(p_photo_path, photo_path), is_active = coalesce(p_active, is_active)
    where id = p_rider_id returning id into v_id;
    if v_id is null then raise exception 'rider_not_found'; end if;
  end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_rider_id is null then 'rider_added' else 'rider_updated' end, 'rider', v_id, jsonb_build_object('name', v_name));
  return v_id;
end $$;

create or replace function public.admin_set_rider_active(p_rider_id uuid, p_active boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if not p_active and exists (select 1 from public.deliveries where rider_id = p_rider_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way')) then
    raise exception 'rider_has_active_deliveries';
  end if;
  update public.riders set is_active = p_active where id = p_rider_id;
  if not found then raise exception 'rider_not_found'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_active then 'rider_activated' else 'rider_deactivated' end, 'rider', p_rider_id, '{}'::jsonb);
end $$;

-- riders with their workload: busy = has a live delivery
create or replace function public.admin_riders_overview()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'user_id', r.user_id, 'full_name', r.full_name, 'phone', r.phone, 'whatsapp_number', r.whatsapp_number,
      'vehicle', r.vehicle, 'photo_path', r.photo_path, 'is_active', r.is_active, 'email', p.email,
      'active_deliveries', (select count(*) from public.deliveries d where d.rider_id = r.id and d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way')),
      'completed_deliveries', (select count(*) from public.deliveries d where d.rider_id = r.id and d.status = 'delivered')
    ) order by r.full_name)
    from public.riders r join public.profiles p on p.id = r.user_id), '[]'::jsonb);
end $$;

-- paid orders the seller has confirmed that still have no live rider
create or replace function public.admin_delivery_queue()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id, 'order_number', o.order_number, 'status', o.status, 'total', o.total, 'currency', o.currency,
      'delivery_name', o.delivery_name, 'delivery_phone', o.delivery_phone, 'delivery_address', o.delivery_address,
      'shop_name', s.shop_name, 'created_at', o.created_at,
      'last_rejection', (select d.reject_reason from public.deliveries d where d.order_id = o.id and d.status = 'rejected' order by d.created_at desc limit 1)
    ) order by o.created_at)
    from public.orders o join public.sellers s on s.id = o.seller_id
    where o.payment_status = 'paid' and o.status in ('confirmed', 'processing')
      and not exists (select 1 from public.deliveries d where d.order_id = o.id and d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way'))), '[]'::jsonb);
end $$;

-- 8. Admin: assign / reassign ----------------------------------------------------------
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

  -- reassignment: close the live delivery first
  if exists (select 1 from public.deliveries where order_id = p_order_id and rider_id = p_rider_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way')) then
    raise exception 'rider_already_assigned';
  end if;
  update public.deliveries set status = 'reassigned' where order_id = p_order_id and status in ('assigned', 'accepted', 'picked_up', 'on_the_way');

  insert into public.deliveries (order_id, rider_id, assigned_by, estimated_delivery_at)
  values (p_order_id, p_rider_id, auth.uid(), case when p_eta_minutes is null then null else now() + make_interval(mins => p_eta_minutes) end)
  returning id into v_id;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'rider_assigned', 'order', p_order_id, jsonb_build_object('rider_id', p_rider_id));
  return v_id;
end $$;

-- 9. Rider: own deliveries and status updates -------------------------------------------------
create or replace function public.rider_deliveries()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rider uuid;
begin
  select id into v_rider from public.riders where user_id = auth.uid() and is_active;
  if v_rider is null then raise exception 'not_a_rider'; end if;
  return coalesce((
    select jsonb_agg(x order by (x->>'assigned_at') desc) from (
      select jsonb_build_object(
        'delivery_id', d.id, 'status', d.status, 'assigned_at', d.assigned_at, 'accepted_at', d.accepted_at,
        'picked_up_at', d.picked_up_at, 'delivered_at', d.delivered_at, 'estimated_delivery_at', d.estimated_delivery_at,
        'order_number', o.order_number, 'total', o.total, 'currency', o.currency, 'order_status', o.status,
        'payment_status', o.payment_status,
        -- contact and address details only while the delivery is yours and still relevant
        'customer_name',   case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then o.delivery_name end,
        'customer_phone',  case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then o.delivery_phone end,
        'customer_address',case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then o.delivery_address end,
        'note',            case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way') then o.note end,
        'shop_name', s.shop_name,
        'pickup_address', case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered') then nullif(concat_ws(', ', s.address_line, s.city, s.state), '') end,
        'shop_whatsapp', case when d.status in ('assigned', 'accepted', 'picked_up', 'on_the_way') then s.whatsapp_number end,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.product_name, 'quantity', i.quantity)), '[]'::jsonb) from public.order_items i where i.order_id = o.id)
      ) as x
      from public.deliveries d join public.orders o on o.id = d.order_id join public.sellers s on s.id = o.seller_id
      where d.rider_id = v_rider
    ) q), '[]'::jsonb);
end $$;

create or replace function public.rider_update_delivery(p_delivery_id uuid, p_action text, p_reason text default null, p_eta_minutes integer default null)
returns void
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
    update public.deliveries set status = 'delivered', delivered_at = now(), on_the_way_at = coalesce(on_the_way_at, now()) where id = d.id;
    update public.orders set status = 'delivered', updated_at = now() where id = d.order_id and status = 'shipped';
  else
    raise exception 'invalid_delivery_action';
  end if;
end $$;

-- 10. Customer / seller / admin: tracking for orders they are allowed to see -----------------------
-- Rider contact details appear only after the rider has accepted the delivery.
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
      'rider_photo_path',case when d.status in ('accepted', 'picked_up', 'on_the_way', 'delivered') then r.photo_path end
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

-- 11. Notifications -------------------------------------------------------------------------------------
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
end $$;

-- 12. Permissions -------------------------------------------------------------------------------------
revoke all on function
  public.is_rider(), public.admin_save_rider(uuid, text, text, text, text, text, text, boolean),
  public.admin_set_rider_active(uuid, boolean), public.admin_riders_overview(), public.admin_delivery_queue(),
  public.admin_assign_rider(uuid, uuid, integer), public.rider_deliveries(), public.rider_update_delivery(uuid, text, text, integer),
  public.order_delivery_info(uuid[]), public.mark_notifications_read(uuid[]),
  public.update_order_status(uuid, public.order_status)
from public, anon;
grant execute on function
  public.is_rider(), public.admin_save_rider(uuid, text, text, text, text, text, text, boolean),
  public.admin_set_rider_active(uuid, boolean), public.admin_riders_overview(), public.admin_delivery_queue(),
  public.admin_assign_rider(uuid, uuid, integer), public.rider_deliveries(), public.rider_update_delivery(uuid, text, text, integer),
  public.order_delivery_info(uuid[]), public.mark_notifications_read(uuid[]),
  public.update_order_status(uuid, public.order_status)
to authenticated;

-- 13. Rider photos: public to read, only an admin can upload ---------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rider-photos', 'rider-photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "rider_photos_public_read" on storage.objects for select using (bucket_id = 'rider-photos');
create policy "rider_photos_admin_insert" on storage.objects for insert with check (bucket_id = 'rider-photos' and public.is_admin());
create policy "rider_photos_admin_update" on storage.objects for update using (bucket_id = 'rider-photos' and public.is_admin());
create policy "rider_photos_admin_delete" on storage.objects for delete using (bucket_id = 'rider-photos' and public.is_admin());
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

-- =====================================================================
-- 0012_delete_account.sql
-- =====================================================================
-- 0012: "Delete my account" that is safe for a marketplace that handles money.
-- Orders, payments and payouts must stay traceable, so the account is ANONYMISED and LOCKED, not erased:
--   * name, phone, email, address are wiped from the profile; cart and notifications are removed;
--   * the login is banned, the shop (if any) is suspended and its products hidden, rider access is switched off;
--   * saved bank details are removed;
--   * order, payment and payout records stay (they are required for accounting) but no longer show personal data.
-- Deletion is refused while money or a delivery is still in progress.

-- The profile guard stops people changing role / blocked / email. This function is the only place that may.
create or replace function public.guard_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() and coalesce(current_setting('fm.deleting', true), '') <> '1' then
    if new.role is distinct from old.role then raise exception 'role_change_forbidden'; end if;
    if new.is_blocked is distinct from old.is_blocked or new.blocked_reason is distinct from old.blocked_reason then raise exception 'role_change_forbidden'; end if;
    new.email := old.email;
  end if;
  if new.id is distinct from old.id then raise exception 'id_change_forbidden'; end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.delete_my_account()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_seller uuid;
  v_rider uuid;
  o record;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select role into v_role from public.profiles where id = v_uid;
  if v_role is null then raise exception 'no_profile'; end if;
  if v_role = 'admin' then raise exception 'admin_cannot_delete'; end if;
  if exists (select 1 from public.profiles where id = v_uid and is_blocked) then raise exception 'account_blocked'; end if;

  -- Orders still in progress block deletion (only never-paid pending orders are cancelled automatically below).
  if exists (select 1 from public.orders where customer_id = v_uid and status not in ('delivered', 'cancelled')
             and not (status = 'pending' and payment_status <> 'paid')) then
    raise exception 'open_orders';
  end if;

  select id into v_seller from public.sellers where owner_id = v_uid;
  if v_seller is not null and exists (
    select 1 from public.orders where seller_id = v_seller and payment_status = 'paid' and status not in ('delivered', 'cancelled')) then
    raise exception 'seller_open_orders';
  end if;

  select id into v_rider from public.riders where user_id = v_uid;
  if v_rider is not null then
    if exists (select 1 from public.deliveries where rider_id = v_rider and status in ('assigned', 'accepted', 'picked_up', 'on_the_way')) then
      raise exception 'rider_open_deliveries';
    end if;
    if exists (select 1 from public.rider_withdrawals where rider_id = v_rider and status in ('requested', 'processing')) then
      raise exception 'rider_open_withdrawal';
    end if;
    if public.rider_balance(v_rider) <> 0 then raise exception 'rider_has_balance'; end if;
  end if;

  -- Orders that were never paid are cancelled (this also puts stock back).
  for o in select id from public.orders where customer_id = v_uid and status = 'pending' and payment_status <> 'paid' loop
    perform public.cancel_my_order(o.id);
  end loop;

  delete from public.cart_items where customer_id = v_uid;
  delete from public.notifications where user_id = v_uid;

  if v_seller is not null then
    update public.sellers set status = 'suspended' where id = v_seller;
    update public.products set is_active = false where seller_id = v_seller;
    delete from public.seller_payout_accounts where seller_id = v_seller;
  end if;
  if v_rider is not null then
    update public.riders set is_active = false where id = v_rider;
    delete from public.rider_payout_accounts where rider_id = v_rider;
  end if;

  perform set_config('fm.deleting', '1', true);
  update public.profiles
     set full_name = 'Deleted user', phone = null, email = null, address_line = null, city = null, state = null,
         is_blocked = true, blocked_reason = 'Account deleted by the user'
   where id = v_uid;
  perform set_config('fm.deleting', '', true);

  -- Lock the login so it can never sign in again.
  update auth.users set banned_until = 'infinity', raw_user_meta_data = '{}'::jsonb where id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ===== 0013_buyer_protection.sql =====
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

-- ===== 0014_seller_reviews.sql =====
-- 0014: Seller reviews.
-- Only the buyer of a delivered, paid order can review that order's shop, once. Anyone can read reviews of active shops
-- (through functions that show only the reviewer's first name and last initial). Admins can remove abusive reviews.

create table if not exists public.seller_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id) on delete cascade,
  seller_id uuid not null references public.sellers (id) on delete cascade,
  customer_id uuid references public.profiles (id) on delete set null,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists seller_reviews_seller_idx on public.seller_reviews (seller_id, created_at desc);

alter table public.seller_reviews enable row level security;
-- No direct writes from the app: reviews are created only by submit_review().
drop policy if exists "reviews_customer_read_own" on public.seller_reviews;
create policy "reviews_customer_read_own" on public.seller_reviews for select to authenticated using (customer_id = auth.uid());
drop policy if exists "reviews_seller_read" on public.seller_reviews;
create policy "reviews_seller_read" on public.seller_reviews for select to authenticated
  using (exists (select 1 from public.sellers s where s.id = seller_id and s.owner_id = auth.uid()));
drop policy if exists "reviews_admin_read" on public.seller_reviews;
create policy "reviews_admin_read" on public.seller_reviews for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.seller_reviews from anon, authenticated;

create or replace function public.submit_review(p_order_id uuid, p_rating int, p_comment text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_id uuid; v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'invalid_rating'; end if;
  if v_comment is not null and char_length(v_comment) > 500 then raise exception 'review_too_long'; end if;
  select * into v_order from public.orders where id = p_order_id and customer_id = auth.uid();
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status <> 'delivered' or v_order.payment_status <> 'paid' then raise exception 'review_not_allowed'; end if;
  if exists (select 1 from public.seller_reviews where order_id = p_order_id) then raise exception 'already_reviewed'; end if;
  insert into public.seller_reviews (order_id, seller_id, customer_id, rating, comment)
  values (p_order_id, v_order.seller_id, auth.uid(), p_rating, v_comment) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.submit_review(uuid, int, text) from public, anon;
grant execute on function public.submit_review(uuid, int, text) to authenticated;

-- Average and count for one shop (active shops only).
create or replace function public.seller_review_summary(p_seller uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('average', coalesce(round(avg(r.rating)::numeric, 1), 0), 'count', count(r.id))
  from public.sellers s left join public.seller_reviews r on r.seller_id = s.id
  where s.id = p_seller and s.status = 'active'
$$;
revoke all on function public.seller_review_summary(uuid) from public;
grant execute on function public.seller_review_summary(uuid) to anon, authenticated;

-- Latest reviews for one shop. Reviewer shown as "First L." only.
create or replace function public.list_seller_reviews(p_seller uuid, p_limit int default 20)
returns table (id uuid, rating smallint, comment text, reviewer text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.rating, r.comment,
    coalesce(nullif(case when p.full_name is null or p.full_name = 'Deleted user' then null
      else split_part(btrim(p.full_name), ' ', 1)
        || case when position(' ' in btrim(p.full_name)) > 0 then ' ' || upper(left(split_part(btrim(p.full_name), ' ', 2), 1)) || '.' else '' end end, ''), 'Customer') as reviewer,
    r.created_at
  from public.seller_reviews r
  join public.sellers s on s.id = r.seller_id and s.status = 'active'
  left join public.profiles p on p.id = r.customer_id
  where r.seller_id = p_seller
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;
revoke all on function public.list_seller_reviews(uuid, int) from public;
grant execute on function public.list_seller_reviews(uuid, int) to anon, authenticated;

-- Admin removes a review (logged).
create or replace function public.admin_delete_review(p_review uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v public.seller_reviews;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  delete from public.seller_reviews where id = p_review returning * into v;
  if not found then raise exception 'review_not_found'; end if;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), 'review_deleted', 'review', p_review, jsonb_build_object('seller_id', v.seller_id, 'rating', v.rating, 'reason', p_reason));
end $$;
revoke all on function public.admin_delete_review(uuid, text) from public, anon;
grant execute on function public.admin_delete_review(uuid, text) to authenticated;

-- ===== 0015_product_videos.sql =====
-- 0015: Product videos, main photo choice, caption.
-- Videos live in their own public bucket 'product-videos' (MP4 / MOV, 50 MB each, which is the Supabase free-plan maximum).
-- A poster (first-frame picture) is stored in 'product-images' so product pages show a light picture and only download the
-- video when a customer taps play. Sellers can write only inside a folder named after their own user id.

create table if not exists public.product_videos (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  storage_path text not null,            -- path inside the 'product-videos' bucket
  poster_path text,                      -- optional path inside the 'product-images' bucket
  content_type text not null check (content_type in ('video/mp4', 'video/quicktime')),
  size_bytes bigint check (size_bytes is null or (size_bytes > 0 and size_bytes <= 52428800)),
  caption text check (caption is null or char_length(caption) <= 80),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists product_videos_product_idx on public.product_videos (product_id, sort_order);

alter table public.product_videos enable row level security;
drop policy if exists "product_videos_public_read" on public.product_videos;
create policy "product_videos_public_read" on public.product_videos
  for select using (exists (select 1 from public.products p where p.id = product_id));
drop policy if exists "product_videos_owner_write" on public.product_videos;
create policy "product_videos_owner_write" on public.product_videos
  for all
  using (exists (select 1 from public.products p join public.sellers s on s.id = p.seller_id where p.id = product_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.products p join public.sellers s on s.id = p.seller_id where p.id = product_id and s.owner_id = auth.uid()));

-- At most 3 videos per product.
create or replace function public.enforce_video_limit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.product_videos where product_id = new.product_id) >= 3 then
    raise exception 'video_limit_reached';
  end if;
  return new;
end $$;
drop trigger if exists product_videos_limit on public.product_videos;
create trigger product_videos_limit before insert on public.product_videos
  for each row execute function public.enforce_video_limit();

-- A video's files must sit inside the product owner's own folder (blocks pointing a row at someone else's file).
create or replace function public.check_video_paths()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  select s.owner_id into v_owner from public.products p join public.sellers s on s.id = p.seller_id where p.id = new.product_id;
  if v_owner is null or split_part(new.storage_path, '/', 1) <> v_owner::text
     or (new.poster_path is not null and split_part(new.poster_path, '/', 1) <> v_owner::text) then
    raise exception 'invalid_media_path';
  end if;
  return new;
end $$;
drop trigger if exists product_videos_paths on public.product_videos;
create trigger product_videos_paths before insert or update of storage_path, poster_path on public.product_videos
  for each row execute function public.check_video_paths();

-- Same protection for photos (existing rows are not affected).
create or replace function public.check_image_path()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  select s.owner_id into v_owner from public.products p join public.sellers s on s.id = p.seller_id where p.id = new.product_id;
  if v_owner is null or split_part(new.storage_path, '/', 1) <> v_owner::text then
    raise exception 'invalid_media_path';
  end if;
  return new;
end $$;
drop trigger if exists product_images_paths on public.product_images;
create trigger product_images_paths before insert or update of storage_path on public.product_images
  for each row execute function public.check_image_path();

-- Choose the main photo (the first one shown on cards and product pages). Atomic: renumbers all photos of the product.
create or replace function public.set_main_product_image(p_image uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_product uuid;
begin
  select pi.product_id into v_product
  from public.product_images pi join public.products p on p.id = pi.product_id join public.sellers s on s.id = p.seller_id
  where pi.id = p_image and s.owner_id = auth.uid();
  if v_product is null then raise exception 'not_found'; end if;
  update public.product_images pi set sort_order = r.n
  from (select id, row_number() over (order by (id = p_image) desc, sort_order, id) - 1 as n
        from public.product_images where product_id = v_product) r
  where pi.id = r.id;
end $$;
revoke all on function public.set_main_product_image(uuid) from public, anon;
grant execute on function public.set_main_product_image(uuid) to authenticated;

-- Storage bucket for videos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-videos', 'product-videos', true, 52428800, array['video/mp4', 'video/quicktime'])
on conflict (id) do update set public = true, file_size_limit = 52428800, allowed_mime_types = array['video/mp4', 'video/quicktime'];

drop policy if exists "product_videos_bucket_public_read" on storage.objects;
create policy "product_videos_bucket_public_read" on storage.objects for select using (bucket_id = 'product-videos');
drop policy if exists "product_videos_bucket_owner_write" on storage.objects;
create policy "product_videos_bucket_owner_write" on storage.objects
  for insert with check (bucket_id = 'product-videos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "product_videos_bucket_owner_delete" on storage.objects;
create policy "product_videos_bucket_owner_delete" on storage.objects
  for delete using (bucket_id = 'product-videos' and (storage.foldername(name))[1] = auth.uid()::text);
