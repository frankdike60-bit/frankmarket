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
