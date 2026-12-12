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
