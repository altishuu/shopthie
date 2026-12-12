-- A5: Owner-only local product photographs. Content is synthetic local fixture data,
-- not hosted storage. Rows are immutable keys; replacement deletes the old bytes atomically.
begin;
create table shopthie_private.catalog_product_images (
  product_id text not null,
  asset_key uuid primary key,
  position smallint not null check (position between 0 and 3),
  content_base64 text not null check (char_length(content_base64) between 1 and 1048576),
  width integer not null check (width between 1 and 4096),
  height integer not null check (height between 1 and 4096),
  alt text not null check (char_length(alt) between 1 and 160),
  credit text not null check (char_length(credit) between 1 and 160),
  draft boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  unique(product_id, draft, position)
);
create index catalog_product_images_product_order on shopthie_private.catalog_product_images(product_id, draft, position);
create table shopthie_private.catalog_product_image_revisions (
  product_id text not null, draft boolean not null, revision integer not null default 0 check (revision >= 0),
  primary key (product_id, draft)
);
alter table shopthie_private.catalog_product_images enable row level security;
revoke all on shopthie_private.catalog_product_images from public, anon, authenticated, service_role;
alter table shopthie_private.catalog_product_image_revisions enable row level security;
revoke all on shopthie_private.catalog_product_image_revisions from public, anon, authenticated, service_role;

