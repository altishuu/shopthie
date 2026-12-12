-- A5 follow-up: defer gallery position uniqueness so reorder swaps can use a
-- temporary duplicate position before the function normalizes positions.
begin;
alter table shopthie_private.catalog_product_images
  drop constraint if exists catalog_product_images_product_id_draft_position_key;
alter table shopthie_private.catalog_product_images
  add constraint catalog_product_images_product_id_draft_position_key
  unique (product_id, draft, position) deferrable initially deferred;

create or replace function shopthie_private.catalog_image_change(
  p_product text, p_draft boolean, p_revision integer, p_operation text, p_key uuid, p_next uuid,
  p_content_base64 text, p_width integer, p_height integer, p_alt text, p_credit text
) returns text language plpgsql volatile security definer set search_path = '' as $$
declare current_count integer; old_position smallint; current_revision integer; adjacent_position smallint; begin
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
    adjacent_position := old_position + case when p_operation='up' then -1 else 1 end;
    update shopthie_private.catalog_product_images set position = old_position
      where product_id=p_product and draft=p_draft and position = adjacent_position;
    if not found then return 'invalid'; end if;
    update shopthie_private.catalog_product_images set position = adjacent_position
      where product_id=p_product and draft=p_draft and asset_key=p_key;
  end if;
  update shopthie_private.catalog_product_images set position = row_number - 1 from (
    select asset_key, row_number() over(order by position) row_number from shopthie_private.catalog_product_images where product_id=p_product and draft=p_draft
  ) ordered where catalog_product_images.asset_key=ordered.asset_key;
  update shopthie_private.catalog_product_image_revisions set revision=revision+1 where product_id=p_product and draft=p_draft;
  return 'saved';
exception when unique_violation then return 'invalid';
end; $$;
commit;
