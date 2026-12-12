-- A4: publish only source-verified headphone specifications. No capability is enabled here.
begin;

-- Store only publication choices, not a second copy of the sourced claims.
create function shopthie_private.catalog_spec_keys(p_id text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_id
    when 'apple-airpods-max' then array['chip', 'noise_control']
    when 'bose-quietcomfort-25' then array['noise_control', 'battery']
  end;
$$;
revoke all on function shopthie_private.catalog_spec_keys(text) from public, anon, authenticated, service_role;

create function shopthie_private.catalog_valid_spec_omissions(p_id text, p_omitted text[]) returns boolean
language sql immutable set search_path = '' as $$
  select shopthie_private.catalog_spec_keys(p_id) is not null and p_omitted is not null
    and p_omitted = array(
      select k from unnest(shopthie_private.catalog_spec_keys(p_id)) with ordinality as keys(k, n)
      where k = any(p_omitted) order by n
    );
$$;
revoke all on function shopthie_private.catalog_valid_spec_omissions(text, text[]) from public, anon, authenticated, service_role;

create table shopthie_private.catalog_spec_omissions (
  product_id text primary key references shopthie_private.catalog_products(id),
  omitted_specs text[] not null,
  check (shopthie_private.catalog_valid_spec_omissions(product_id, omitted_specs))
);
alter table shopthie_private.catalog_spec_omissions enable row level security;
revoke all on shopthie_private.catalog_spec_omissions from public, anon, authenticated, service_role;

-- Retain the older endpoints' row shapes. The new public endpoint keeps hidden tombstones intact.
create function public.shopthie_catalog_snapshot_v2() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(case when item ? 'hidden' then item else
    item || jsonb_build_object('omitted_specs', coalesce(s.omitted_specs, '{}'::text[])) end), '[]'::jsonb)
  from jsonb_array_elements(public.shopthie_catalog_snapshot()) as snapshot(item)
  left join shopthie_private.catalog_spec_omissions s on s.product_id = item->>'id';
$$;
revoke all on function public.shopthie_catalog_snapshot_v2() from public, anon, authenticated, service_role;
grant execute on function public.shopthie_catalog_snapshot_v2() to anon, authenticated;

create function shopthie_private.catalog_editor_v3()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer, hidden boolean, omitted_specs text[])
language sql stable security definer set search_path = '' as $$
  select p.*, coalesce(s.omitted_specs, '{}'::text[])
  from shopthie_private.catalog_editor_v2() p
  left join shopthie_private.catalog_spec_omissions s on s.product_id = p.id;
$$;
create function public.shopthie_catalog_editor_v3()
returns table (id text, name text, description text, price_minor integer, currency text, revision integer, hidden boolean, omitted_specs text[])
language sql stable security invoker set search_path = '' as $$
  select * from shopthie_private.catalog_editor_v3();
$$;

create function shopthie_private.catalog_set_specs(p_id text, p_revision integer, p_omitted text[])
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
create function public.shopthie_catalog_set_specs(p_id text, p_revision integer, p_omitted text[])
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_set_specs(p_id, p_revision, p_omitted);
$$;
revoke all on function
  shopthie_private.catalog_editor_v3(), public.shopthie_catalog_editor_v3(),
  shopthie_private.catalog_set_specs(text, integer, text[]), public.shopthie_catalog_set_specs(text, integer, text[])
  from public, anon, authenticated, service_role;
grant execute on function
  shopthie_private.catalog_editor_v3(), public.shopthie_catalog_editor_v3(),
  shopthie_private.catalog_set_specs(text, integer, text[]), public.shopthie_catalog_set_specs(text, integer, text[])
  to authenticated;

commit;