create function shopthie_private.catalog_image_gate(p_product text, p_draft boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select shopthie_private.catalog_can_edit()
    and (p_draft or exists(select 1 from shopthie_private.catalog_products e where e.id = p_product));
$$;

create function shopthie_private.catalog_image_rows(p_product text, p_draft boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('revision', coalesce((select r.revision from shopthie_private.catalog_product_image_revisions r where r.product_id=p_product and r.draft=p_draft), 0), 'images', coalesce(jsonb_agg(jsonb_build_object(
    'key', i.asset_key::text, 'position', i.position, 'width', i.width, 'height', i.height, 'alt', i.alt, 'credit', i.credit
  ) order by i.position), '[]'::jsonb)) from shopthie_private.catalog_product_images i
  where i.product_id = p_product and i.draft = p_draft;
$$;
create function public.shopthie_fixture_gallery(p_product text, p_draft boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p_draft and shopthie_private.catalog_can_edit()
    or not p_draft and exists(select 1 from shopthie_private.catalog_products p where p.id=p_product)
    then shopthie_private.catalog_image_rows(p_product, p_draft) end;
$$;

create function shopthie_private.catalog_image_change(
  p_product text, p_draft boolean, p_revision integer, p_operation text, p_key uuid, p_next uuid,
  p_content_base64 text, p_width integer, p_height integer, p_alt text, p_credit text
) returns text language plpgsql volatile security definer set search_path = '' as $$
declare current_count integer; old_position smallint; current_revision integer; begin
  if not shopthie_private.catalog_image_gate(p_product,p_draft) then raise insufficient_privilege; end if;
  if p_revision is null or p_revision < 0 or p_product is null or p_operation not in ('add','remove','replace','up','down') then return 'invalid'; end if;
  insert into shopthie_private.catalog_product_image_revisions(product_id,draft) values(p_product,p_draft) on conflict do nothing;
  select revision into current_revision from shopthie_private.catalog_product_image_revisions where product_id=p_product and draft=p_draft for update;
  if p_revision <> current_revision then return 'stale'; end if;
  if p_operation in ('add','replace') and (p_content_base64 is null or p_width is null or p_height is null or p_alt is null or p_credit is null) then return 'invalid'; end if;
  select count(*) into current_count from shopthie_private.catalog_product_images where product_id=p_product and draft=p_draft;
  if p_operation='add' then
    if current_count >= 4 or p_next is null or char_length(p_content_base64) > 1048576 then return case when current_count >= 4 then 'full' else 'invalid' end; end if;
    insert into shopthie_private.catalog_product_images(product_id,asset_key,position,content_base64,width,height,alt,credit,draft)
      values(p_product,p_next,current_count,p_content_base64,p_width,p_height,p_alt,p_credit,p_draft);
  elsif p_operation='remove' then
    delete from shopthie_private.catalog_product_images where product_id=p_product and draft=p_draft and asset_key=p_key;
    if not found then return 'invalid'; end if;
  elsif p_operation='replace' then
    select position into old_position from shopthie_private.catalog_product_images where product_id=p_product and draft=p_draft and asset_key=p_key for update;
    if old_position is null or p_next is null then return 'invalid'; end if;
    delete from shopthie_private.catalog_product_images where asset_key=p_key;
    insert into shopthie_private.catalog_product_images(product_id,asset_key,position,content_base64,width,height,alt,credit,draft)
      values(p_product,p_next,old_position,p_content_base64,p_width,p_height,p_alt,p_credit,p_draft);
  else
    if p_key is null then return 'invalid'; end if;
    select position into old_position from shopthie_private.catalog_product_images where product_id=p_product and draft=p_draft and asset_key=p_key;
    if old_position is null then return 'invalid'; end if;
    if old_position = 0 and p_operation='up' or old_position = current_count - 1 and p_operation='down' then return 'invalid'; end if;
    update shopthie_private.catalog_product_images set position = 3
      where product_id=p_product and draft=p_draft and position = old_position + case when p_operation='up' then -1 else 1 end;
    if not found then return 'invalid'; end if;
    update shopthie_private.catalog_product_images set position = old_position + case when p_operation='up' then -1 else 1 end where asset_key=p_key;
  end if;
  update shopthie_private.catalog_product_images set position = row_number - 1 from (
    select asset_key, row_number() over(order by position) row_number from shopthie_private.catalog_product_images where product_id=p_product and draft=p_draft
  ) ordered where catalog_product_images.asset_key=ordered.asset_key;
  update shopthie_private.catalog_product_image_revisions set revision=revision+1 where product_id=p_product and draft=p_draft;
  return 'saved';
exception when unique_violation then return 'invalid';
end; $$;
create function public.shopthie_fixture_gallery_change(p_product text,p_draft boolean,p_revision integer,p_operation text,p_key uuid,p_next uuid,p_photo jsonb)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_image_change(p_product,p_draft,p_revision,p_operation,p_key,p_next,p_photo->>'content', (p_photo->>'width')::integer,(p_photo->>'height')::integer,p_photo->>'alt',p_photo->>'credit');
$$;
create function public.shopthie_fixture_photo(p_key uuid,p_draft boolean default false)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_draft and shopthie_private.catalog_can_edit() or not p_draft and exists(select 1 from shopthie_private.catalog_product_images i join shopthie_private.catalog_products p on p.id=i.product_id where i.asset_key=p_key and not i.draft) then (select content_base64 from shopthie_private.catalog_product_images where asset_key=p_key) end;
$$;
-- Published images are promoted atomically with the existing draft publication update.
create function shopthie_private.promote_catalog_images() returns trigger language plpgsql security definer set search_path = '' as $$ begin
  if new.published_id is not null and old.published_id is null then update shopthie_private.catalog_product_images set draft=false where product_id=new.id and draft=true; end if; return new; end; $$;
create trigger catalog_promote_images after update of published_id on shopthie_private.catalog_product_entries for each row execute function shopthie_private.promote_catalog_images();
revoke all on function public.shopthie_fixture_gallery(text,boolean), public.shopthie_fixture_gallery_change(text,boolean,integer,text,uuid,uuid,jsonb), public.shopthie_fixture_photo(uuid,boolean) from public, anon, authenticated;
grant execute on function public.shopthie_fixture_gallery(text,boolean), public.shopthie_fixture_gallery_change(text,boolean,integer,text,uuid,uuid,jsonb), public.shopthie_fixture_photo(uuid,boolean) to authenticated;
grant execute on function public.shopthie_fixture_gallery(text,boolean), public.shopthie_fixture_photo(uuid,boolean) to anon;
commit;
