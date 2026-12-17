-- Restricted suppliers, sourcing, purchase orders and one-time receiving.
begin;
set local lock_timeout = '1s';

insert into shopthie_private.app_modules(id,enabled) values ('procurement',false);
insert into shopthie_private.app_module_dependencies(module_id,depends_on) values
  ('procurement','inventory'),('procurement','product_catalog');

alter table shopthie_private.work_grants drop constraint work_grants_scope_check;
alter table shopthie_private.work_grants add constraint work_grants_scope_check
  check (scope in ('employment','copy','pricing','publish','inventory','scheduling','procurement'));

-- Keep the reviewed work-assignment writer, adding only the procurement allowlist.
create or replace function shopthie_private.work_change(p_target uuid, p_username text, p_scope text, p_grant boolean,
  p_revision integer, p_status_revision integer, p_generation integer, p_reason text) returns integer
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare actor uuid:=auth.uid(); proof jsonb; previous shopthie_private.work_grants; expected shopthie_private.work_grants;
  required_role text:=case when p_scope='employment' then 'customer' else 'admin' end;
begin
  if actor is null or actor=p_target or current_setting('transaction_isolation')<>'read committed' then
    raise insufficient_privilege using message='work_denied'; end if;
  if p_target is null or p_username is null or p_username collate "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'
    or p_scope is null or p_scope not in ('employment','copy','pricing','publish','inventory','scheduling','procurement') or p_grant is null
    or p_revision is null or p_revision<0 or p_status_revision is null or p_status_revision<0
    or p_generation is null or p_generation not between 0 and 2147483646
    or p_reason is null or p_reason not in ('staff_assignment','account_security') then
    raise invalid_parameter_value using message='work_invalid'; end if;
  proof:=shopthie_private.staff_lock(actor,p_target,p_grant);
  if not exists(select from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
    join shopthie_private.profiles p using(user_id) where r.user_id=p_target and r.role_id=required_role
      and r.role_revision=p_revision and a.status_revision=p_status_revision and p.username collate "C"=p_username) then
    raise exception 'work_conflict'; end if;
  select * into previous from shopthie_private.work_grants where user_id=p_target and scope=p_scope for update nowait;
  if coalesce(previous.generation,0)<>p_generation or p_grant=coalesce(previous.granted
    and previous.role_revision=p_revision and previous.status_revision=p_status_revision,false) then
    raise exception 'work_conflict'; end if;
  expected:=row(p_target,p_scope,p_revision,p_status_revision,p_generation+1,p_grant);
  insert into shopthie_private.work_grants values(expected.*) on conflict(user_id,scope) do update set
    role_revision=excluded.role_revision,status_revision=excluded.status_revision,
    generation=excluded.generation,granted=excluded.granted;
  perform shopthie_private.staff_audit(actor,p_target,'work.'||p_scope,p_reason,case when p_grant then 'grant' else 'revoke' end);
  if shopthie_private.staff_lock(actor,p_target,p_grant) is distinct from proof
    or not exists(select from shopthie_private.work_grants g where g is not distinct from expected)
    or not exists(select from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
      join shopthie_private.profiles p using(user_id) where r.user_id=p_target and r.role_id=required_role
      and r.role_revision=p_revision and a.status_revision=p_status_revision and p.username collate "C"=p_username) then
    raise insufficient_privilege using message='work_denied'; end if;
  return expected.generation;
end;
$$;

