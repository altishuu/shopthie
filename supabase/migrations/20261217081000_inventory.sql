-- One pool. The ledger is the balance: no mutable counter, no demo seed.
begin;
set local lock_timeout = '1s';
insert into shopthie_private.app_modules(id,enabled) values ('inventory',false);
insert into shopthie_private.app_module_dependencies values ('inventory','product_catalog');

create table shopthie_private.inventory_adjustments (
  product_id text references shopthie_private.catalog_products(id),
  variant_id text,
  revision integer check (revision > 0),
  quantity integer not null check (quantity between 0 and 999999),
  reason text not null check (reason in ('initial_count','received','correction','damaged')),
  actor_id uuid not null,
  recorded_at timestamptz not null,
  primary key(product_id,variant_id,revision)
);
alter table shopthie_private.inventory_adjustments enable row level security;

-- The original option identifiers are fixed by the storefront. Both publication
-- paths assign exactly one Standard option; never expose unfinished entries.
create view shopthie_private.inventory_balances with (security_invoker=true) as
  with options(product_id,variant_id) as (
    select id,id || '-' || suffix from (values
      ('apple-airpods-max','photographed'), ('bose-quietcomfort-25','photographed'),
      ('apple-airpods-pro-2nd-gen','photographed'), ('jbl-flip-3','photographed'),
      ('sonos-play-1','photographed'), ('google-pixel-8','128gb'), ('google-pixel-8','256gb'),
      ('apple-iphone-15','128gb'), ('apple-iphone-15','256gb'), ('apple-iphone-15','512gb')
    ) as original(id,suffix)
    union all select published_id,'standard' from shopthie_private.catalog_product_entries where published_id is not null
  )
  select o.product_id,o.variant_id,p.name,coalesce(a.revision,0) revision,coalesce(a.quantity,0) quantity
  from options o join shopthie_private.catalog_products p on p.id=o.product_id
  left join lateral (
    select revision,quantity from shopthie_private.inventory_adjustments
    where product_id=o.product_id and variant_id=o.variant_id order by revision desc limit 1
  ) a on true;
revoke all on shopthie_private.inventory_adjustments,shopthie_private.inventory_balances from public,anon,authenticated,service_role;

create function shopthie_private.inventory_enabled() returns boolean
language sql stable security invoker set search_path='' as $$
  select count(*)=2 and bool_and(enabled) from shopthie_private.app_modules where id in ('inventory','product_catalog');
$$;
revoke all on function shopthie_private.inventory_enabled() from public,anon,authenticated,service_role;

-- Visibility and availability share one MVCC snapshot. Hide even option IDs on tombstones.
create function public.shopthie_inventory_snapshot() returns jsonb
language sql stable security definer set search_path='' as $$
  select case when shopthie_private.inventory_enabled() then
    jsonb_agg(case when item ? 'hidden' then item else item || jsonb_build_object('stock',availability.stock) end)
  end
  from jsonb_array_elements(public.shopthie_catalog_snapshot_v3()) as catalog(item)
  left join (
    select product_id,jsonb_object_agg(variant_id,least(5,quantity)) stock
    from shopthie_private.inventory_balances group by product_id
  ) availability on availability.product_id=item->>'id';
$$;
revoke all on function public.shopthie_inventory_snapshot() from public,anon,authenticated,service_role;
grant execute on function public.shopthie_inventory_snapshot() to anon,authenticated;

