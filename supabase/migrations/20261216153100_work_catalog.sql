-- Independent Admin operations. No change to catalog.edit, C4 or the Owner editor.
begin;
set local lock_timeout = '1s';

-- Also the internal gate for future inventory actions. Call inside a checked
-- definer BEFORE locking the resource, then compare the proof after waits and DML.
create function shopthie_private.work_lock(p_session uuid, p_scope text, p_generation integer) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  proof jsonb := shopthie_private.work_access();
begin
  if proof is null or proof->>'role' <> 'admin' or p_session is null or proof->>'session' <> p_session::text
    or p_generation is null or proof->'grants'->p_scope is distinct from to_jsonb(p_generation) then
    raise insufficient_privilege using message = 'work_denied';
  end if;
  lock table shopthie_private.app_modules, shopthie_private.app_module_dependencies,
    shopthie_private.app_permissions, shopthie_private.app_role_permissions in share mode nowait;
  perform from shopthie_private.app_accounts where user_id = actor for share nowait;
  perform from shopthie_private.app_user_roles where user_id = actor for share nowait;
  perform from auth.users where id = actor for share nowait;
  perform from auth.sessions where id = p_session and user_id = actor for share nowait;
  perform from auth.mfa_factors where id = (proof->>'factor')::uuid and user_id = actor for share nowait;
  perform from shopthie_private.work_grants where user_id = actor and scope = p_scope for share nowait;
  if not found or shopthie_private.work_access() is distinct from proof then
    raise insufficient_privilege using message = 'work_denied';
  end if;
  return proof;
end;
$$;

create function shopthie_private.work_catalog(p_session uuid, p_scope text, p_generation integer) returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  proof jsonb := shopthie_private.work_lock(p_session,p_scope,p_generation);
  result jsonb;
begin
  if p_scope = 'publish' then
    select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'name',name,'description',description,
      'price_minor',price_minor,'brand',brand,'category',category,'demo_stock',demo_stock) order by id collate "C")
      into result from shopthie_private.catalog_product_entries where published_id is null;
  elsif p_scope in ('copy','pricing') then
    select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'name',name) ||
      case when p_scope = 'copy' then jsonb_build_object('description',description)
        else jsonb_build_object('price_minor',price_minor) end order by id collate "C")
      into result from shopthie_private.catalog_products;
  else raise insufficient_privilege using message = 'work_denied';
  end if;
  if shopthie_private.work_access() is distinct from proof then raise insufficient_privilege using message = 'work_denied'; end if;
  return coalesce(result,'[]'::jsonb);
end;
$$;
create function public.shopthie_work_catalog(p_session uuid, p_scope text, p_generation integer) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.work_catalog(p_session,p_scope,p_generation);
$$;

-- Internal only: the checked entry points below fix both scope and input shape.
create function shopthie_private.work_edit(p_session uuid, p_scope text, p_generation integer,
  p_id text, p_revision integer, p_name text, p_description text, p_price_minor numeric) returns text
language plpgsql volatile security invoker set search_path = '' as $$
declare
  proof jsonb := shopthie_private.work_lock(p_session,p_scope,p_generation);
  previous shopthie_private.catalog_products;
  expected shopthie_private.catalog_products;
  event shopthie_private.catalog_audit;
  fields text[] := '{}';
  whitespace constant text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
  control constant text := U&'[\0001-\001f\007f-\009f]';
begin
  if p_id is null or char_length(p_id) not between 1 and 80 or p_revision is null or p_revision < 0 then return 'invalid'; end if;
  select * into previous from shopthie_private.catalog_products where id = p_id for update;
  if shopthie_private.work_access() is distinct from proof then raise insufficient_privilege using message = 'work_denied'; end if;
  if previous.id is null or previous.revision <> p_revision then return 'stale'; end if;
  expected := previous;
  if p_scope = 'copy' then
    expected.name := btrim(p_name,whitespace);
    expected.description := btrim(replace(p_description,E'\r\n',E'\n'),whitespace);
    if expected.name is null or char_length(expected.name) not between 1 and 120 or expected.name ~ control
      or expected.description is null or char_length(expected.description) not between 1 and 2000
      or replace(expected.description,chr(10),'') ~ control then return 'invalid'; end if;
    if previous.name <> expected.name then fields := array_append(fields,'name'); end if;
    if previous.description <> expected.description then fields := array_append(fields,'description'); end if;
  elsif p_scope = 'pricing' then
    if p_price_minor is null or p_price_minor not between 0 and 9999999 or trunc(p_price_minor) <> p_price_minor then return 'invalid'; end if;
    expected.price_minor := p_price_minor;
    if previous.price_minor <> expected.price_minor then fields := array['price_minor']; end if;
  else raise insufficient_privilege using message = 'work_denied';
  end if;
  if cardinality(fields) = 0 then return 'unchanged'; end if;
  expected.revision := p_revision + 1;
  event := row(p_id,expected.revision,auth.uid(),fields,clock_timestamp());
  update shopthie_private.catalog_products set name = expected.name, description = expected.description,
    price_minor = expected.price_minor, revision = expected.revision where id = p_id;
  insert into shopthie_private.catalog_audit values (event.*);
  if not exists (select from shopthie_private.catalog_products p where p is not distinct from expected)
    or not exists (select from shopthie_private.catalog_audit a where a is not distinct from event)
    or shopthie_private.work_access() is distinct from proof then raise exception 'work_unconfirmed'; end if;
  return 'saved';
