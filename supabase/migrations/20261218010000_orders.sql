-- Customer orders are opt-in. No payment provider, reservation or background writer.
begin;
set local lock_timeout = '1s';
insert into shopthie_private.app_modules(id) values ('orders');
insert into shopthie_private.app_module_dependencies values
  ('orders','inventory'), ('orders','addresses'), ('orders','audit');
insert into shopthie_private.app_permissions values ('orders.manage_own','orders');
insert into shopthie_private.app_role_permissions values ('customer','orders.manage_own');

-- Fulfillment survives edits to the catalog and address book. Amounts are USD cents.
create table shopthie_private.customer_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  checkout_key uuid not null,
  address_revision integer not null check (address_revision > 0),
  delivery jsonb not null check (jsonb_typeof(delivery)='object'),
  lines jsonb not null check (jsonb_array_length(lines) between 1 and 100),
  currency text not null default 'USD' check (currency='USD'),
  payment text not null check (payment='pay_on_delivery'),
  delivery_minor integer not null default 0 check (delivery_minor=0),
  tax_minor integer not null default 0 check (tax_minor=0),
  total_minor bigint not null check (total_minor between 0 and 4999999500),
  placed_at timestamptz not null default clock_timestamp(),
  status text not null default 'placed' check (status in ('placed','cancelled')),
  cancelled_at timestamptz,
  check ((status='cancelled')=(cancelled_at is not null)),
  unique(customer_id,checkout_key)
);
alter table shopthie_private.customer_orders enable row level security;
revoke all on shopthie_private.customer_orders from public,anon,authenticated,service_role;
alter table shopthie_private.inventory_adjustments
  add column order_id uuid references shopthie_private.customer_orders(id),
  drop constraint inventory_adjustments_reason_check,
  add check (reason in ('initial_count','received','correction','damaged','order_placed','order_cancelled')),
  add check ((order_id is not null)=(reason in ('order_placed','order_cancelled')) and
    (order_id is null or receipt_id is null));
create unique index inventory_order_movement on shopthie_private.inventory_adjustments
  (order_id,product_id,variant_id,reason) where order_id is not null;

create function shopthie_private.order_session() returns uuid
language plpgsql volatile security invoker set search_path='' as $$
declare proof uuid;
begin
  if current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.jwt()->>'is_anonymous'='true' or not shopthie_private.has_permission('orders.manage_own')
    or not shopthie_private.has_permission('address.manage_own') or not shopthie_private.inventory_enabled()
    or not exists (select from shopthie_private.app_user_roles where user_id=auth.uid() and role_id='customer') then
    raise insufficient_privilege using message='orders_denied'; end if;
  select s.id into proof from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id::text=auth.jwt()->>'session_id' and s.user_id=auth.uid() and s.aal::text=auth.jwt()->>'aal'
      and auth.jwt()->>'exp' ~ '^[0-9]{1,11}$' and (auth.jwt()->>'exp')::bigint>extract(epoch from clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp()) and u.email_confirmed_at<=clock_timestamp()
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp());
  if proof is null then raise insufficient_privilege using message='orders_denied'; end if;
  return proof;
end;
$$;

create function shopthie_private.orders_read() returns jsonb
language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare proof uuid := shopthie_private.order_session(); result jsonb;
begin
  select jsonb_build_object('session',proof,'book',shopthie_private.addresses_read(),
    'orders',coalesce(jsonb_agg(jsonb_build_object('id',id,'key',checkout_key,'status',status,
      'placedAt',placed_at,'cancelledAt',cancelled_at,'delivery',delivery,'lines',lines,
      'payment',payment,'currency',currency,'deliveryMinor',delivery_minor,'taxMinor',tax_minor,
      'totalMinor',total_minor) order by placed_at desc,id desc),'[]')) into result
    from shopthie_private.customer_orders where customer_id=auth.uid();
  if shopthie_private.order_session() is distinct from proof then
    raise insufficient_privilege using message='orders_denied'; end if;
  return result;
end;
$$;
create function public.shopthie_orders_read() returns jsonb
language sql volatile security invoker set search_path='' as $$ select shopthie_private.orders_read(); $$;

