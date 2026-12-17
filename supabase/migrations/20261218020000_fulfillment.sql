-- Fulfillment and operational ledger. All writes remain local and audited; no payment provider is called.
begin;
set local lock_timeout = '1s';

insert into shopthie_private.app_modules(id, enabled) values ('fulfillment', false);
insert into shopthie_private.app_module_dependencies(module_id, depends_on)
values ('fulfillment','orders'), ('fulfillment','inventory'), ('fulfillment','staff'), ('fulfillment','audit');

alter table shopthie_private.work_grants drop constraint work_grants_scope_check;
alter table shopthie_private.work_grants add constraint work_grants_scope_check
  check (scope in ('employment','copy','pricing','publish','inventory','procurement','scheduling','fulfillment'));

create table shopthie_private.order_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references shopthie_private.customer_orders(id),
  kind text not null check (kind in ('sale','collection','cancellation','return','refund')),
  amount_minor bigint not null check (amount_minor >= 0 and amount_minor <= 4999999500),
  payment text not null default 'pay_on_delivery' check (payment='pay_on_delivery'),
  idempotency_key text not null check (idempotency_key collate "C" ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  actor_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object'),
  unique(order_id, kind)
);
alter table shopthie_private.order_transactions enable row level security;
revoke all on shopthie_private.order_transactions from public, anon, authenticated, service_role;

