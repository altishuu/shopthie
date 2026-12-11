-- A1: mutable display fields only. Install and verify guest reads before enabling edits.
begin;

insert into shopthie_private.app_modules (id, enabled) values ('product_catalog', false);
insert into shopthie_private.app_module_dependencies (module_id, depends_on) values
  ('product_catalog', 'identity'), ('product_catalog', 'access'), ('product_catalog', 'audit');
insert into shopthie_private.app_permissions (id, module_id) values ('catalog.edit', 'product_catalog');
insert into shopthie_private.app_role_permissions (role_id, permission_id) values ('owner', 'catalog.edit');

create table shopthie_private.catalog_products (
  id text primary key,
  name text not null check (char_length(name) between 1 and 120 and name !~ U&'[\0001-\001f\007f-\009f]'),
  description text not null check (char_length(description) between 1 and 2000 and replace(description, chr(10), '') !~ U&'[\0001-\001f\007f-\009f]'),
  price_minor integer not null check (price_minor between 0 and 9999999),
  revision integer not null default 0 check (revision >= 0)
);
insert into shopthie_private.catalog_products (id, name, description, price_minor) values
  ('apple-airpods-max', 'AirPods Max', 'A sculptural over-ear silhouette for your listening corner. Explore two views of the photographed model in this demo collection. Mock USD price and stock; not a live offer.', 44900),
  ('bose-quietcomfort-25', 'QuietComfort 25', 'A familiar travel companion, shown with its cable and rounded ear cups. An archival design chosen for our listening edit. Mock USD price and stock; not a live offer.', 15900),
  ('apple-airpods-pro-2nd-gen', 'AirPods Pro (2nd generation)', 'Small in the frame, considered in the details. This listening edit presents the photographed earbuds beside their case. Mock USD price and stock; not a live offer.', 19900),
  ('google-pixel-8', 'Pixel 8', 'Rose brings a softer note to the everyday carry. Explore the photographed Pixel 8 with a choice of demo storage selections. Mock USD price and stock; not a live offer.', 54900),
  ('apple-iphone-15', 'iPhone 15', 'A straightforward addition to the everyday edit. Compare storage selections while the gallery retains the same photographed finish. Mock USD price and stock; not a live offer.', 64900),
  ('jbl-flip-3', 'Flip 3', 'A compact cylinder with a place on the weekend shelf. This photographed Flip 3 adds a casual note to the speaker collection. Mock USD price and stock; not a live offer.', 7900),
  ('sonos-play-1', 'PLAY:1', 'A quiet visual presence for a favorite shelf. The photographed PLAY:1 joins our home-listening edit with a simple, familiar profile. Mock USD price and stock; not a live offer.', 14900);

-- Catalog events are not operational support events and are not in its viewer.
create table shopthie_private.catalog_audit (
  product_id text not null references shopthie_private.catalog_products(id),
  revision integer not null check (revision > 0),
  actor_id uuid not null,
  changed_fields text[] not null check (cardinality(changed_fields) > 0),
  created_at timestamptz not null,
  primary key (product_id, revision)
);
alter table shopthie_private.catalog_products enable row level security;
alter table shopthie_private.catalog_audit enable row level security;
revoke all on shopthie_private.catalog_products, shopthie_private.catalog_audit from public, anon, authenticated, service_role;

-- Guest access requires no private schema USAGE or identity lookup. Expose only display fields.
create function public.shopthie_catalog_public()
returns table (id text, name text, description text, price_minor integer, currency text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.description, p.price_minor, 'USD'::text
  from shopthie_private.catalog_products p;
$$;
revoke all on function public.shopthie_catalog_public() from public, anon, authenticated, service_role;
grant execute on function public.shopthie_catalog_public() to anon, authenticated;

create function shopthie_private.catalog_can_edit() returns boolean
language sql stable set search_path = '' as $$
  select shopthie_private.has_permission('catalog.edit') and exists (
    select 1 from shopthie_private.staff_entry() s where s.role = 'owner'
  );
$$;
revoke all on function shopthie_private.catalog_can_edit() from public, anon, authenticated, service_role;

create function shopthie_private.catalog_editor()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  return query select p.id, p.name, p.description, p.price_minor, 'USD'::text, p.revision
    from shopthie_private.catalog_products p;
end;
$$;
create function public.shopthie_catalog_editor()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer)
language sql stable security invoker set search_path = '' as $$
  select * from shopthie_private.catalog_editor();
$$;

create function shopthie_private.catalog_update(
  p_id text, p_revision integer, p_name text, p_description text, p_price_minor integer
) returns text
language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  previous shopthie_private.catalog_products;
  updated shopthie_private.catalog_products;
  expected shopthie_private.catalog_audit;
  recorded shopthie_private.catalog_audit;
  -- Match application trim/control semantics independent of the database locale.
  whitespace constant text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
  control constant text := U&'[\0001-\001f\007f-\009f]';
  v_name text := btrim(p_name, whitespace);
  v_description text := btrim(replace(p_description, E'\r\n', E'\n'), whitespace);
  fields text[] := array[]::text[];
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if p_id is null or char_length(p_id) not between 1 and 80
    or p_revision is null or p_revision < 0
    or v_name is null or char_length(v_name) not between 1 and 120 or v_name ~ control
    or v_description is null or char_length(v_description) not between 1 and 2000
    or replace(v_description, chr(10), '') ~ control
    or p_price_minor is null or p_price_minor not between 0 and 9999999 then
    return 'invalid';
  end if;

  select p.* into previous from shopthie_private.catalog_products p where p.id = p_id for update;
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if previous.id is null then return 'invalid'; end if;
  if previous.revision <> p_revision then return 'stale'; end if;
  if previous.name <> v_name then fields := array_append(fields, 'name'); end if;
  if previous.description <> v_description then fields := array_append(fields, 'description'); end if;
  if previous.price_minor <> p_price_minor then fields := array_append(fields, 'price_minor'); end if;
  if cardinality(fields) = 0 then return 'unchanged'; end if;

  expected := row(p_id, previous.revision + 1, auth.uid(), fields, clock_timestamp());
  update shopthie_private.catalog_products p set
    name = v_name, description = v_description, price_minor = p_price_minor, revision = expected.revision
    where id = p_id returning p.* into updated;
  if updated is distinct from row(p_id, v_name, v_description, p_price_minor, expected.revision)::shopthie_private.catalog_products then
    raise exception 'Catalog edit could not be recorded.';
  end if;
  insert into shopthie_private.catalog_audit values (expected.*) returning * into recorded;
  if recorded is distinct from expected or not exists (
    select 1 from shopthie_private.catalog_audit a
    where a.product_id = p_id and a.revision = expected.revision and a is not distinct from expected
  ) then
    raise exception 'Catalog edit could not be recorded.';
  end if;
  return 'saved';
end;
$$;
create function public.shopthie_catalog_update(
  p_id text, p_revision integer, p_name text, p_description text, p_price_minor integer
) returns text
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_update(p_id, p_revision, p_name, p_description, p_price_minor);
$$;
revoke all on function
  shopthie_private.catalog_editor(), public.shopthie_catalog_editor(),
  shopthie_private.catalog_update(text, integer, text, text, integer),
  public.shopthie_catalog_update(text, integer, text, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function
  shopthie_private.catalog_editor(), public.shopthie_catalog_editor(),
  shopthie_private.catalog_update(text, integer, text, text, integer),
  public.shopthie_catalog_update(text, integer, text, text, integer)
  to authenticated;

commit;
