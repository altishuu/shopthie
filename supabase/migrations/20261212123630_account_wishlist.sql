-- B6: controlled Customer wishlist only. Deployment of this migration does not enable it.
begin;

insert into shopthie_private.app_modules(id) values ('account_wishlist');
insert into shopthie_private.app_module_dependencies values
  ('account_wishlist', 'identity'), ('account_wishlist', 'access');
insert into shopthie_private.app_permissions values ('wishlist.manage_own', 'account_wishlist');
insert into shopthie_private.app_role_permissions values ('customer', 'wishlist.manage_own');

create table shopthie_private.account_wishlists (
  user_id uuid primary key references shopthie_private.app_accounts(user_id) on delete cascade,
  revision integer not null default 0 check (revision >= 0),
  saved text[] not null default '{}',
  removed text[] not null default '{}'
);
alter table shopthie_private.account_wishlists enable row level security;
revoke all on shopthie_private.account_wishlists from public, anon, authenticated, service_role;

-- Require the live provider session as well as current application membership/MFA.
-- The UUID only binds an intent to that session; it never authorizes a request.
create function shopthie_private.wishlist_session() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare
  session_claim text := auth.jwt()->>'session_id';
  live_session uuid;
begin
  if session_claim is null or session_claim collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or auth.jwt()->>'is_anonymous' = 'true'
    or not shopthie_private.has_permission('wishlist.manage_own') then
    raise insufficient_privilege using message = 'wishlist_denied';
  end if;
  select s.id into live_session
  from auth.sessions s join auth.users u on u.id = s.user_id
  where s.id = session_claim::uuid and s.user_id = auth.uid()
    and (s.not_after is null or s.not_after > statement_timestamp())
    and u.email_confirmed_at <= statement_timestamp()
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= statement_timestamp());
  if live_session is null then
    raise insufficient_privilege using message = 'wishlist_denied';
  end if;
  return live_session;
end;
$$;
revoke all on function shopthie_private.wishlist_session() from public, anon, authenticated, service_role;

create function shopthie_private.wishlist_read() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor_session uuid := shopthie_private.wishlist_session();
  book shopthie_private.account_wishlists;
  visible jsonb;
begin
  select * into book from shopthie_private.account_wishlists where user_id = auth.uid();
  select jsonb_agg(p.id order by p.id collate "C") into visible
    from shopthie_private.catalog_products p
    where p.id = any(book.saved) and not exists (
      select 1 from shopthie_private.catalog_hidden_products h where h.product_id = p.id
    );
  return jsonb_build_object('session', actor_session, 'revision', coalesce(book.revision, 0),
                           'ids', coalesce(visible, '[]'::jsonb));
end;
$$;
revoke all on function shopthie_private.wishlist_read() from public, anon, authenticated, service_role;
grant execute on function shopthie_private.wishlist_read() to authenticated;

create function public.shopthie_wishlist_read() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select shopthie_private.wishlist_read();
$$;
revoke all on function public.shopthie_wishlist_read() from public, anon, authenticated, service_role;
grant execute on function public.shopthie_wishlist_read() to authenticated;

create function shopthie_private.wishlist_change(p_session uuid, p_revision integer, p_op text, p_ids jsonb)
returns text language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  actor_id uuid := auth.uid();
  book shopthie_private.account_wishlists;
  saved_ids text[];
  removed_ids text[];
  product_id text;
begin
  if shopthie_private.wishlist_session() is distinct from p_session then
    raise insufficient_privilege using message = 'wishlist_denied';
  end if;
  if p_op is null or p_op not in ('import', 'add', 'remove') or p_revision is null or p_revision < 0
    or jsonb_typeof(p_ids) is distinct from 'array' then
    raise invalid_parameter_value using message = 'wishlist_invalid';
  end if;
  if jsonb_array_length(p_ids) not between 1 and (case when p_op = 'import' then 20 else 1 end)
    or exists (select 1 from jsonb_array_elements(p_ids) item
      where jsonb_typeof(item) <> 'string' or char_length(item #>> '{}') not between 1 and 80) then
    raise invalid_parameter_value using message = 'wishlist_invalid';
  end if;

  -- Serialize the first write as well as updates; recheck permissions after waiting.
  perform 1 from shopthie_private.app_accounts where user_id = actor_id for update;
  if not found or shopthie_private.wishlist_session() is distinct from p_session then
    raise insufficient_privilege using message = 'wishlist_denied';
  end if;
  select * into book from shopthie_private.account_wishlists where user_id = actor_id;
  if p_revision <> coalesce(book.revision, 0) then return 'stale'; end if;
  saved_ids := coalesce(book.saved, '{}');
  removed_ids := coalesce(book.removed, '{}');
  for product_id in
    select p.id from shopthie_private.catalog_products p
    where p_ids ? p.id and not exists (
      select 1 from shopthie_private.catalog_hidden_products h where h.product_id = p.id
    )
  loop
    if p_op = 'remove' and product_id = any(saved_ids) then
      saved_ids := array_remove(saved_ids, product_id);
      removed_ids := array_append(removed_ids, product_id);
    elsif p_op <> 'remove' and not (product_id = any(saved_ids))
      and (p_op = 'add' or not (product_id = any(removed_ids))) then
      saved_ids := array_append(saved_ids, product_id);
      removed_ids := array_remove(removed_ids, product_id);
    end if;
  end loop;
  if saved_ids = coalesce(book.saved, '{}') then return 'unchanged'; end if;
  insert into shopthie_private.account_wishlists(user_id, revision, saved, removed)
    values (actor_id, p_revision + 1, saved_ids, removed_ids)
    on conflict (user_id) do update set revision = excluded.revision,
      saved = excluded.saved, removed = excluded.removed;
  return 'saved';
end;
$$;
revoke all on function shopthie_private.wishlist_change(uuid, integer, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function shopthie_private.wishlist_change(uuid, integer, text, jsonb) to authenticated;

create function public.shopthie_wishlist_change(p_session uuid, p_revision integer, p_op text, p_ids jsonb)
returns text language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.wishlist_change(p_session, p_revision, p_op, p_ids);
$$;
revoke all on function public.shopthie_wishlist_change(uuid, integer, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.shopthie_wishlist_change(uuid, integer, text, jsonb) to authenticated;

commit;
