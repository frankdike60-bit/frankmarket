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
