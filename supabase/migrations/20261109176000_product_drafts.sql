-- A3: keep drafts out of the catalog (and all existing public/commerce reads)
-- until publication commits. Do not enable the existing feature capability.
begin;

create table shopthie_private.catalog_product_entries (
  id text primary key check (char_length(id) between 1 and 80 and id collate "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  revision integer not null default 0 check (revision >= 0),
  name text check (char_length(name) between 1 and 120 and name !~ U&'[\0001-\001f\007f-\009f]'),
  description text check (char_length(description) between 1 and 2000 and replace(description, chr(10), '') !~ U&'[\0001-\001f\007f-\009f]'),
  price_minor integer check (price_minor between 0 and 9999999),
  brand text check (char_length(brand) between 1 and 80 and brand !~ U&'[\0001-\001f\007f-\009f]'),
  category text check (category in ('headphones', 'earbuds', 'smartphones', 'speakers')),
  demo_stock integer check (demo_stock between 0 and 5),
  published_id text unique references shopthie_private.catalog_products(id),
  check (published_id is null or (published_id = id and brand is not null and category is not null
    and demo_stock is not null and name is null and description is null and price_minor is null))
);
alter table shopthie_private.catalog_product_entries enable row level security;
revoke all on shopthie_private.catalog_product_entries from public, anon, authenticated, service_role;

create function shopthie_private.catalog_drafts()
returns table (id text, revision integer, name text, description text, price_minor integer,
  brand text, category text, demo_stock integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  return query select d.id, d.revision, d.name, d.description, d.price_minor, d.brand, d.category, d.demo_stock
    from shopthie_private.catalog_product_entries d where d.published_id is null order by d.id collate "C";
end;
$$;

create function public.shopthie_catalog_drafts()
returns table (id text, revision integer, name text, description text, price_minor integer,
  brand text, category text, demo_stock integer)
language sql stable security invoker set search_path = '' as $$
  select * from shopthie_private.catalog_drafts();
$$;

create function shopthie_private.catalog_draft_save(
  p_id text, p_revision integer, p_name text, p_description text, p_price_minor integer,
  p_brand text, p_category text, p_demo_stock integer
) returns text
language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  whitespace constant text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
  v_name text := nullif(btrim(p_name, whitespace), '');
  v_description text := nullif(btrim(replace(p_description, E'\r\n', E'\n'), whitespace), '');
  v_brand text := nullif(btrim(p_brand, whitespace), '');
  previous shopthie_private.catalog_product_entries;
  expected shopthie_private.catalog_product_entries;
  saved shopthie_private.catalog_product_entries;
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if p_id is null or char_length(p_id) not between 1 and 80 or p_id collate "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or p_revision < 0 then return 'invalid'; end if;

  if p_revision is null then
    if exists (select 1 from shopthie_private.catalog_products p where p.id = p_id) then
      return 'taken';
    end if;
    expected := row(p_id, 0, v_name, v_description, p_price_minor, v_brand, p_category, p_demo_stock, null);
    insert into shopthie_private.catalog_product_entries values (expected.*)
      on conflict (id) do nothing returning * into saved;
    if not shopthie_private.catalog_can_edit() then
      raise insufficient_privilege using message = 'Catalog editing is unavailable.';
    end if;
    if saved.id is null then return 'taken'; end if;
  else
    select d.* into previous from shopthie_private.catalog_product_entries d where d.id = p_id for update;
    if not shopthie_private.catalog_can_edit() then
      raise insufficient_privilege using message = 'Catalog editing is unavailable.';
    end if;
    if previous.id is null or previous.published_id is not null or previous.revision <> p_revision then
      return 'stale';
    end if;
    expected := row(p_id, p_revision, v_name, v_description, p_price_minor, v_brand, p_category, p_demo_stock, null);
    if expected is not distinct from previous then return 'unchanged'; end if;
    expected.revision := previous.revision + 1;
    update shopthie_private.catalog_product_entries d set revision = expected.revision, name = v_name,
      description = v_description, price_minor = p_price_minor, brand = v_brand, category = p_category,
      demo_stock = p_demo_stock where d.id = p_id returning d.* into saved;
  end if;
  if saved is distinct from expected then raise exception 'Draft could not be saved.'; end if;
  return 'saved';
exception when check_violation then return 'invalid';
end;
$$;

create function public.shopthie_catalog_draft_save(
  p_id text, p_revision integer, p_name text, p_description text, p_price_minor integer,
  p_brand text, p_category text, p_demo_stock integer
) returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_draft_save(p_id, p_revision, p_name, p_description, p_price_minor,
    p_brand, p_category, p_demo_stock);
$$;

create function shopthie_private.catalog_draft_publish(p_id text, p_revision integer)
returns text language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  draft shopthie_private.catalog_product_entries;
  product shopthie_private.catalog_products;
  event shopthie_private.catalog_audit;
  recorded shopthie_private.catalog_audit;
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if p_id is null or char_length(p_id) not between 1 and 80 or p_id collate "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or p_revision is null or p_revision < 0 then return 'invalid'; end if;
  select d.* into draft from shopthie_private.catalog_product_entries d where d.id = p_id for update;
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if draft.id is null or draft.published_id is not null or draft.revision <> p_revision then
    return 'stale';
  end if;
  if draft.name is null or draft.description is null or draft.price_minor is null or draft.brand is null
    or draft.category is null or draft.demo_stock is null then return 'incomplete'; end if;

  -- New public products start their own catalog revision at 1. The draft
  -- revision is only a compare-and-swap token for the private preview.
  insert into shopthie_private.catalog_products values (p_id, draft.name, draft.description, draft.price_minor, 1)
    returning * into product;
  update shopthie_private.catalog_product_entries d set published_id = d.id,
    name = null, description = null, price_minor = null where d.id = p_id;
  event := row(p_id, 1, auth.uid(), array['published'], clock_timestamp());
  insert into shopthie_private.catalog_audit values (event.*) returning * into recorded;
  if product is distinct from row(p_id, draft.name, draft.description, draft.price_minor, 1)::shopthie_private.catalog_products
    or recorded is distinct from event or not exists (
      select 1 from shopthie_private.catalog_audit a where a.product_id = p_id and a.revision = 1 and a is not distinct from event
    ) or not exists (
      select 1 from shopthie_private.catalog_product_entries d where d.published_id = p_id
        and d.brand = draft.brand and d.category = draft.category and d.demo_stock = draft.demo_stock
    ) then raise exception 'Catalog publication could not be recorded.'; end if;
  return 'saved';
end;
$$;

create function public.shopthie_catalog_draft_publish(p_id text, p_revision integer)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_draft_publish(p_id, p_revision);
$$;

-- A published product joins the same catalog used by visibility, display edits,
-- history and account wishlists. Hidden rows still expose only the ID marker.
create function public.shopthie_catalog_snapshot_v3() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(case when d.published_id is null or item ? 'hidden' then item else
    item || jsonb_build_object('brand', d.brand, 'category', d.category, 'demo_stock', d.demo_stock) end), '[]'::jsonb)
  from jsonb_array_elements(public.shopthie_catalog_snapshot_v2()) as snapshot(item)
  left join shopthie_private.catalog_product_entries d on d.published_id = item->>'id';
$$;

revoke all on function public.shopthie_catalog_snapshot_v3() from public, anon, authenticated, service_role;
grant execute on function public.shopthie_catalog_snapshot_v3() to anon, authenticated;
revoke all on function shopthie_private.catalog_drafts(), public.shopthie_catalog_drafts(),
  shopthie_private.catalog_draft_save(text,integer,text,text,integer,text,text,integer),
  public.shopthie_catalog_draft_save(text,integer,text,text,integer,text,text,integer),
  shopthie_private.catalog_draft_publish(text,integer), public.shopthie_catalog_draft_publish(text,integer)
  from public, anon, authenticated, service_role;
grant execute on function shopthie_private.catalog_drafts(), public.shopthie_catalog_drafts(),
  shopthie_private.catalog_draft_save(text,integer,text,text,integer,text,text,integer),
  public.shopthie_catalog_draft_save(text,integer,text,text,integer,text,text,integer),
  shopthie_private.catalog_draft_publish(text,integer), public.shopthie_catalog_draft_publish(text,integer)
  to authenticated;
commit;