-- Address writers serialize on the same account, including the first insert.
create function shopthie_private.order_lock(p_session uuid) returns void
language plpgsql volatile security invoker set search_path='' as $$
begin
  if shopthie_private.order_session() is distinct from p_session then
    raise insufficient_privilege using message='orders_denied'; end if;
  perform from shopthie_private.app_accounts where user_id=auth.uid() for update;
  if not found or shopthie_private.order_session() is distinct from p_session then
    raise insufficient_privilege using message='orders_denied'; end if;
end;
$$;

-- Caller holds all product locks. Confirm each new balance and the audit event or abort everything.
create function shopthie_private.order_record(p_order shopthie_private.customer_orders,p_session uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare item jsonb; b shopthie_private.inventory_balances; movement shopthie_private.inventory_adjustments;
begin
  for item in select value from jsonb_array_elements(p_order.lines) loop
    select * into strict b from shopthie_private.inventory_balances
      where product_id=item->>'productId' and variant_id=item->>'variantId';
    movement.product_id:=b.product_id; movement.variant_id:=b.variant_id; movement.revision:=b.revision+1;
    movement.order_id:=p_order.id; movement.actor_id:=auth.uid(); movement.reason:='order_'||p_order.status;
    movement.recorded_at:=coalesce(p_order.cancelled_at,p_order.placed_at);
    movement.quantity:=b.quantity+(item->>'quantity')::integer * (case when p_order.status='placed' then -1 else 1 end);
    insert into shopthie_private.inventory_adjustments values (movement.*);
    if not found or not exists(select from shopthie_private.inventory_adjustments a where a is not distinct from movement)
      or not exists(select from shopthie_private.inventory_balances a where a.product_id=b.product_id and a.variant_id=b.variant_id
        and a.revision=movement.revision and a.quantity=movement.quantity) then raise exception 'order_unconfirmed'; end if;
  end loop;
  perform shopthie_private.staff_audit(auth.uid(),p_order.id,
    case when p_order.status='placed' then 'order.place' else 'order.cancel' end,'customer_request','saved');
  if shopthie_private.order_session() is distinct from p_session
    or not exists(select from shopthie_private.customer_orders o where o is not distinct from p_order) then
    raise exception 'order_unconfirmed'; end if;
  return jsonb_build_object('id',p_order.id);
end;
$$;

create function shopthie_private.order_place(p_session uuid,p_key uuid,p_address uuid,p_revision integer,p_payment text,p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare
  placed shopthie_private.customer_orders; destination jsonb; item jsonb; reviewed jsonb;
  b shopthie_private.inventory_balances; amount integer; total bigint:=0; units integer; option_label text; locked integer;
begin
  perform shopthie_private.order_lock(p_session);
  if p_payment is distinct from 'pay_on_delivery' or p_key is null or p_address is null or p_revision is null or p_revision<1
    or jsonb_typeof(p_lines) is distinct from 'array' then return '"invalid"'; end if;
  if jsonb_array_length(p_lines) not between 1 and 100 or octet_length(p_lines::text)>100000 then return '"invalid"'; end if;
  select * into placed from shopthie_private.customer_orders where customer_id=auth.uid() and checkout_key=p_key;
  if found then
    if placed.lines<>p_lines or placed.delivery->>'id'<>p_address::text or placed.address_revision<>p_revision then
      return '"conflict"'; end if;
    return jsonb_build_object('id',placed.id);
  end if;
  select to_jsonb(a)-'user_id' into destination from shopthie_private.addresses a
    join shopthie_private.address_books book using(user_id)
    where a.user_id=auth.uid() and a.id=p_address and book.revision=p_revision;
  if not found then return '"address_changed"'; end if;
  if (select count(distinct (value->>'productId',value->>'variantId')) from jsonb_array_elements(p_lines))
    <>jsonb_array_length(p_lines) then return '"invalid"'; end if;
  -- Inventory, receiving, price and visibility writers lock the stable parent first.
  -- Read the latest publication, price and ledger in NEW statements after waiting.
  perform from shopthie_private.catalog_products where id in
    (select value->>'productId' from jsonb_array_elements(p_lines)) order by id for update;
  get diagnostics locked = row_count;
  if locked<>(select count(distinct value->>'productId') from jsonb_array_elements(p_lines)) then
    return '"unavailable"'; end if;
  if shopthie_private.order_session() is distinct from p_session then
    raise insufficient_privilege using message='orders_denied'; end if;
  for item in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(item->'quantity') is distinct from 'number' or item->>'quantity' !~ '^[1-5]$' then
      return '"invalid"'; end if;
    units:=(item->>'quantity')::integer;
    select * into b from shopthie_private.inventory_balances where product_id=item->>'productId' and variant_id=item->>'variantId';
    if not found or b.quantity<units or b.revision=2147483647 or exists(
      select from shopthie_private.catalog_hidden_products where product_id=b.product_id) then return '"unavailable"'; end if;
    select price_minor into strict amount from shopthie_private.catalog_products where id=b.product_id;
    option_label:=case when b.variant_id='standard' then 'Standard'
      when b.variant_id like '%-photographed' then 'Photographed model' else left(right(b.variant_id,5),3)||' GB' end;
    reviewed:=jsonb_build_object('productId',b.product_id,'variantId',b.variant_id,'name',b.name,
      'option',option_label,'quantity',units,'unitMinor',amount);
    if reviewed<>item then return '"changed"'; end if;
    total:=total+amount*units;
  end loop;
  placed.id:=gen_random_uuid(); placed.customer_id:=auth.uid(); placed.checkout_key:=p_key;
  placed.address_revision:=p_revision; placed.delivery:=destination; placed.lines:=p_lines;
  placed.currency:='USD'; placed.payment:='pay_on_delivery'; placed.delivery_minor:=0; placed.tax_minor:=0;
  placed.total_minor:=total; placed.status:='placed'; placed.placed_at:=clock_timestamp();
  insert into shopthie_private.customer_orders values (placed.*);
  return shopthie_private.order_record(placed,p_session);
end;
$$;
create function public.shopthie_order_place(p_session uuid,p_key uuid,p_address uuid,p_revision integer,p_payment text,p_lines jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select shopthie_private.order_place(p_session,p_key,p_address,p_revision,p_payment,p_lines);
$$;

create function shopthie_private.order_cancel(p_session uuid,p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare placed shopthie_private.customer_orders;
begin
  perform shopthie_private.order_lock(p_session);
  select * into placed from shopthie_private.customer_orders where customer_id=auth.uid() and id=p_id for update;
  if not found then return '"unavailable"'; end if;
  if placed.status='cancelled' then return jsonb_build_object('id',p_id); end if;
  if placed.status<>'placed' then return '"unavailable"'; end if;
  perform from shopthie_private.catalog_products where id in
    (select value->>'productId' from jsonb_array_elements(placed.lines)) order by id for update;
  -- Restore even hidden options. Ledger bounds are enforced atomically on insert.
  placed.status:='cancelled'; placed.cancelled_at:=clock_timestamp();
  update shopthie_private.customer_orders set status=placed.status,cancelled_at=placed.cancelled_at where id=p_id;
  return shopthie_private.order_record(placed,p_session);
end;
$$;
create function public.shopthie_order_cancel(p_session uuid,p_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$ select shopthie_private.order_cancel(p_session,p_id); $$;

revoke all on function shopthie_private.order_session(),shopthie_private.order_lock(uuid),
  shopthie_private.order_record(shopthie_private.customer_orders,uuid),
  shopthie_private.order_cancel(uuid,uuid),public.shopthie_order_cancel(uuid,uuid),
  shopthie_private.orders_read(),public.shopthie_orders_read(),
  shopthie_private.order_place(uuid,uuid,uuid,integer,text,jsonb),public.shopthie_order_place(uuid,uuid,uuid,integer,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function shopthie_private.orders_read(),public.shopthie_orders_read(),
  shopthie_private.order_cancel(uuid,uuid),public.shopthie_order_cancel(uuid,uuid),
  shopthie_private.order_place(uuid,uuid,uuid,integer,text,jsonb),public.shopthie_order_place(uuid,uuid,uuid,integer,text,jsonb)
  to authenticated;
commit;