create table shopthie_private.order_fulfillment_tasks (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references shopthie_private.customer_orders(id),
  assigned_to uuid references shopthie_private.app_accounts(user_id),
  assigned_generation integer check (assigned_generation >= 0),
  check ((assigned_to is null) = (assigned_generation is null)),
  status text not null default 'open' check (status in ('open','assigned','processing','packed','out_for_delivery','delivered','cancelled','returned')),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
alter table shopthie_private.order_fulfillment_tasks enable row level security;
revoke all on shopthie_private.order_fulfillment_tasks from public, anon, authenticated, service_role;

create function shopthie_private.order_transaction_immutable() returns trigger
language plpgsql set search_path='' as $$
begin
  raise exception using errcode='55000', message='order_transaction_immutable';
end;
$$;
create trigger order_transactions_immutable before update or delete on shopthie_private.order_transactions
for each row execute function shopthie_private.order_transaction_immutable();

-- Extend the persisted order state without changing the customer-owned receipt shape.
alter table shopthie_private.customer_orders drop constraint customer_orders_status_check;
alter table shopthie_private.customer_orders add constraint customer_orders_status_check
  check (status in ('placed','processing','packed','out_for_delivery','delivered','cancelled','returned'));
alter table shopthie_private.inventory_adjustments
  drop constraint inventory_adjustments_reason_check,
  drop constraint inventory_adjustments_check,
  add constraint inventory_adjustments_reason_check
    check (reason in ('initial_count','received','correction','damaged','order_placed','order_cancelled','order_returned'));
alter table shopthie_private.inventory_adjustments
  add constraint inventory_adjustments_order_id_check
    check ((order_id is not null)=(reason in ('order_placed','order_cancelled','order_returned')) and
      (order_id is null or receipt_id is null));

-- A BEFORE trigger may silently suppress or rewrite a row. Verify the complete event.
create function shopthie_private.order_append(p_order uuid,p_kind text,p_amount bigint,p_key text,p_actor uuid,p_details jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare expected shopthie_private.order_transactions;
begin
  expected:=row(gen_random_uuid(),p_order,p_kind,p_amount,'pay_on_delivery',p_key,p_actor,clock_timestamp(),p_details);
  insert into shopthie_private.order_transactions values(expected.*);
  if not found or not exists(select from shopthie_private.order_transactions n where n.id=expected.id and n is not distinct from expected)
    then raise exception 'transaction_unconfirmed'; end if;
end;
$$;

create function shopthie_private.order_history_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    perform shopthie_private.order_append(new.id,'sale',new.total_minor,new.checkout_key::text,new.customer_id,jsonb_build_object('payment',new.payment));
    insert into shopthie_private.order_fulfillment_tasks(order_id) values(new.id);
    if not found or not exists(select from shopthie_private.order_fulfillment_tasks where order_id=new.id
      and status='open' and assigned_to is null and revision=1) then raise exception 'task_unconfirmed'; end if;
  elsif old.status is distinct from new.status and new.status='cancelled' then
    perform shopthie_private.order_append(new.id,'cancellation',new.total_minor,'cancel:'||new.id::text,new.customer_id,jsonb_build_object('payment',new.payment));
    update shopthie_private.order_fulfillment_tasks
      set status='cancelled', revision=revision+1, updated_at=clock_timestamp()
      where order_id=new.id and status in ('open','assigned','processing','packed');
    if not found or not exists(select from shopthie_private.order_fulfillment_tasks where order_id=new.id
      and status='cancelled') then raise exception 'task_unconfirmed'; end if;
  end if;
  return new;
end;
$$;
create trigger customer_orders_history after insert or update of status on shopthie_private.customer_orders
for each row execute function shopthie_private.order_history_event();

-- Reconstruct the operational projection if this forward migration is installed after orders already exist.
insert into shopthie_private.order_transactions(order_id,kind,amount_minor,idempotency_key,actor_id,created_at,details)
select o.id,'sale',o.total_minor,o.checkout_key::text,o.customer_id,o.placed_at,jsonb_build_object('payment',o.payment)
from shopthie_private.customer_orders o
where not exists (select from shopthie_private.order_transactions t where t.order_id=o.id and t.kind='sale');
insert into shopthie_private.order_transactions(order_id,kind,amount_minor,idempotency_key,actor_id,created_at,details)
select o.id,'cancellation',o.total_minor,'cancel:'||o.id::text,o.customer_id,coalesce(o.cancelled_at,o.placed_at),jsonb_build_object('payment',o.payment)
from shopthie_private.customer_orders o
where o.status='cancelled' and not exists
  (select from shopthie_private.order_transactions t where t.order_id=o.id and t.kind='cancellation');
insert into shopthie_private.order_fulfillment_tasks(order_id,status,created_at,updated_at)
select o.id,case when o.status='placed' then 'open' else o.status end,o.placed_at,coalesce(o.cancelled_at,o.placed_at)
from shopthie_private.customer_orders o on conflict(order_id) do nothing;

-- Permit the existing assignment writer to issue the new, independent fulfillment grant.
create or replace function shopthie_private.work_change(p_target uuid, p_username text, p_scope text, p_grant boolean,
  p_revision integer, p_status_revision integer, p_generation integer, p_reason text) returns integer
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  actor uuid := auth.uid(); proof jsonb; previous shopthie_private.work_grants;
  expected shopthie_private.work_grants; required_role text := case when p_scope = 'employment' then 'customer' else 'admin' end;
begin
  if actor is null or actor = p_target or current_setting('transaction_isolation') <> 'read committed' then
    raise insufficient_privilege using message = 'work_denied';
  end if;
  if p_target is null or p_username is null or p_username collate "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'
    or p_scope is null or p_scope not in ('employment','copy','pricing','publish','inventory','procurement','scheduling','fulfillment')
    or p_grant is null or p_revision is null or p_revision < 0 or p_status_revision is null or p_status_revision < 0
    or p_generation is null or p_generation not between 0 and 2147483646
    or p_reason is null or p_reason not in ('staff_assignment','account_security') then
    raise invalid_parameter_value using message = 'work_invalid';
  end if;
  proof := shopthie_private.staff_lock(actor,p_target,p_grant);
  if not exists (select from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
    join shopthie_private.profiles p using(user_id) where r.user_id=p_target and r.role_id=required_role
      and r.role_revision=p_revision and a.status_revision=p_status_revision and p.username collate "C"=p_username) then
    raise exception 'work_conflict';
  end if;
  select * into previous from shopthie_private.work_grants where user_id=p_target and scope=p_scope for update nowait;
  if coalesce(previous.generation,0)<>p_generation or p_grant=coalesce(previous.granted
    and previous.role_revision=p_revision and previous.status_revision=p_status_revision,false) then raise exception 'work_conflict'; end if;
  expected := row(p_target,p_scope,p_revision,p_status_revision,p_generation+1,p_grant);
  insert into shopthie_private.work_grants values(expected.*) on conflict(user_id,scope) do update set
    role_revision=excluded.role_revision,status_revision=excluded.status_revision,generation=excluded.generation,granted=excluded.granted;
  perform shopthie_private.staff_audit(actor,p_target,'work.'||p_scope,p_reason,case when p_grant then 'grant' else 'revoke' end);
  if shopthie_private.staff_lock(actor,p_target,p_grant) is distinct from proof
    or not exists(select from shopthie_private.work_grants g where g is not distinct from expected)
    or not exists(select from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
      join shopthie_private.profiles p using(user_id) where r.user_id=p_target and r.role_id=required_role
        and r.role_revision=p_revision and a.status_revision=p_status_revision and p.username collate "C"=p_username) then
    raise insufficient_privilege using message='work_denied';
  end if;
  return expected.generation;
end;
$$;

create function shopthie_private.fulfillment_lock(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare proof jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' or auth.uid() is null
    or auth.jwt()->>'is_anonymous'='true' or p_session is null or p_generation is null then
    raise insufficient_privilege using message='fulfillment_denied';
  end if;
  lock table shopthie_private.app_modules, shopthie_private.app_module_dependencies in share mode nowait;
  if exists(with recursive required(id) as (
    select unnest(array['fulfillment','orders','inventory','staff','audit'])
    union select d.depends_on from shopthie_private.app_module_dependencies d join required r on r.id=d.module_id
  ) select from required left join shopthie_private.app_modules using(id) where enabled is not true) then
    raise insufficient_privilege using message='fulfillment_denied';
  end if;
  if p_generation=0 then
    proof:=shopthie_private.staff_owner_proof(auth.uid());
    if proof is null or proof->>'session' is distinct from p_session::text then
      raise insufficient_privilege using message='fulfillment_denied';
    end if;
    -- Shared locks keep revocations serialized without rejecting concurrent retries.
    perform from shopthie_private.app_accounts where user_id=auth.uid() for share nowait;
    perform from shopthie_private.app_user_roles where user_id=auth.uid() for share nowait;
    perform from auth.users where id=auth.uid() for share nowait;
    perform from auth.sessions where id=p_session and user_id=auth.uid() for share nowait;
    perform from auth.mfa_factors where id=(proof->>'factor')::uuid and user_id=auth.uid() for share nowait;
    if shopthie_private.staff_owner_proof(auth.uid()) is distinct from proof then
      raise insufficient_privilege using message='fulfillment_denied';
    end if;
    return proof || jsonb_build_object('role','owner','subject',auth.uid());
  end if;
  proof:=shopthie_private.work_lock(p_session,'fulfillment',p_generation);
  if proof is null or proof->>'role' is distinct from 'admin' then
    raise insufficient_privilege using message='fulfillment_denied';
  end if;
  return proof;
end;
$$;

create function shopthie_private.fulfillment_read(p_session uuid,p_generation integer,p_page integer,p_order uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare proof jsonb:=shopthie_private.fulfillment_lock(p_session,p_generation); result jsonb;
begin
  if p_page is null or p_page<0 or (p_order is not null and p_page<>0) then raise invalid_parameter_value; end if;
  -- Use one snapshot and one visibility predicate for page, detail and full totals.
  with visible as materialized (
    select t.id,t.order_id,t.assigned_to,t.status,t.revision from shopthie_private.order_fulfillment_tasks t
    where p_generation=0 or (t.assigned_to=auth.uid() and t.assigned_generation=p_generation)
  ), page as (
    select v.* from visible v join shopthie_private.customer_orders c on c.id=v.order_id
    where p_order is null or v.order_id=p_order
    order by c.placed_at desc,v.id desc limit 25 offset p_page::bigint*25
  ), totals as (
    select jsonb_build_object(
      'salesMinor',coalesce(sum(amount_minor) filter(where kind='sale'),0),
      'collectedMinor',coalesce(sum(amount_minor) filter(where kind='collection'),0),
      'cancelledMinor',coalesce(sum(amount_minor) filter(where kind='cancellation'),0),
      'returnedMinor',coalesce(sum(amount_minor) filter(where kind='return'),0),
      'refundedMinor',coalesce(sum(amount_minor) filter(where kind='refund'),0),
      'orderCount',count(*) filter(where kind='sale')) as report
    from shopthie_private.order_transactions join visible using(order_id)
  )
  select jsonb_build_object('session',p_session,'report',(select report from totals),'tasks',coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,'orderId',o.id,'assignedTo',t.assigned_to,'status',t.status,'revision',t.revision,
    'placedAt',o.placed_at,'customerStatus',o.status,'lines',o.lines,
    'delivery',jsonb_build_object('recipient',o.delivery->'recipient','line1',o.delivery->'line1','line2',o.delivery->'line2',
      'country_code',o.delivery->'country_code','locality',o.delivery->'locality','postal_code',o.delivery->'postal_code',
      'subdivision_code',o.delivery->'subdivision_code','subdivision_text',o.delivery->'subdivision_text'),
    'totalMinor',o.total_minor,'payment',o.payment,'transactions',coalesce((select jsonb_agg(jsonb_build_object(
      'id',n.id,'kind',n.kind,'amountMinor',n.amount_minor,'payment',n.payment,
      'createdAt',n.created_at)
      order by n.created_at,n.id) from shopthie_private.order_transactions n where n.order_id=o.id),'[]'::jsonb)
    ) order by o.placed_at desc,t.id desc),'[]'::jsonb)) into result
  from page t join shopthie_private.customer_orders o on o.id=t.order_id;
  if shopthie_private.fulfillment_lock(p_session,p_generation) is distinct from proof then
    raise insufficient_privilege using message='fulfillment_denied';
  end if;
  return result;
end;
$$;
create function public.shopthie_fulfillment_read(p_session uuid,p_generation integer,p_page integer default 0,p_order uuid default null) returns jsonb
language sql volatile security invoker set search_path='' as $$ select shopthie_private.fulfillment_read(p_session,p_generation,p_page,p_order); $$;

create function shopthie_private.fulfillment_claim(p_session uuid,p_generation integer,p_task uuid,p_key text,
  p_revision integer,p_target uuid,p_target_generation integer) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare proof jsonb:=shopthie_private.fulfillment_lock(p_session,p_generation); task shopthie_private.order_fulfillment_tasks;
  recipient uuid:=coalesce(p_target,auth.uid()); expected_status text;
begin
  if p_generation<>0 then raise insufficient_privilege using message='fulfillment_denied'; end if;
  if p_task is null or p_key is null or p_key collate "C" !~ '^[A-Za-z0-9_.:-]{1,120}$' or p_revision is null or p_revision<1
    or p_target_generation is null or (p_target is null and p_target_generation<>0) then return '"invalid"'; end if;
  if p_target is not null then
    perform shopthie_private.staff_lock(auth.uid(),p_target,true);
    perform from shopthie_private.work_grants g join shopthie_private.app_user_roles r using(user_id,role_revision)
      join shopthie_private.app_accounts a using(user_id,status_revision)
      where g.user_id=p_target and r.role_id='admin' and g.scope='fulfillment' and g.granted
        and g.generation=p_target_generation for share of g nowait;
    if not found then return '"unavailable"'; end if;
  end if;
  select * into task from shopthie_private.order_fulfillment_tasks where id=p_task for update;
  if not found or task.status in ('cancelled','returned') then return '"unavailable"'; end if;
  if task.revision<>p_revision then return '"conflict"'; end if;
  if task.assigned_to=recipient and task.assigned_generation=p_target_generation then return jsonb_build_object('id',p_task); end if;
  expected_status:=case when task.status='open' then 'assigned' else task.status end;
  update shopthie_private.order_fulfillment_tasks set assigned_to=recipient,assigned_generation=p_target_generation,
    status=expected_status,revision=revision+1,updated_at=clock_timestamp() where id=p_task;
  perform shopthie_private.staff_audit(auth.uid(),task.order_id,'order.assign','fulfillment',recipient::text);
  if not exists(select from shopthie_private.order_fulfillment_tasks where id=p_task and order_id=task.order_id
    and assigned_to=recipient and assigned_generation=p_target_generation and status=expected_status and revision=task.revision+1)
    then raise exception 'assignment_unconfirmed'; end if;
  if shopthie_private.fulfillment_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='fulfillment_denied'; end if;
  return jsonb_build_object('id',p_task);
end;
$$;
create function public.shopthie_fulfillment_claim(p_session uuid,p_generation integer,p_task uuid,p_key text,
  p_revision integer default 1,p_target uuid default null,p_target_generation integer default 0) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select shopthie_private.fulfillment_claim(p_session,p_generation,p_task,p_key,p_revision,p_target,p_target_generation); $$;

create function shopthie_private.fulfillment_confirm(p_before shopthie_private.order_fulfillment_tasks,p_status text)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select from shopthie_private.order_fulfillment_tasks t join shopthie_private.customer_orders o on o.id=t.order_id
    where t.id=p_before.id and o.id=p_before.order_id and t.revision=p_before.revision+1
      and t.assigned_to=p_before.assigned_to and t.assigned_generation=p_before.assigned_generation
      and t.status=p_status and o.status=p_status) then raise exception 'fulfillment_unconfirmed'; end if;