create table shopthie_private.procurement_suppliers(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,
  contact text not null default '',
  address text not null default '',
  archived boolean not null default false,
  revision integer not null default 0 check(revision>=0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check(char_length(name) between 1 and 120),
  check(char_length(contact)<=240),
  check(char_length(address)<=500)
);
create table shopthie_private.procurement_sources(
  product_id text not null references shopthie_private.catalog_products(id),
  variant_id text not null,
  supplier_id uuid not null references shopthie_private.procurement_suppliers(id),
  supplier_sku text not null default '',
  unit_cost_minor integer not null check(unit_cost_minor between 0 and 999999999),
  lead_time_days integer not null default 0 check(lead_time_days between 0 and 3650),
  minimum_order_quantity integer not null default 1 check(minimum_order_quantity between 1 and 999999),
  revision integer not null default 0 check(revision>=0),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(product_id,variant_id)
);
create table shopthie_private.purchase_orders(
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references shopthie_private.procurement_suppliers(id),
  reference text not null unique,
  status text not null default 'open' check(status in ('open','partially_received','received','cancelled')),
  revision integer not null default 0 check(revision>=0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check(char_length(reference) between 1 and 80)
);
create table shopthie_private.purchase_order_lines(
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references shopthie_private.purchase_orders(id) on delete cascade,
  product_id text not null references shopthie_private.catalog_products(id),
  variant_id text not null,
  quantity_ordered integer not null check(quantity_ordered between 1 and 999999),
  quantity_received integer not null default 0 check(quantity_received between 0 and quantity_ordered),
  unit_cost_minor integer not null check(unit_cost_minor between 0 and 999999999),
  supplier_sku text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  unique(purchase_order_id,product_id,variant_id)
);
create table shopthie_private.purchase_order_receipts(
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references shopthie_private.purchase_orders(id),
  receipt_key text not null,
  actor_id uuid not null references auth.users(id),
  received_at timestamptz not null default clock_timestamp(),
  unique(purchase_order_id,receipt_key)
);
create table shopthie_private.purchase_order_receipt_lines(
  receipt_id uuid not null references shopthie_private.purchase_order_receipts(id) on delete cascade,
  purchase_order_line_id uuid not null references shopthie_private.purchase_order_lines(id),
  primary key(receipt_id,purchase_order_line_id),
  quantity integer not null check(quantity>0)
);
alter table shopthie_private.inventory_adjustments add column receipt_id uuid references shopthie_private.purchase_order_receipts(id);

alter table shopthie_private.procurement_suppliers enable row level security;
alter table shopthie_private.procurement_sources enable row level security;
alter table shopthie_private.purchase_orders enable row level security;
alter table shopthie_private.purchase_order_lines enable row level security;
alter table shopthie_private.purchase_order_receipts enable row level security;
alter table shopthie_private.purchase_order_receipt_lines enable row level security;
revoke all on shopthie_private.procurement_suppliers,shopthie_private.procurement_sources,
  shopthie_private.purchase_orders,shopthie_private.purchase_order_lines,
  shopthie_private.purchase_order_receipts,shopthie_private.purchase_order_receipt_lines from public,anon,authenticated,service_role;

create function shopthie_private.procurement_lock(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb;
begin
  if current_setting('transaction_isolation')<>'read committed' or auth.uid() is null or auth.jwt()->>'is_anonymous'='true'
    or p_session is null or p_generation is null
    or (select count(*)<>3 or not bool_and(enabled) from shopthie_private.app_modules where id in ('product_catalog','inventory','procurement')) then
    raise insufficient_privilege using message='procurement_denied'; end if;
  if p_generation=0 then
    proof:=shopthie_private.staff_lock(auth.uid(),null,false);
    if proof->>'session' is distinct from p_session::text or shopthie_private.catalog_can_edit() is not true then
      raise insufficient_privilege using message='procurement_denied'; end if;
  else
    proof:=shopthie_private.work_lock(p_session,'procurement',p_generation);
  end if;
  if proof is null then raise insufficient_privilege using message='procurement_denied'; end if;
  return proof;
end;
$$;

-- Both authorized reads use the same projection. Keep the editor on one snapshot
-- so a concurrent receipt cannot disagree with its line totals.
create function shopthie_private.receipt_projection(p_po_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'receipt_id',r.id,'receipt_key',r.receipt_key,'received_at',r.received_at,
    'lines',(select jsonb_agg(jsonb_build_object('line_id',l.purchase_order_line_id,'quantity',l.quantity)
       order by l.purchase_order_line_id) from shopthie_private.purchase_order_receipt_lines l where l.receipt_id=r.id))
    order by r.received_at,r.id),'[]'::jsonb)
  from shopthie_private.purchase_order_receipts r where r.purchase_order_id=p_po_id;
$$;
revoke all on function shopthie_private.receipt_projection(uuid) from public,anon,authenticated,service_role;


create function shopthie_private.procurement_editor(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare proof jsonb:=shopthie_private.procurement_lock(p_session,p_generation); result jsonb;
begin
  select jsonb_build_object(
    'options',coalesce((select jsonb_agg(jsonb_build_object('product_id',b.product_id,'variant_id',b.variant_id,'name',b.name)
      order by b.product_id,b.variant_id) from shopthie_private.inventory_balances b),'[]'::jsonb),
    'suppliers',coalesce((select jsonb_agg(to_jsonb(s)-'created_by'-'updated_by' order by s.name_key) from shopthie_private.procurement_suppliers s),'[]'::jsonb),
    'sourcing',coalesce((select jsonb_agg(to_jsonb(s) order by s.product_id,s.variant_id) from shopthie_private.procurement_sources s),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(o)||jsonb_build_object(
      'receipts',shopthie_private.receipt_projection(o.id),
      'lines',(select jsonb_agg(to_jsonb(l) order by l.product_id,l.variant_id)
        from shopthie_private.purchase_order_lines l where l.purchase_order_id=o.id))
      order by o.created_at desc) from shopthie_private.purchase_orders o),'[]'::jsonb)
  ) into result;
  if shopthie_private.procurement_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='procurement_denied'; end if;
  return result;
