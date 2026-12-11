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
