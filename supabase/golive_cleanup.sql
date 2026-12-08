-- =====================================================================
-- GO-LIVE CLEANUP  (run ONCE, only when you are ready to start with real customers)
-- Deletes ALL orders, payments and carts created during testing.
-- It does NOT delete users, shops, products, plans, categories or payout accounts.
-- This cannot be undone. Check the numbers it prints before and after.
-- =====================================================================
select (select count(*) from public.orders) as orders_before,
       (select count(*) from public.payments) as payments_before;

begin;
delete from public.payment_orders;
delete from public.payments;
delete from public.order_items;
-- the lock trigger only blocks edits, deletes are fine
delete from public.orders;
delete from public.cart_items;
commit;

select (select count(*) from public.orders) as orders_after,
       (select count(*) from public.payments) as payments_after;