end;
$$;
create function shopthie_private.work_copy(p_session uuid,p_generation integer,p_id text,p_revision integer,p_name text,p_description text)
returns text language sql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
  select shopthie_private.work_edit(p_session,'copy',p_generation,p_id,p_revision,p_name,p_description,null);
$$;
create function public.shopthie_work_copy(p_session uuid,p_generation integer,p_id text,p_revision integer,p_name text,p_description text)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.work_copy(p_session,p_generation,p_id,p_revision,p_name,p_description);
$$;
create function shopthie_private.work_price(p_session uuid,p_generation integer,p_id text,p_revision integer,p_price_minor numeric)
returns text language sql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
  select shopthie_private.work_edit(p_session,'pricing',p_generation,p_id,p_revision,null,null,p_price_minor);
$$;
create function public.shopthie_work_price(p_session uuid,p_generation integer,p_id text,p_revision integer,p_price_minor numeric)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.work_price(p_session,p_generation,p_id,p_revision,p_price_minor);
$$;

-- No draft-edit or commerce inputs. The existing published_id trigger promotes images.
create function shopthie_private.work_publish(p_session uuid,p_generation integer,p_id text,p_revision integer)
returns text language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  proof jsonb := shopthie_private.work_lock(p_session,'publish',p_generation);
  draft shopthie_private.catalog_product_entries;
  product shopthie_private.catalog_products;
  event shopthie_private.catalog_audit;
begin
  if p_id is null or char_length(p_id) not between 1 and 80 or p_id collate "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or p_revision is null or p_revision < 0 then return 'invalid'; end if;
  select * into draft from shopthie_private.catalog_product_entries where id = p_id for update;
  if shopthie_private.work_access() is distinct from proof then raise insufficient_privilege using message = 'work_denied'; end if;
  if draft.id is null or draft.published_id is not null or draft.revision <> p_revision then return 'stale'; end if;
  if draft.name is null or draft.description is null or draft.price_minor is null or draft.brand is null
    or draft.category is null or draft.demo_stock is null then return 'incomplete'; end if;
  product := row(p_id,draft.name,draft.description,draft.price_minor,1);
  event := row(p_id,1,auth.uid(),array['published'],clock_timestamp());
  insert into shopthie_private.catalog_products values (product.*);
  draft.published_id := p_id;
  draft.name := null;
  draft.description := null;
  draft.price_minor := null;
  update shopthie_private.catalog_product_entries set published_id = p_id, name = null, description = null,
    price_minor = null where id = p_id;
  insert into shopthie_private.catalog_audit values (event.*);
  if not exists (select from shopthie_private.catalog_products p where p is not distinct from product)
    or not exists (select from shopthie_private.catalog_product_entries d where d is not distinct from draft)
    or not exists (select from shopthie_private.catalog_audit a where a is not distinct from event)
    or shopthie_private.work_access() is distinct from proof then raise exception 'work_unconfirmed'; end if;
  return 'saved';
end;
$$;
create function public.shopthie_work_publish(p_session uuid,p_generation integer,p_id text,p_revision integer)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.work_publish(p_session,p_generation,p_id,p_revision);
$$;

revoke all on function shopthie_private.work_lock(uuid,text,integer),
  shopthie_private.work_publish(uuid,integer,text,integer), public.shopthie_work_publish(uuid,integer,text,integer),
  shopthie_private.work_edit(uuid,text,integer,text,integer,text,text,numeric),
  shopthie_private.work_catalog(uuid,text,integer), public.shopthie_work_catalog(uuid,text,integer),
  shopthie_private.work_copy(uuid,integer,text,integer,text,text), public.shopthie_work_copy(uuid,integer,text,integer,text,text),
  shopthie_private.work_price(uuid,integer,text,integer,numeric), public.shopthie_work_price(uuid,integer,text,integer,numeric)
  from public, anon, authenticated, service_role;
grant execute on function shopthie_private.work_catalog(uuid,text,integer), public.shopthie_work_catalog(uuid,text,integer),
  shopthie_private.work_publish(uuid,integer,text,integer), public.shopthie_work_publish(uuid,integer,text,integer),
  shopthie_private.work_copy(uuid,integer,text,integer,text,text), public.shopthie_work_copy(uuid,integer,text,integer,text,text),
  shopthie_private.work_price(uuid,integer,text,integer,numeric), public.shopthie_work_price(uuid,integer,text,integer,numeric)
  to authenticated;
commit;