end;
$$;

create function shopthie_private.supplier_save(p_session uuid,p_generation integer,p_id uuid,p_revision integer,
  p_name text,p_contact text,p_address text,p_archived boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare proof jsonb:=shopthie_private.procurement_lock(p_session,p_generation); actor uuid:=auth.uid(); old shopthie_private.procurement_suppliers; saved shopthie_private.procurement_suppliers; key text;
begin
  if p_name is null or p_name<>btrim(p_name) or char_length(p_name) not between 1 and 120
    or p_contact is null or char_length(p_contact) not between 1 and 240
    or p_address is null or char_length(p_address) not between 1 and 500
    or (p_name||p_contact||p_address) ~ U&'[\0001-\001f\007f-\009f]'
    or p_archived is null or p_revision is null or p_revision not between 0 and 2147483646 then return null; end if;
  key:=lower(p_name);
  if p_id is null then
    if p_archived or p_revision<>0 then return null; end if;
    insert into shopthie_private.procurement_suppliers(name,name_key,contact,address,archived,revision,created_by,updated_by)
      values(p_name,key,p_contact,p_address,p_archived,0,actor,actor) returning * into saved;
    perform shopthie_private.staff_audit(actor,saved.id,'procurement.supplier.create','staff_assignment','saved');
  else
    select * into old from shopthie_private.procurement_suppliers where id=p_id for update;
    if old.id is null or old.archived or old.revision<>p_revision then return null; end if;
    update shopthie_private.procurement_suppliers set name=p_name,name_key=key,contact=p_contact,address=p_address,
      archived=p_archived,revision=p_revision+1,updated_by=actor,updated_at=clock_timestamp() where id=p_id returning * into saved;
    perform shopthie_private.staff_audit(actor,p_id,'procurement.supplier.update','staff_assignment','saved');
  end if;
  if shopthie_private.procurement_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='procurement_denied'; end if;
  return jsonb_build_object('id',saved.id,'revision',saved.revision,'archived',saved.archived);
exception when unique_violation then return null;
end;
$$;

create function shopthie_private.source_save(p_session uuid,p_generation integer,p_product_id text,p_variant_id text,
  p_supplier_id uuid,p_revision integer,p_supplier_sku text,p_cost_minor numeric,p_lead_days integer,p_minimum integer) returns text
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare proof jsonb:=shopthie_private.procurement_lock(p_session,p_generation); old shopthie_private.procurement_sources; supplier shopthie_private.procurement_suppliers;
begin
  if p_product_id is null or p_variant_id is null or p_supplier_id is null or p_revision is null or p_revision not between 0 and 2147483646
    or p_supplier_sku is null or char_length(p_supplier_sku) not between 1 and 120 or p_supplier_sku ~ U&'[\0001-\001f\007f-\009f]'
    or p_cost_minor is null or p_cost_minor not between 0 and 999999999
    or trunc(p_cost_minor)<>p_cost_minor or p_lead_days is null or p_lead_days not between 0 and 3650
    or p_minimum is null or p_minimum not between 1 and 999999 then return 'invalid'; end if;
  select * into supplier from shopthie_private.procurement_suppliers where id=p_supplier_id for share;
  if supplier.id is null or supplier.archived or not exists(select from shopthie_private.inventory_balances where product_id=p_product_id and variant_id=p_variant_id) then return 'invalid'; end if;
  select * into old from shopthie_private.procurement_sources where product_id=p_product_id and variant_id=p_variant_id for update;
  -- Zero means no source existed when the editor loaded.
  if coalesce(old.revision,0)<>p_revision then return 'stale'; end if;
  if old.revision is not null and old.supplier_id=p_supplier_id and old.supplier_sku=p_supplier_sku and old.unit_cost_minor=p_cost_minor
    and old.lead_time_days=p_lead_days and old.minimum_order_quantity=p_minimum then return 'unchanged'; end if;
  insert into shopthie_private.procurement_sources(product_id,variant_id,supplier_id,supplier_sku,unit_cost_minor,lead_time_days,minimum_order_quantity,revision,updated_by)
    values(p_product_id,p_variant_id,p_supplier_id,p_supplier_sku,p_cost_minor,p_lead_days,p_minimum,p_revision+1,auth.uid())
    on conflict(product_id,variant_id) do update set supplier_id=excluded.supplier_id,supplier_sku=excluded.supplier_sku,
      unit_cost_minor=excluded.unit_cost_minor,lead_time_days=excluded.lead_time_days,minimum_order_quantity=excluded.minimum_order_quantity,
      revision=excluded.revision,updated_by=excluded.updated_by,updated_at=clock_timestamp()
      where procurement_sources.revision=p_revision;
  if not found then return 'stale'; end if;
  perform shopthie_private.staff_audit(auth.uid(),p_supplier_id,'procurement.source.save','staff_assignment','saved');
  if shopthie_private.procurement_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='procurement_denied'; end if;
  return 'saved';
end;
$$;

create function shopthie_private.purchase_order_create(p_session uuid,p_generation integer,p_supplier_id uuid,p_reference text,p_lines jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare
  proof jsonb:=shopthie_private.procurement_lock(p_session,p_generation);
  supplier shopthie_private.procurement_suppliers; source shopthie_private.procurement_sources;
  item jsonb; product_ids text[]:='{}'; variants text[]:='{}'; quantities integer[]:='{}';
  po shopthie_private.purchase_orders; i integer; seen text;
begin
  if p_supplier_id is null or p_reference is null or p_reference<>btrim(p_reference) or char_length(p_reference) not between 1 and 80
    or p_reference ~ U&'[\0001-\001f\007f-\009f]'
    or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100 then return null; end if;
  select * into supplier from shopthie_private.procurement_suppliers where id=p_supplier_id for update;
  if supplier.id is null or supplier.archived then return null; end if;
  for item in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(item) is distinct from 'object' or (select count(*) from jsonb_object_keys(item))<>4
      or jsonb_typeof(item->'source_revision') is distinct from 'number' or item->>'source_revision' !~ '^[1-9][0-9]{0,9}$'
      or jsonb_typeof(item->'product_id') is distinct from 'string' or jsonb_typeof(item->'variant_id') is distinct from 'string'
      or jsonb_typeof(item->'quantity') is distinct from 'number' or item->>'quantity' !~ '^[1-9][0-9]{0,5}$' then return null; end if;
    seen:=(item->>'product_id')||':'||(item->>'variant_id');
    if seen=any(select unnest(product_ids)||':'||unnest(variants)) then return null; end if;
    product_ids:=array_append(product_ids,item->>'product_id'); variants:=array_append(variants,item->>'variant_id'); quantities:=array_append(quantities,(item->>'quantity')::integer);
    select * into source from shopthie_private.procurement_sources where product_id=item->>'product_id' and variant_id=item->>'variant_id' for update;
    if source.product_id is null or (item->>'source_revision')::bigint>2147483647 then return null; end if;
    -- Hold every reviewed source through the snapshot. No writes until all lines match.
    if source.revision<>(item->>'source_revision')::bigint then return to_jsonb('stale'::text); end if;
    if source.supplier_id<>p_supplier_id or (item->>'quantity')::integer<source.minimum_order_quantity then return null; end if;
  end loop;
  insert into shopthie_private.purchase_orders(supplier_id,reference,created_by) values(p_supplier_id,p_reference,auth.uid()) returning * into po;
  for i in 1..array_length(product_ids,1) loop
    select * into source from shopthie_private.procurement_sources where product_id=product_ids[i] and variant_id=variants[i];
    insert into shopthie_private.purchase_order_lines(purchase_order_id,product_id,variant_id,quantity_ordered,unit_cost_minor,supplier_sku)
      values(po.id,product_ids[i],variants[i],quantities[i],source.unit_cost_minor,source.supplier_sku);
    if not found then raise exception 'order_unconfirmed'; end if;
  end loop;
  perform shopthie_private.staff_audit(auth.uid(),po.id,'procurement.purchase_order.create','staff_assignment','saved');
  if shopthie_private.procurement_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='procurement_denied'; end if;
  return jsonb_build_object('id',po.id,'revision',po.revision,'status',po.status);
exception when unique_violation then return null;
end;
$$;

create function shopthie_private.purchase_order_receive(p_session uuid,p_generation integer,p_po_id uuid,p_receipt_key text,p_lines jsonb) returns text
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare
  proof jsonb:=shopthie_private.procurement_lock(p_session,p_generation);
  po shopthie_private.purchase_orders; existing shopthie_private.purchase_order_receipts;
  item jsonb; line shopthie_private.purchase_order_lines; receipt shopthie_private.purchase_order_receipts;
  line_ids uuid[]:='{}'; quantities integer[]:='{}'; i integer; expected integer;
  balance shopthie_private.inventory_balances; revisions integer[]:='{}'; balances integer[]:='{}';
  all_received boolean;
begin
  if p_po_id is null or p_receipt_key is null or p_receipt_key<>btrim(p_receipt_key) or char_length(p_receipt_key) not between 1 and 120
    or p_receipt_key ~ U&'[\0001-\001f\007f-\009f]'
    or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100 then return 'invalid'; end if;
  select * into po from shopthie_private.purchase_orders where id=p_po_id for update;
  if po.id is null then return 'invalid'; end if;
  select * into existing from shopthie_private.purchase_order_receipts where purchase_order_id=p_po_id and receipt_key=p_receipt_key;
  if existing.id is not null then return 'duplicate'; end if;
  if po.status in ('cancelled','received') then return 'invalid'; end if;
  for item in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(item) is distinct from 'object' or (select count(*) from jsonb_object_keys(item))<>2
      or jsonb_typeof(item->'line_id') is distinct from 'string' or jsonb_typeof(item->'quantity') is distinct from 'number'
      or item->>'line_id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      or item->>'quantity' !~ '^[1-9][0-9]{0,5}$' then return 'invalid'; end if;
    line_ids:=array_append(line_ids,(item->>'line_id')::uuid); quantities:=array_append(quantities,(item->>'quantity')::integer);
  end loop;
  if cardinality(line_ids)<>cardinality(array( select distinct unnest(line_ids))) then return 'invalid'; end if;
  if (select count(*) from shopthie_private.purchase_order_lines where id=any(line_ids) and purchase_order_id=p_po_id)<>cardinality(line_ids) then return 'invalid'; end if;
  for line in select l.* from shopthie_private.purchase_order_lines l where l.id=any(line_ids) order by l.product_id,l.variant_id,l.id for update loop
    i:=array_position(line_ids,line.id); expected:=quantities[i];
    if expected>line.quantity_ordered-line.quantity_received then return 'invalid'; end if;
    -- Take the inventory writer's parent lock before reading the latest ledger row.
    perform from shopthie_private.catalog_products where id=line.product_id for update;
    select * into balance from shopthie_private.inventory_balances where product_id=line.product_id and variant_id=line.variant_id;
    if not found or balance.quantity+expected>999999 or balance.revision=2147483647 then return 'invalid'; end if;
    revisions[i]:=balance.revision+1;
    balances[i]:=balance.quantity+expected;
  end loop;
  insert into shopthie_private.purchase_order_receipts(purchase_order_id,receipt_key,actor_id) values(p_po_id,p_receipt_key,auth.uid()) returning * into receipt;
  for line in select l.* from shopthie_private.purchase_order_lines l where l.id=any(line_ids) order by l.product_id,l.variant_id,l.id loop
    i:=array_position(line_ids,line.id);
    insert into shopthie_private.purchase_order_receipt_lines values(receipt.id,line.id,quantities[i]);
    insert into shopthie_private.inventory_adjustments(product_id,variant_id,revision,quantity,reason,actor_id,recorded_at,receipt_id)
      values(line.product_id,line.variant_id,revisions[i],balances[i],'received',auth.uid(),receipt.received_at,receipt.id);
    update shopthie_private.purchase_order_lines set quantity_received=quantity_received+quantities[i] where id=line.id;
    if not found or not exists(
      select from shopthie_private.purchase_order_receipt_lines rl
        join shopthie_private.purchase_order_lines l on l.id=rl.purchase_order_line_id
        join shopthie_private.inventory_adjustments a using(product_id,variant_id,receipt_id)
      where rl.receipt_id=receipt.id and l.id=line.id and rl.quantity=quantities[i]
        and l.quantity_received=line.quantity_received+quantities[i] and a.revision=revisions[i]
        and a.quantity=balances[i] and a.reason='received' and a.actor_id=auth.uid()
    ) then raise exception 'receipt_unconfirmed'; end if;
  end loop;
  select bool_and(quantity_received=quantity_ordered) into all_received from shopthie_private.purchase_order_lines where purchase_order_id=p_po_id;
  update shopthie_private.purchase_orders set status=case when all_received then 'received' else 'partially_received' end,revision=revision+1,updated_at=clock_timestamp() where id=p_po_id;
  if not found then raise exception 'receipt_unconfirmed'; end if;
  perform shopthie_private.staff_audit(auth.uid(),p_po_id,'procurement.receipt.receive','staff_assignment','saved');
  if shopthie_private.procurement_lock(p_session,p_generation) is distinct from proof
    or not exists(select from shopthie_private.purchase_order_receipts where id=receipt.id)
    or not exists(select from shopthie_private.purchase_order_receipt_lines where receipt_id=receipt.id) then
    raise insufficient_privilege using message='procurement_denied'; end if;
  return 'saved';
end;
$$;

create function shopthie_private.purchase_receipt_history(p_session uuid,p_generation integer,p_po_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare proof jsonb:=shopthie_private.procurement_lock(p_session,p_generation); result jsonb;
begin
  result:=shopthie_private.receipt_projection(p_po_id);
  if shopthie_private.procurement_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='procurement_denied'; end if;
  return result;
end;
$$;

create function public.shopthie_procurement_editor(p_session uuid,p_generation integer) returns jsonb language sql volatile security invoker set search_path='' as $$select shopthie_private.procurement_editor(p_session,p_generation);$$;
create function public.shopthie_supplier_save(p_session uuid,p_generation integer,p_id uuid,p_revision integer,p_name text,p_contact text,p_address text,p_archived boolean) returns jsonb language sql volatile security invoker set search_path='' as $$select shopthie_private.supplier_save($1,$2,$3,$4,$5,$6,$7,$8);$$;
create function public.shopthie_source_save(p_session uuid,p_generation integer,p_product_id text,p_variant_id text,p_supplier_id uuid,p_revision integer,p_supplier_sku text,p_cost_minor numeric,p_lead_days integer,p_minimum integer) returns text language sql volatile security invoker set search_path='' as $$select shopthie_private.source_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10);$$;
create function public.shopthie_purchase_order_create(p_session uuid,p_generation integer,p_supplier_id uuid,p_reference text,p_lines jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select shopthie_private.purchase_order_create($1,$2,$3,$4,$5);$$;
create function public.shopthie_purchase_order_receive(p_session uuid,p_generation integer,p_po_id uuid,p_receipt_key text,p_lines jsonb) returns text language sql volatile security invoker set search_path='' as $$select shopthie_private.purchase_order_receive($1,$2,$3,$4,$5);$$;
create function public.shopthie_purchase_receipt_history(p_session uuid,p_generation integer,p_po_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select shopthie_private.purchase_receipt_history($1,$2,$3);$$;

revoke all on function shopthie_private.procurement_lock(uuid,integer),shopthie_private.procurement_editor(uuid,integer),shopthie_private.supplier_save(uuid,integer,uuid,integer,text,text,text,boolean),shopthie_private.source_save(uuid,integer,text,text,uuid,integer,text,numeric,integer,integer),shopthie_private.purchase_order_create(uuid,integer,uuid,text,jsonb),shopthie_private.purchase_order_receive(uuid,integer,uuid,text,jsonb),shopthie_private.purchase_receipt_history(uuid,integer,uuid),public.shopthie_procurement_editor(uuid,integer),public.shopthie_supplier_save(uuid,integer,uuid,integer,text,text,text,boolean),public.shopthie_source_save(uuid,integer,text,text,uuid,integer,text,numeric,integer,integer),public.shopthie_purchase_order_create(uuid,integer,uuid,text,jsonb),public.shopthie_purchase_order_receive(uuid,integer,uuid,text,jsonb),public.shopthie_purchase_receipt_history(uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function shopthie_private.procurement_editor(uuid,integer),shopthie_private.supplier_save(uuid,integer,uuid,integer,text,text,text,boolean),shopthie_private.source_save(uuid,integer,text,text,uuid,integer,text,numeric,integer,integer),shopthie_private.purchase_order_create(uuid,integer,uuid,text,jsonb),shopthie_private.purchase_order_receive(uuid,integer,uuid,text,jsonb),shopthie_private.purchase_receipt_history(uuid,integer,uuid),public.shopthie_procurement_editor(uuid,integer),public.shopthie_supplier_save(uuid,integer,uuid,integer,text,text,text,boolean),public.shopthie_source_save(uuid,integer,text,text,uuid,integer,text,numeric,integer,integer),public.shopthie_purchase_order_create(uuid,integer,uuid,text,jsonb),public.shopthie_purchase_order_receive(uuid,integer,uuid,text,jsonb),public.shopthie_purchase_receipt_history(uuid,integer,uuid) to authenticated;
commit;