-- Generation zero is reserved for the MFA-fresh Owner. Every other actor must
-- prove the independent inventory grant on this session, not just staff entry.
create function shopthie_private.inventory_lock(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' or auth.uid() is null
    or auth.jwt()->>'is_anonymous'='true' or p_session is null or p_generation is null then
    raise insufficient_privilege using message='inventory_denied';
  end if;
  if p_generation=0 then
    proof := shopthie_private.staff_lock(auth.uid(),null,false);
    if proof->>'session' is distinct from p_session::text or shopthie_private.catalog_can_edit() is not true then
      raise insufficient_privilege using message='inventory_denied';
    end if;
    proof := proof || jsonb_build_object('subject',auth.uid());
  else
    proof := shopthie_private.work_lock(p_session,'inventory',p_generation);
  end if;
  if proof is null or not shopthie_private.inventory_enabled() then
    raise insufficient_privilege using message='inventory_denied';
  end if;
  return proof;
end;
$$;

create function shopthie_private.inventory_editor(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' set timezone='UTC' as $$
declare proof jsonb := shopthie_private.inventory_lock(p_session,p_generation); result jsonb;
begin
  select jsonb_agg(to_jsonb(b) || jsonb_build_object('history',coalesce((
    select jsonb_agg(h order by h.revision desc) from (
      select revision,quantity,reason,recorded_at from shopthie_private.inventory_adjustments
      where product_id=b.product_id and variant_id=b.variant_id order by revision desc limit 5
    ) h),'[]'::jsonb)) order by b.product_id,b.variant_id)
    into result from shopthie_private.inventory_balances b;
  if shopthie_private.inventory_lock(p_session,p_generation) is distinct from proof then
    raise insufficient_privilege using message='inventory_denied'; end if;
  return result;
end;
$$;
create function public.shopthie_inventory_editor(p_session uuid,p_generation integer) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select shopthie_private.inventory_editor(p_session,p_generation);
$$;

create function shopthie_private.inventory_adjust(p_session uuid,p_generation integer,p_id text,p_variant text,
  p_revision integer,p_quantity numeric,p_reason text) returns text
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare
  proof jsonb := shopthie_private.inventory_lock(p_session,p_generation);
  balance shopthie_private.inventory_balances;
  expected shopthie_private.inventory_adjustments;
begin
  if p_id is null or p_variant is null or p_revision is null or p_revision not between 0 and 2147483646
    or p_quantity is null or p_quantity not between 0 and 999999 or trunc(p_quantity)<>p_quantity
    or p_reason is null or p_reason not in ('initial_count','received','correction','damaged') then return 'invalid'; end if;
  -- Lock the stable parent even for the very first count. Read the ledger only
  -- after that wait, in a new READ COMMITTED statement.
  perform from shopthie_private.catalog_products where id=p_id for update;
  if not found then return 'invalid'; end if;
  if shopthie_private.inventory_lock(p_session,p_generation) is distinct from proof then
    raise insufficient_privilege using message='inventory_denied'; end if;
  select * into balance from shopthie_private.inventory_balances where product_id=p_id and variant_id=p_variant;
  if not found then return 'invalid'; end if;
  if balance.revision<>p_revision then return 'stale'; end if;
  if balance.quantity=p_quantity then return 'unchanged'; end if;
  expected := row(p_id,p_variant,p_revision+1,p_quantity, p_reason,auth.uid(),clock_timestamp());
  insert into shopthie_private.inventory_adjustments values (expected.*);
  if not found or not exists (select from shopthie_private.inventory_adjustments a where a is not distinct from expected)
    or not exists (select from shopthie_private.inventory_balances b where b.product_id=p_id and b.variant_id=p_variant
      and b.revision=expected.revision and b.quantity=expected.quantity)
    or shopthie_private.inventory_lock(p_session,p_generation) is distinct from proof then
    raise exception 'inventory_unconfirmed'; end if;
  return 'saved';
end;
$$;
create function public.shopthie_inventory_adjust(p_session uuid,p_generation integer,p_id text,p_variant text,
  p_revision integer,p_quantity numeric,p_reason text) returns text
language sql volatile security invoker set search_path='' as $$
  select shopthie_private.inventory_adjust(p_session,p_generation,p_id,p_variant,p_revision,p_quantity,p_reason);
$$;
revoke all on function shopthie_private.inventory_lock(uuid,integer),
  shopthie_private.inventory_editor(uuid,integer),public.shopthie_inventory_editor(uuid,integer),
  shopthie_private.inventory_adjust(uuid,integer,text,text,integer,numeric,text),
  public.shopthie_inventory_adjust(uuid,integer,text,text,integer,numeric,text) from public,anon,authenticated,service_role;
grant execute on function shopthie_private.inventory_editor(uuid,integer),public.shopthie_inventory_editor(uuid,integer),
  shopthie_private.inventory_adjust(uuid,integer,text,text,integer,numeric,text),
  public.shopthie_inventory_adjust(uuid,integer,text,text,integer,numeric,text) to authenticated;
commit;
