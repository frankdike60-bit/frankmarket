-- FrankMarket initial schema. Run in Supabase > SQL Editor (or via the Supabase CLI).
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