end;
$$;

create function shopthie_private.fulfillment_transition(p_session uuid,p_generation integer,p_order uuid,p_task uuid,p_next text,p_key text) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare proof jsonb:=shopthie_private.fulfillment_lock(p_session,p_generation); task shopthie_private.order_fulfillment_tasks; old_status text; allowed boolean:=false;
begin
  if p_order is null or p_task is null or p_next is null or p_next not in ('processing','packed','out_for_delivery')
    or p_key is null or p_key collate "C" !~ '^[A-Za-z0-9_.:-]{1,120}$' then return '"invalid"'; end if;
  select * into task from shopthie_private.order_fulfillment_tasks where id=p_task and order_id=p_order
    and assigned_to=auth.uid() and assigned_generation=p_generation for update;
  if not found then return '"unavailable"'; end if;
  select status into old_status from shopthie_private.customer_orders where id=p_order for update;
  if old_status is null then return '"unavailable"'; end if;
  if task.status<>(case when old_status='placed' then 'assigned' else old_status end) then return '"conflict"'; end if;
  if old_status=p_next then return jsonb_build_object('id',p_order,'status',old_status); end if;
  allowed := (old_status='placed' and p_next='processing') or (old_status='processing' and p_next='packed')
    or (old_status='packed' and p_next='out_for_delivery');
  if not allowed then return '"conflict"'; end if;
  update shopthie_private.customer_orders set status=p_next where id=p_order;
  update shopthie_private.order_fulfillment_tasks set status=p_next,revision=revision+1,updated_at=clock_timestamp() where id=p_task;
  perform shopthie_private.staff_audit(auth.uid(),p_order,'order.fulfillment','fulfillment',p_next);
  perform shopthie_private.fulfillment_confirm(task,p_next);
  if shopthie_private.fulfillment_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='fulfillment_denied'; end if;
  return jsonb_build_object('id',p_order,'status',p_next);
