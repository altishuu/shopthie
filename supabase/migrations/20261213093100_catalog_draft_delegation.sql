-- C4: draft-content only. This migration designates no users.
begin;

-- Supplemental designations do not change the account's existing role.
-- Bind them to the current role revision so changing roles retires old grants.
create table shopthie_private.catalog_draft_grants (
  user_id uuid primary key references shopthie_private.app_user_roles(user_id) on delete cascade,
  designation text not null check (designation in ('admin', 'catalog_manager')),
  role_revision integer not null check (role_revision >= 0)
);
create table shopthie_private.catalog_draft_audit (
  draft_id text not null references shopthie_private.catalog_product_entries(id),
  revision integer not null check (revision >= 0),
  actor_id uuid not null,
  designation text not null check (designation in ('owner', 'admin', 'catalog_manager')),
  event_type text not null check (event_type in ('draft_created', 'draft_edited')),
  created_at timestamptz not null,
  primary key (draft_id, revision)
);
create table shopthie_private.catalog_draft_grant_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  subject_id uuid not null,
  designation text not null check (designation in ('admin', 'catalog_manager')),
  action text not null check (action in ('grant', 'revoke')),
  role_revision integer not null check (role_revision >= 0),
  reason_category text not null check (reason_category in ('staff_assignment', 'account_security')),
  created_at timestamptz not null default clock_timestamp()
);
alter table shopthie_private.catalog_draft_grants enable row level security;
alter table shopthie_private.catalog_draft_audit enable row level security;
alter table shopthie_private.catalog_draft_grant_audit enable row level security;
revoke all on shopthie_private.catalog_draft_grants, shopthie_private.catalog_draft_audit
  from public, anon, authenticated, service_role;
revoke all on shopthie_private.catalog_draft_grant_audit from public, anon, authenticated, service_role;

-- Only the existing Owner-only staff-management proof can confer or remove
-- draft authority. The grant/revoke and its accountability record share one
-- transaction, while the current role revision prevents stale designations.
create function shopthie_private.catalog_draft_grant(
  p_subject uuid, p_designation text, p_grant boolean, p_role_revision integer, p_reason text
) returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  actor uuid := auth.uid();
  role_row shopthie_private.app_user_roles;
  grant_row shopthie_private.catalog_draft_grants;
  proof jsonb;
  action text := case when p_grant then 'grant' else 'revoke' end;
  changed integer;
  audit shopthie_private.catalog_draft_grant_audit;
begin
  if actor is null or p_subject is null or actor = p_subject
    or p_designation not in ('admin', 'catalog_manager')
    or p_role_revision is null or p_role_revision < 0
    or p_reason not in ('staff_assignment', 'account_security')
    or current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '22023', message = 'catalog_draft_grant_invalid_input';
  end if;
  proof := shopthie_private.staff_lock(actor, p_subject, p_grant);
  select * into role_row from shopthie_private.app_user_roles where user_id = p_subject for share;
  if role_row.role_revision <> p_role_revision
    or (p_designation = 'admin' and role_row.role_id <> 'admin')
    or (p_designation = 'catalog_manager' and role_row.role_id <> 'customer') then
    raise exception using errcode = 'P0001', message = 'catalog_draft_grant_conflict';
  end if;
  select * into grant_row from shopthie_private.catalog_draft_grants
    where user_id = p_subject for update;
  if p_grant then
    if grant_row.user_id is not null then
      raise exception using errcode = '22023', message = 'catalog_draft_grant_unchanged';
    end if;
    insert into shopthie_private.catalog_draft_grants(user_id, designation, role_revision)
      values (p_subject, p_designation, p_role_revision);
  else
    if grant_row.user_id is null or grant_row.designation <> p_designation
      or grant_row.role_revision <> p_role_revision then
      raise exception using errcode = 'P0001', message = 'catalog_draft_grant_conflict';
    end if;
    delete from shopthie_private.catalog_draft_grants where user_id = p_subject;
    get diagnostics changed = row_count;
    if changed <> 1 then
      raise exception using errcode = 'P0001', message = 'catalog_draft_grant_conflict';
    end if;
  end if;
  audit := row(gen_random_uuid(), actor, p_subject, p_designation, action,
    p_role_revision, p_reason, clock_timestamp());
  insert into shopthie_private.catalog_draft_grant_audit values (audit.*);
  if not exists (select 1 from shopthie_private.catalog_draft_grant_audit a
    where a is not distinct from audit) then
    raise exception using errcode = '42501', message = 'catalog_draft_grant_audit_failed';
  end if;
  perform proof;
  return jsonb_build_object('subject', p_subject, 'designation', p_designation,
    'action', action, 'role_revision', p_role_revision);
