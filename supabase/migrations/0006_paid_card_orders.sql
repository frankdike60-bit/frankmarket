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