end;
$$;
create function public.shopthie_fulfillment_transition(p_session uuid,p_generation integer,p_order uuid,p_task uuid,p_next text,p_key text) returns jsonb
language sql volatile security invoker set search_path='' as $$ select shopthie_private.fulfillment_transition(p_session,p_generation,p_order,p_task,p_next,p_key); $$;

create function shopthie_private.fulfillment_collect(p_session uuid,p_generation integer,p_order uuid,p_task uuid,p_key text) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare proof jsonb:=shopthie_private.fulfillment_lock(p_session,p_generation); task shopthie_private.order_fulfillment_tasks; current text; total bigint; prior shopthie_private.order_transactions;
begin
  if p_order is null or p_task is null or p_key is null or p_key collate "C" !~ '^[A-Za-z0-9_.:-]{1,120}$' then return '"invalid"'; end if;
  select * into task from shopthie_private.order_fulfillment_tasks where id=p_task and order_id=p_order
    and assigned_to=auth.uid() and assigned_generation=p_generation for update;
  if not found then return '"unavailable"'; end if;
  select status,total_minor into current,total from shopthie_private.customer_orders where id=p_order for update;
  if current is null then return '"unavailable"'; end if;
  select * into prior from shopthie_private.order_transactions where order_id=p_order and kind='collection' order by created_at limit 1;
  if prior.id is not null then
    if prior.idempotency_key<>p_key then return '"conflict"'; end if;
    return jsonb_build_object('id',p_order,'status','delivered');
  end if;
  if current<>'out_for_delivery' or task.status<>current then return '"conflict"'; end if;
  perform shopthie_private.order_append(p_order,'collection',total,p_key,auth.uid(),jsonb_build_object('payment','pay_on_delivery'));
  update shopthie_private.customer_orders set status='delivered' where id=p_order;
  update shopthie_private.order_fulfillment_tasks set status='delivered',revision=revision+1,updated_at=clock_timestamp() where id=p_task;
  perform shopthie_private.staff_audit(auth.uid(),p_order,'order.collect','fulfillment','collected');
  perform shopthie_private.fulfillment_confirm(task,'delivered');
  if shopthie_private.fulfillment_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='fulfillment_denied'; end if;
  return jsonb_build_object('id',p_order,'status','delivered');
