-- A6: feature existing collection routes on the home page, without changing the catalog.
begin;

create table shopthie_private.featured_collections (
  singleton boolean primary key default true check (singleton),
  slugs text[] not null default array['headphones', 'earbuds', 'smartphones', 'speakers'],
  revision integer not null default 0 check (revision >= 0)
);
insert into shopthie_private.featured_collections default values;
alter table shopthie_private.featured_collections enable row level security;
revoke all on shopthie_private.featured_collections from public, anon, authenticated, service_role;

create function public.shopthie_featured_collections() returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(f.slugs) from shopthie_private.featured_collections f where f.singleton;
$$;

create function shopthie_private.featured_collections_editor() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  return (select jsonb_build_object('slugs', f.slugs, 'revision', f.revision)
          from shopthie_private.featured_collections f where f.singleton);
end;
$$;

create function shopthie_private.featured_collections_save(p_revision integer, p_slugs text[])
returns text
language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  previous shopthie_private.featured_collections;
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if p_revision is null or p_revision < 0 or p_slugs is null or cardinality(p_slugs) > 4
    or (cardinality(p_slugs) > 0 and (array_ndims(p_slugs) <> 1 or array_lower(p_slugs, 1) <> 1))
    or not (p_slugs <@ array['headphones', 'earbuds', 'smartphones', 'speakers']::text[])
    or cardinality(p_slugs) <> (select count(distinct slug) from unnest(p_slugs) as item(slug)) then
    return 'invalid';
  end if;

  select f.* into previous from shopthie_private.featured_collections f where f.singleton for update;
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if previous.singleton is null then raise exception 'Featured collections are unavailable.'; end if;
  if previous.revision <> p_revision then return 'stale'; end if;
  if previous.slugs = p_slugs then return 'unchanged'; end if;
  update shopthie_private.featured_collections f
    set slugs = p_slugs, revision = previous.revision + 1 where f.singleton;
  return 'saved';
end;
$$;

create function public.shopthie_featured_collections_editor() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select shopthie_private.featured_collections_editor();
$$;

create function public.shopthie_featured_collections_save(p_revision integer, p_slugs text[])
returns text
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.featured_collections_save(p_revision, p_slugs);
$$;

revoke all on function public.shopthie_featured_collections(),
  public.shopthie_featured_collections_editor(), shopthie_private.featured_collections_editor(),
  public.shopthie_featured_collections_save(integer, text[]),
  shopthie_private.featured_collections_save(integer, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.shopthie_featured_collections() to anon, authenticated;
grant execute on function
  public.shopthie_featured_collections_editor(), shopthie_private.featured_collections_editor(),
  public.shopthie_featured_collections_save(integer, text[]),
  shopthie_private.featured_collections_save(integer, text[])
  to authenticated;

commit;
