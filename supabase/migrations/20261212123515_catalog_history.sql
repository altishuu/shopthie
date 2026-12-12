-- A7: read only the existing catalog audit records, without actor identifiers.
begin;

create index catalog_audit_history_order
  on shopthie_private.catalog_audit (created_at desc, product_id desc, revision desc);

create function shopthie_private.catalog_history(p_before_product text, p_before_revision integer)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  before_time timestamptz;
  result jsonb;
begin
  if not shopthie_private.catalog_can_edit() then
    raise insufficient_privilege using message = 'Catalog history is unavailable.';
  end if;
  if (p_before_product is null) <> (p_before_revision is null) then
    raise invalid_parameter_value using message = 'Invalid catalog history cursor.';
  end if;
  if p_before_product is not null then
    if char_length(p_before_product) not between 1 and 80 or p_before_revision < 1
      or p_before_product collate "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      raise invalid_parameter_value using message = 'Invalid catalog history cursor.';
    end if;
    select a.created_at into before_time from shopthie_private.catalog_audit a
    where a.product_id = p_before_product and a.revision = p_before_revision;
    if not found then
      raise invalid_parameter_value using message = 'Invalid catalog history cursor.';
    end if;
  end if;

  -- The audit writers use finite clock timestamps. Resolve the cursor server-side
  -- so the URL contains no timestamps and ordering keeps full database precision.
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', page.product_id, 'revision', page.revision,
    'changed_fields', page.changed_fields,
    'created_at', to_char(page.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  ) order by page.created_at desc, page.product_id desc, page.revision desc), '[]'::jsonb)
  into result from (
    select a.product_id, a.revision, a.changed_fields, a.created_at
    from shopthie_private.catalog_audit a
    where (a.created_at, a.product_id, a.revision) <
      (coalesce(before_time, 'infinity'::timestamptz), p_before_product, p_before_revision)
    order by a.created_at desc, a.product_id desc, a.revision desc
    limit 21 -- 20 visible rows plus one lookahead, no caller-supplied limit.
  ) page;
  return result;
end;
$$;

create function public.shopthie_catalog_history(p_before_product text, p_before_revision integer)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select shopthie_private.catalog_history(p_before_product, p_before_revision);
$$;

revoke all on function
  shopthie_private.catalog_history(text, integer), public.shopthie_catalog_history(text, integer)
  from public, anon, authenticated, service_role;
grant execute on function
  shopthie_private.catalog_history(text, integer), public.shopthie_catalog_history(text, integer)
  to authenticated;

commit;