end;
$$;
create function public.shopthie_fulfillment_collect(p_session uuid,p_generation integer,p_order uuid,p_task uuid,p_key text) returns jsonb
language sql volatile security invoker set search_path='' as $$ select shopthie_private.fulfillment_collect(p_session,p_generation,p_order,p_task,p_key); $$;

create function shopthie_private.order_return_refund(p_session uuid,p_generation integer,p_order uuid,p_task uuid,p_key text) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare proof jsonb:=shopthie_private.fulfillment_lock(p_session,p_generation); task shopthie_private.order_fulfillment_tasks; order_row shopthie_private.customer_orders; b shopthie_private.inventory_balances; item jsonb; prior shopthie_private.order_transactions;
begin
  if p_order is null or p_task is null or p_key is null or p_key collate "C" !~ '^[A-Za-z0-9_.:-]{1,120}$' then return '"invalid"'; end if;
  select * into task from shopthie_private.order_fulfillment_tasks where id=p_task and order_id=p_order
    and assigned_to=auth.uid() and assigned_generation=p_generation for update;
  if not found then return '"unavailable"'; end if;
  select * into order_row from shopthie_private.customer_orders where id=p_order for update;
  if not found then return '"unavailable"'; end if;
  select * into prior from shopthie_private.order_transactions where order_id=p_order and kind='return' order by created_at limit 1;
  if prior.id is not null then
    if prior.idempotency_key<>p_key then return '"conflict"'; end if;
    return jsonb_build_object('id',p_order,'status','returned');
  end if;
  if order_row.status<>'delivered' or task.status<>'delivered' or not exists(
    select from shopthie_private.order_transactions where order_id=p_order and kind='collection'
      and amount_minor=order_row.total_minor and payment=order_row.payment) then return '"conflict"'; end if;
  -- Lock stable catalog parents before reading the ledger, then append one return movement per option.
  perform from shopthie_private.catalog_products where id in
    (select value->>'productId' from jsonb_array_elements(order_row.lines)) order by id for update;
  for item in select value from jsonb_array_elements(order_row.lines) loop
    select * into b from shopthie_private.inventory_balances where product_id=item->>'productId' and variant_id=item->>'variantId';
    if not found or b.revision=2147483647 then raise exception 'return_unavailable'; end if;
    insert into shopthie_private.inventory_adjustments(product_id,variant_id,revision,quantity,reason,actor_id,recorded_at,order_id)
      values(b.product_id,b.variant_id,b.revision+1,b.quantity+(item->>'quantity')::integer,'order_returned',auth.uid(),clock_timestamp(),p_order);
    if not found or not exists(select from shopthie_private.inventory_balances v
      where v.product_id=b.product_id and v.variant_id=b.variant_id
        and v.revision=b.revision+1 and v.quantity=b.quantity+(item->>'quantity')::integer) then
      raise exception 'return_unconfirmed';
    end if;
  end loop;
  perform shopthie_private.order_append(p_order,'return',order_row.total_minor,p_key,auth.uid(),jsonb_build_object('full',true));
  perform shopthie_private.order_append(p_order,'refund',order_row.total_minor,p_key,auth.uid(),jsonb_build_object('payment','pay_on_delivery','money_moved',false));
  update shopthie_private.customer_orders set status='returned' where id=p_order;
  update shopthie_private.order_fulfillment_tasks set status='returned',revision=revision+1,updated_at=clock_timestamp() where id=p_task;
  perform shopthie_private.staff_audit(auth.uid(),p_order,'order.return','fulfillment','recorded');
  perform shopthie_private.staff_audit(auth.uid(),p_order,'order.refund','fulfillment','recorded_no_transfer');
  perform shopthie_private.fulfillment_confirm(task,'returned');
  if shopthie_private.fulfillment_lock(p_session,p_generation) is distinct from proof then raise insufficient_privilege using message='fulfillment_denied'; end if;
  return jsonb_build_object('id',p_order,'status','returned');
