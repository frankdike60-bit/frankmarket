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