end;
$$;
create function public.shopthie_catalog_draft_grant(
  p_subject uuid, p_designation text, p_grant boolean, p_role_revision integer, p_reason text
) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.catalog_draft_grant(p_subject, p_designation, p_grant, p_role_revision, p_reason);
$$;
revoke all on function shopthie_private.catalog_draft_grant(uuid, text, boolean, integer, text),
  public.shopthie_catalog_draft_grant(uuid, text, boolean, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function shopthie_private.catalog_draft_grant(uuid, text, boolean, integer, text),
  public.shopthie_catalog_draft_grant(uuid, text, boolean, integer, text)
  to authenticated;

create function shopthie_private.catalog_draft_designation() returns text
language sql stable set search_path = '' as $$
  select case when shopthie_private.catalog_can_edit() then 'owner' else (
    select g.designation from shopthie_private.catalog_draft_grants g
    join shopthie_private.app_user_roles r using (user_id, role_revision)
    join shopthie_private.app_accounts a using (user_id)
    join auth.users u on u.id = g.user_id
    where g.user_id = auth.uid() and a.status = 'active'
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
      and auth.jwt()->>'aal' = 'aal2'
      and exists (select 1 from auth.mfa_factors f where f.user_id = g.user_id
        and f.factor_type = 'totp' and f.status = 'verified')
      and exists (select 1 from shopthie_private.app_modules m where m.id = 'product_catalog' and m.enabled)
      and ((g.designation = 'admin' and r.role_id = 'admin' and shopthie_private.has_permission('staff.enter'))
        or (g.designation = 'catalog_manager' and r.role_id = 'customer'))
  ) end;
$$;

-- Self-only access signal; application checks it against verified identity.
create function shopthie_private.catalog_draft_access()
returns table (user_id uuid, designation text)
language sql stable security definer set search_path = '' as $$
  select auth.uid(), g.designation
  from (select shopthie_private.catalog_draft_designation() as designation) g
  where g.designation is not null;
$$;
create function public.shopthie_catalog_draft_access()
returns table (user_id uuid, designation text)
language sql stable security invoker set search_path = '' as $$
  select * from shopthie_private.catalog_draft_access();
$$;
revoke all on function shopthie_private.catalog_draft_designation(), shopthie_private.catalog_draft_access(),
  public.shopthie_catalog_draft_access() from public, anon, authenticated, service_role;
grant execute on function shopthie_private.catalog_draft_access(), public.shopthie_catalog_draft_access() to authenticated;

create or replace function shopthie_private.catalog_drafts()
returns table (id text, revision integer, name text, description text, price_minor integer,
  brand text, category text, demo_stock integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if shopthie_private.catalog_draft_designation() is null then
    raise insufficient_privilege using message = 'Product draft access is unavailable.';
  end if;
  return query select d.id, d.revision, d.name, d.description, d.price_minor, d.brand, d.category, d.demo_stock
    from shopthie_private.catalog_product_entries d where d.published_id is null order by d.id collate "C";
end;
$$;

create or replace function shopthie_private.catalog_draft_save(
  p_id text, p_revision integer, p_name text, p_description text, p_price_minor integer,
  p_brand text, p_category text, p_demo_stock integer
) returns text
language plpgsql volatile security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  whitespace constant text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
  v_name text := nullif(btrim(p_name, whitespace), '');
  v_description text := nullif(btrim(replace(p_description, E'\r\n', E'\n'), whitespace), '');
  v_brand text := nullif(btrim(p_brand, whitespace), '');
  designation text := shopthie_private.catalog_draft_designation();
  locked_subject uuid;
  event shopthie_private.catalog_draft_audit;
  recorded shopthie_private.catalog_draft_audit;
  previous shopthie_private.catalog_product_entries;
  expected shopthie_private.catalog_product_entries;
  saved shopthie_private.catalog_product_entries;
begin
  if designation is null then
    raise insufficient_privilege using message = 'Product draft access is unavailable.';
  end if;
  if designation <> 'owner' then
    if p_price_minor is not null or p_demo_stock is not null then
      raise insufficient_privilege using message = 'Only the Owner can set draft commerce fields.';
    end if;
    -- Serialize successful saves with explicit grant deletion/replacement.
    select g.user_id into locked_subject from shopthie_private.catalog_draft_grants g
      where g.user_id = auth.uid() for share;
    if locked_subject is null or shopthie_private.catalog_draft_designation() is distinct from designation then
      raise insufficient_privilege using message = 'Product draft access is unavailable.';
    end if;
  end if;
  if p_id is null or char_length(p_id) not between 1 and 80 or p_id collate "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or p_revision < 0 then return 'invalid'; end if;

  if p_revision is null then
    if exists (select 1 from shopthie_private.catalog_products p where p.id = p_id) then return 'taken'; end if;
    expected := row(p_id, 0, v_name, v_description, p_price_minor, v_brand, p_category, p_demo_stock, null);
    insert into shopthie_private.catalog_product_entries values (expected.*)
      on conflict (id) do nothing returning * into saved;
    if shopthie_private.catalog_draft_designation() is distinct from designation then
      raise insufficient_privilege using message = 'Product draft access is unavailable.';
    end if;
    if saved.id is null then return 'taken'; end if;
  else
    select d.* into previous from shopthie_private.catalog_product_entries d where d.id = p_id for update;
    if shopthie_private.catalog_draft_designation() is distinct from designation then
      raise insufficient_privilege using message = 'Product draft access is unavailable.';
    end if;
    if previous.id is null or previous.published_id is not null or previous.revision <> p_revision then
      return 'stale';
    end if;
    if designation <> 'owner' then
      -- Delegates omit these fields; keep the Owner's current values under the row lock.
      p_price_minor := previous.price_minor;
      p_demo_stock := previous.demo_stock;
    end if;
    expected := row(p_id, p_revision, v_name, v_description, p_price_minor, v_brand, p_category, p_demo_stock, null);
    if expected is not distinct from previous then return 'unchanged'; end if;
    expected.revision := previous.revision + 1;
    update shopthie_private.catalog_product_entries d set revision = expected.revision, name = v_name,
      description = v_description, price_minor = p_price_minor, brand = v_brand, category = p_category,
      demo_stock = p_demo_stock where d.id = p_id returning d.* into saved;
  end if;
  if saved is distinct from expected then raise exception 'Draft could not be saved.'; end if;
  event := row(saved.id, saved.revision, auth.uid(), designation,
    case when p_revision is null then 'draft_created' else 'draft_edited' end, clock_timestamp());
  insert into shopthie_private.catalog_draft_audit values (event.*) returning * into recorded;
  if recorded is distinct from event or not exists (
    select 1 from shopthie_private.catalog_draft_audit a
    where a.draft_id = saved.id and a.revision = saved.revision and a is not distinct from event
  ) then raise exception 'Product draft audit could not be recorded.'; end if;
  return 'saved';
exception when check_violation then return 'invalid';
end;
$$;
commit;