end;
$$;
create function public.shopthie_order_return_refund(p_session uuid,p_generation integer,p_order uuid,p_task uuid,p_key text) returns jsonb
language sql volatile security invoker set search_path='' as $$ select shopthie_private.order_return_refund(p_session,p_generation,p_order,p_task,p_key); $$;

-- Existing customer cancellation now remains allowed through packing, but never after dispatch/delivery.
create or replace function shopthie_private.order_cancel(p_session uuid,p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare placed shopthie_private.customer_orders;
begin
  perform shopthie_private.order_lock(p_session);
  perform from shopthie_private.order_fulfillment_tasks where order_id=p_id for update;
  select * into placed from shopthie_private.customer_orders where customer_id=auth.uid() and id=p_id for update;
  if not found then return '"unavailable"'; end if;
  if placed.status='cancelled' then return jsonb_build_object('id',p_id); end if;
  if placed.status not in ('placed','processing','packed') then return '"unavailable"'; end if;
  perform from shopthie_private.catalog_products where id in
    (select value->>'productId' from jsonb_array_elements(placed.lines)) order by id for update;
  placed.status:='cancelled'; placed.cancelled_at:=clock_timestamp();
  update shopthie_private.customer_orders set status=placed.status,cancelled_at=placed.cancelled_at where id=p_id;
  return shopthie_private.order_record(placed,p_session);
end;
$$;

revoke all on function shopthie_private.order_transaction_immutable(),shopthie_private.order_history_event(),shopthie_private.fulfillment_lock(uuid,integer),
  shopthie_private.order_append(uuid,text,bigint,text,uuid,jsonb),shopthie_private.fulfillment_confirm(shopthie_private.order_fulfillment_tasks,text),
  shopthie_private.fulfillment_read(uuid,integer,integer,uuid),public.shopthie_fulfillment_read(uuid,integer,integer,uuid),
  shopthie_private.fulfillment_claim(uuid,integer,uuid,text,integer,uuid,integer),public.shopthie_fulfillment_claim(uuid,integer,uuid,text,integer,uuid,integer),
  shopthie_private.fulfillment_transition(uuid,integer,uuid,uuid,text,text),public.shopthie_fulfillment_transition(uuid,integer,uuid,uuid,text,text),
  shopthie_private.fulfillment_collect(uuid,integer,uuid,uuid,text),public.shopthie_fulfillment_collect(uuid,integer,uuid,uuid,text),
  shopthie_private.order_return_refund(uuid,integer,uuid,uuid,text),public.shopthie_order_return_refund(uuid,integer,uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function shopthie_private.fulfillment_read(uuid,integer,integer,uuid),public.shopthie_fulfillment_read(uuid,integer,integer,uuid),
  shopthie_private.fulfillment_claim(uuid,integer,uuid,text,integer,uuid,integer),public.shopthie_fulfillment_claim(uuid,integer,uuid,text,integer,uuid,integer),
  shopthie_private.fulfillment_transition(uuid,integer,uuid,uuid,text,text),public.shopthie_fulfillment_transition(uuid,integer,uuid,uuid,text,text),
  shopthie_private.fulfillment_collect(uuid,integer,uuid,uuid,text),public.shopthie_fulfillment_collect(uuid,integer,uuid,uuid,text),
  shopthie_private.order_return_refund(uuid,integer,uuid,uuid,text),public.shopthie_order_return_refund(uuid,integer,uuid,uuid,text)
  to authenticated;
commit;
