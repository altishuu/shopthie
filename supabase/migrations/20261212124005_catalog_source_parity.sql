begin;
create or replace function shopthie_private.catalog_editor_v3()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer, hidden boolean, omitted_specs text[])
language sql stable security definer set search_path = '' as $$
  select p.*, coalesce(s.omitted_specs, '{}'::text[])
  from shopthie_private.catalog_editor_v2() p
  left join shopthie_private.catalog_spec_omissions s on s.product_id = p.id;
$$;
create or replace function shopthie_private.catalog_set_specs(p_id text, p_revision integer, p_omitted text[])
returns text language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  previous shopthie_private.catalog_products;
  updated shopthie_private.catalog_products;
  old_omissions text[];
  fields text[];
  expected shopthie_private.catalog_audit;
  recorded shopthie_private.catalog_audit;
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if p_revision is null or p_revision < 0
    or not shopthie_private.catalog_valid_spec_omissions(p_id, p_omitted) then
    return 'invalid';
  end if;

  select p.* into previous from shopthie_private.catalog_products p where p.id = p_id for update;
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if previous.id is null then return 'invalid'; end if;
  if previous.revision <> p_revision then return 'stale'; end if;
  select s.omitted_specs into old_omissions from shopthie_private.catalog_spec_omissions s where s.product_id = p_id;
  old_omissions := coalesce(old_omissions, '{}'::text[]);
  if old_omissions = p_omitted then return 'unchanged'; end if;

  fields := array(select 'specification.' || k
    from unnest(shopthie_private.catalog_spec_keys(p_id)) with ordinality as keys(k, n)
    where (k = any(old_omissions)) <> (k = any(p_omitted)) order by n);
  expected := row(p_id, previous.revision + 1, auth.uid(), fields, clock_timestamp());
  previous.revision := expected.revision;
  update shopthie_private.catalog_products p set revision = expected.revision
    where p.id = p_id returning p.* into updated;
  if updated is distinct from previous then
    raise exception 'Catalog specifications could not be recorded.';
  end if;
  insert into shopthie_private.catalog_spec_omissions values (p_id, p_omitted)
    on conflict (product_id) do update set omitted_specs = excluded.omitted_specs;
  insert into shopthie_private.catalog_audit values (expected.*) returning * into recorded;
  if recorded is distinct from expected or not exists (
    select 1 from shopthie_private.catalog_audit a
    where a.product_id = p_id and a.revision = expected.revision and a is not distinct from expected
  ) or not exists (
    select 1 from shopthie_private.catalog_spec_omissions s
    where s.product_id = p_id and s.omitted_specs = p_omitted
  ) then
    raise exception 'Catalog specifications could not be recorded.';
  end if;
  return 'saved';
end;
$$;
create or replace function public.shopthie_featured_collections_save(p_revision integer, p_slugs text[])
returns text
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.featured_collections_save(p_revision, p_slugs);
$$;
create or replace function shopthie_private.catalog_draft_save(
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
commit;
