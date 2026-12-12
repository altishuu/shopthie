-- A2: reversible visibility for existing products. No capability is enabled here.
begin;

-- Keep the A1 row type intact: its edit routine compares whole product rows.
create table shopthie_private.catalog_hidden_products (
  product_id text primary key references shopthie_private.catalog_products(id)
);
alter table shopthie_private.catalog_hidden_products enable row level security;
revoke all on shopthie_private.catalog_hidden_products from public, anon, authenticated, service_role;

-- The legacy endpoint must never expose hidden display fields either.
create or replace function public.shopthie_catalog_public()
returns table (id text, name text, description text, price_minor integer, currency text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.description, p.price_minor, 'USD'::text
  from shopthie_private.catalog_products p
  where not exists (
    select 1 from shopthie_private.catalog_hidden_products h where h.product_id = p.id
  );
$$;

-- A complete snapshot distinguishes deliberately hidden, previously public IDs
-- from partial provider results without returning hidden product data.
create function public.shopthie_catalog_snapshot() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    case when h.product_id is not null then jsonb_build_object('id', p.id, 'hidden', true)
    else jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description,
                            'price_minor', p.price_minor, 'currency', 'USD') end
  ), '[]'::jsonb)
  from shopthie_private.catalog_products p
  left join shopthie_private.catalog_hidden_products h on h.product_id = p.id;
$$;
revoke all on function public.shopthie_catalog_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.shopthie_catalog_snapshot() to anon, authenticated;

create function shopthie_private.catalog_editor_v2()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer, hidden boolean)
language sql stable security definer set search_path = '' as $$
  select p.*, h.product_id is not null
  from shopthie_private.catalog_editor() p
  left join shopthie_private.catalog_hidden_products h on h.product_id = p.id;
$$;
create function public.shopthie_catalog_editor_v2()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer, hidden boolean)
language sql stable security invoker set search_path = '' as $$
  select * from shopthie_private.catalog_editor_v2();
$$;

create function shopthie_private.catalog_set_visibility(p_id text, p_revision integer, p_hidden boolean)
returns text language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  previous shopthie_private.catalog_products;
  updated shopthie_private.catalog_products;
  expected shopthie_private.catalog_audit;
  recorded shopthie_private.catalog_audit;
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if p_id is null or char_length(p_id) not between 1 and 80
    or p_revision is null or p_revision < 0 or p_hidden is null then
    return 'invalid';
  end if;

  -- Serialize with A1 display edits, and recheck live authorization after waiting.
  select p.* into previous from shopthie_private.catalog_products p where p.id = p_id for update;
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog editing is unavailable.';
  end if;
  if previous.id is null then return 'invalid'; end if;
  if previous.revision <> p_revision then return 'stale'; end if;
  if p_hidden = exists (
    select 1 from shopthie_private.catalog_hidden_products h where h.product_id = p_id
  ) then return 'unchanged'; end if;

  expected := row(p_id, previous.revision + 1, auth.uid(),
    array[case when p_hidden then 'hidden' else 'restored' end], clock_timestamp());
  previous.revision := expected.revision;
  update shopthie_private.catalog_products p set revision = expected.revision
    where p.id = p_id returning p.* into updated;
  if updated is distinct from previous then
    raise exception 'Catalog visibility could not be recorded.';
  end if;
  if p_hidden then
    insert into shopthie_private.catalog_hidden_products values (p_id);
  else
    delete from shopthie_private.catalog_hidden_products h where h.product_id = p_id;
  end if;
  insert into shopthie_private.catalog_audit values (expected.*) returning * into recorded;
  if recorded is distinct from expected or not exists (
    select 1 from shopthie_private.catalog_audit a
    where a.product_id = p_id and a.revision = expected.revision and a is not distinct from expected
  ) or p_hidden <> exists (
    select 1 from shopthie_private.catalog_hidden_products h where h.product_id = p_id
  ) then
    raise exception 'Catalog visibility could not be recorded.';
  end if;
  return 'saved';
end;
$$;
create function public.shopthie_catalog_set_visibility(p_id text, p_revision integer, p_hidden boolean)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_set_visibility(p_id, p_revision, p_hidden);
$$;
revoke all on function
  shopthie_private.catalog_editor_v2(), public.shopthie_catalog_editor_v2(),
  shopthie_private.catalog_set_visibility(text, integer, boolean),
  public.shopthie_catalog_set_visibility(text, integer, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  shopthie_private.catalog_editor_v2(), public.shopthie_catalog_editor_v2(),
  shopthie_private.catalog_set_visibility(text, integer, boolean),
  public.shopthie_catalog_set_visibility(text, integer, boolean)
  to authenticated;

commit;
