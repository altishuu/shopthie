-- Area14: Owner-only Customer/Admin assignments. No identity is selected here.
begin;
set local lock_timeout='1s';
set local statement_timeout='15s';
lock table shopthie_private.app_user_roles in access exclusive mode nowait;
alter table shopthie_private.app_user_roles add column role_revision integer not null default 0 check(role_revision>=0);
create function shopthie_private.staff_role_revision_guard() returns trigger
language plpgsql volatile security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.role_revision is distinct from 0 then
      raise exception using errcode='42501',message='staff_management_denied';
    end if;
  else
    if new.user_id is distinct from old.user_id or new.role_revision is distinct from old.role_revision then
      raise exception using errcode='42501',message='staff_management_denied';
    end if;
    if new.role_id is distinct from old.role_id then
      if old.role_revision=2147483647 then
        raise exception using errcode='P0001',message='staff_management_conflict';
      end if;
      new.role_revision:=old.role_revision+1;
      new.assigned_at:=clock_timestamp();
    else
      new.role_revision:=old.role_revision;
      new.assigned_at:=old.assigned_at;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function shopthie_private.staff_role_revision_guard() from public,anon,authenticated,service_role;
-- Alphabetically before the unchanged freeze guard; no bypass of either guard.
create trigger a_staff_role_revision before insert or update on shopthie_private.app_user_roles
for each row execute function shopthie_private.staff_role_revision_guard();
alter table shopthie_private.app_user_roles enable always trigger a_staff_role_revision;
update shopthie_private.app_modules set enabled=true where id='staff';

create function shopthie_private.staff_modules() returns boolean
language sql volatile security invoker set search_path='' as $$
  select (select count(*)=5 and bool_and(enabled) from shopthie_private.app_modules
    where id in ('identity','access','audit','profiles','staff'))
    and exists(select 1 from shopthie_private.app_permissions where id='staff.manage' and module_id='staff')
    and (select count(*)=1 and bool_and(role_id='owner') from shopthie_private.app_role_permissions where permission_id='staff.manage')
    and (select count(*)=3 and bool_and(depends_on in ('profiles','access','audit')) from shopthie_private.app_module_dependencies where module_id='staff')
    and shopthie_private.has_permission('staff.manage') and shopthie_private.has_permission('staff.enter');
$$;
create function shopthie_private.staff_native_eligible(p_subject uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
  select exists(select 1 from auth.users u join shopthie_private.app_accounts a on a.user_id=u.id
    where u.id=p_subject and a.status='active' and u.deleted_at is null
      and u.email_confirmed_at is not null and u.email_confirmed_at<=clock_timestamp()
      and (u.banned_until is null or u.banned_until<=clock_timestamp()));
$$;
create function shopthie_private.staff_owner_proof(p_subject uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=auth.jwt(); item jsonb; stamp numeric; newest numeric; expiration numeric;
  sid uuid; fid uuid; proof timestamptz; expiry timestamptz;
begin
  if p_subject is null or auth.uid() is distinct from p_subject
    or not shopthie_private.staff_modules() or not shopthie_private.staff_native_eligible(p_subject)
    or not exists(select 1 from shopthie_private.app_user_roles where user_id=p_subject and role_id='owner')
    or c->>'aal' is distinct from 'aal2' or jsonb_typeof(c->'session_id') is distinct from 'string'
    or (c->>'session_id') collate "C" !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or jsonb_typeof(c->'exp') is distinct from 'number' or (c->>'exp') collate "C" !~ '^[0-9]{1,12}$'
    or jsonb_typeof(c->'amr') is distinct from 'array' then return null; end if;
  expiration:=(c->>'exp')::numeric;
  if expiration<=extract(epoch from clock_timestamp()) or expiration>253402300799 then return null; end if;
  for item in select value from jsonb_array_elements(c->'amr') loop
    if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item->'method') is distinct from 'string'
      or length(item->>'method')=0 or jsonb_typeof(item->'timestamp') is distinct from 'number'
      or (item->>'timestamp') collate "C" !~ '^[0-9]{1,12}$' then return null; end if;
    stamp:=(item->>'timestamp')::numeric;
    if stamp=0 or stamp>extract(epoch from clock_timestamp()) then return null; end if;
    if item->>'method'='totp' then newest:=greatest(newest,stamp); end if;
  end loop;
  if newest is null or newest<=extract(epoch from clock_timestamp())-300 then return null; end if;
  sid:=(c->>'session_id')::uuid; proof:=to_timestamp(newest::double precision); expiry:=to_timestamp(expiration::double precision);
  select s.factor_id into fid from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id
    where s.id=sid and s.user_id=p_subject and s.aal::text='aal2'
      and f.factor_type::text='totp' and f.status::text='verified'
      and (s.not_after is null or s.not_after>clock_timestamp())
      and s.created_at is not null and s.created_at<=clock_timestamp() and s.created_at<=proof+interval '1 second'
      and (s.refreshed_at is null or (s.refreshed_at at time zone 'UTC')<=clock_timestamp());
  if fid is null then return null; end if;
  return jsonb_build_object('session',sid,'factor',fid,'proof',proof,'expiry',expiry);
end;
$$;
-- Account parents first, in UUID order, before any membership DML or provider
-- child locks. All native users precede session/factors, never provider DDL.
create function shopthie_private.staff_lock(p_actor uuid,p_target uuid,p_grant boolean) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb; checked jsonb; fid uuid;
begin
  perform shopthie_private.staff_assert_environment();
  lock table shopthie_private.app_accounts,shopthie_private.app_user_roles,shopthie_private.profiles in row share mode nowait;
  lock table shopthie_private.app_modules,shopthie_private.app_module_dependencies,
    shopthie_private.app_permissions,shopthie_private.app_role_permissions in share mode nowait;
  perform user_id from shopthie_private.app_accounts where user_id in (p_actor,p_target) order by user_id for update nowait;
  if not exists(select 1 from shopthie_private.app_accounts where user_id=p_actor)
    or (p_target is not null and not exists(select 1 from shopthie_private.app_accounts where user_id=p_target)) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  perform user_id from shopthie_private.app_user_roles where user_id in (p_actor,p_target) order by user_id for share nowait;
  perform user_id from shopthie_private.profiles where user_id=p_target for share nowait;
  perform id from auth.users where id in (p_actor,p_target) order by id for share nowait;
  if not exists(select 1 from auth.users where id=p_actor)
    or (p_target is not null and not exists(select 1 from auth.users where id=p_target)) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  proof:=shopthie_private.staff_owner_proof(p_actor);
  if proof is null then raise exception using errcode='42501',message='staff_management_denied'; end if;
  perform id from auth.sessions where id=(proof->>'session')::uuid and user_id=p_actor for share nowait;
  if not found then raise exception using errcode='42501',message='staff_management_denied'; end if;
  perform id from auth.mfa_factors where id=(proof->>'factor')::uuid and user_id=p_actor for share nowait;
  if not found then raise exception using errcode='42501',message='staff_management_denied'; end if;
  if p_grant then
    select id into fid from auth.mfa_factors where user_id=p_target and status::text='verified' and factor_type::text='totp' order by id limit 1 for share nowait;
    if fid is null or not shopthie_private.staff_native_eligible(p_target) then
      raise exception using errcode='42501',message='staff_management_denied'; end if;
    proof:=proof||jsonb_build_object('target_factor',fid);
  end if;
  checked:=shopthie_private.staff_owner_proof(p_actor);
  if checked is null or checked is distinct from (proof-'target_factor') then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  return proof;
end;
$$;
create function shopthie_private.staff_management_ready() returns boolean
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
begin
  if current_setting('transaction_isolation')<>'read committed' then return false; end if;
  perform shopthie_private.staff_lock(auth.uid(),null,false);
  return true;
exception when others then return false;
end;
$$;
create function public.shopthie_staff_management_ready() returns boolean
language sql volatile security invoker set search_path='' as $$select shopthie_private.staff_management_ready();$$;
revoke all on function shopthie_private.staff_modules(),shopthie_private.staff_native_eligible(uuid),
  shopthie_private.staff_owner_proof(uuid),shopthie_private.staff_lock(uuid,uuid,boolean),
  shopthie_private.staff_management_ready(),public.shopthie_staff_management_ready() from public,anon,authenticated,service_role;
grant execute on function shopthie_private.staff_management_ready(),public.shopthie_staff_management_ready() to authenticated;
create function shopthie_private.staff_audit(p_actor uuid,p_target uuid,p_event text,p_reason text,p_outcome text) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare expected shopthie_private.audit_events; inserted shopthie_private.audit_events;
begin
  lock table shopthie_private.audit_events in row exclusive mode nowait;
  expected.id:=gen_random_uuid(); expected.actor_id:=p_actor; expected.target_id:=p_target;
  expected.event_type:=p_event; expected.reason_category:=p_reason; expected.outcome:=p_outcome; expected.created_at:=clock_timestamp();
  insert into shopthie_private.audit_events(id,actor_id,target_id,event_type,reason_category,outcome,created_at)
    values(expected.id,expected.actor_id,expected.target_id,expected.event_type,expected.reason_category,expected.outcome,expected.created_at)
    returning * into inserted;
  if inserted is distinct from expected or not exists(select 1 from shopthie_private.audit_events e where e is not distinct from expected) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
exception when others then
  raise exception using errcode='42501',message='staff_management_denied';
end;
$$;
create function shopthie_private.staff_target_lookup(p_username text,p_reason text) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare actor uuid:=auth.uid(); subject uuid; result jsonb; checked jsonb; proof jsonb;
begin
  if current_setting('transaction_isolation')<>'read committed' or actor is null then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  if p_username is null or p_username collate "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'
    or p_reason is null or p_reason not in ('staff_assignment','account_security') then
    raise exception using errcode='22023',message='staff_management_invalid_input'; end if;
  -- Discover only; never lock a child before both account parents.
  select p.user_id into subject from shopthie_private.profiles p join shopthie_private.app_user_roles r using(user_id)
    where lower(p.username collate "C")=lower(p_username collate "C") and p.user_id<>actor and r.role_id in ('customer','admin');
  proof:=shopthie_private.staff_lock(actor,subject,false);
  select jsonb_build_object('subject',p.user_id,'username',p.username,'role',r.role_id,'revision',r.role_revision)
    into result from shopthie_private.profiles p join shopthie_private.app_user_roles r using(user_id)
    where p.user_id=subject and lower(p.username collate "C")=lower(p_username collate "C") and r.role_id in ('customer','admin') and p.user_id<>actor;
  if subject is not null and result is null then raise exception using errcode='P0001',message='staff_management_conflict'; end if;
  perform shopthie_private.staff_audit(actor,subject,'staff.target.lookup',p_reason,case when result is null then 'not_found' else 'found' end);
  perform shopthie_private.staff_assert_environment();
  select jsonb_build_object('subject',p.user_id,'username',p.username,'role',r.role_id,'revision',r.role_revision)
    into checked from shopthie_private.profiles p join shopthie_private.app_user_roles r using(user_id)
    where lower(p.username collate "C")=lower(p_username collate "C") and r.role_id in ('customer','admin') and p.user_id<>actor;
  if checked is distinct from result or shopthie_private.staff_owner_proof(actor) is distinct from proof
    or auth.uid() is distinct from actor then raise exception using errcode='42501',message='staff_management_denied'; end if;
  return coalesce(result,'null'::jsonb);
exception
  when invalid_parameter_value then raise;
  when raise_exception then
    if sqlerrm='staff_management_conflict' then raise; end if;
    raise exception using errcode='42501',message='staff_management_denied';
  when others then raise exception using errcode='42501',message='staff_management_denied';
end;
$$;
create function public.shopthie_staff_target_lookup(p_username text,p_reason text) returns jsonb
language sql volatile security invoker set search_path='' as $$select shopthie_private.staff_target_lookup(p_username,p_reason);$$;
revoke all on function shopthie_private.staff_audit(uuid,uuid,text,text,text),shopthie_private.staff_target_lookup(text,text),
  public.shopthie_staff_target_lookup(text,text) from public,anon,authenticated,service_role;
grant execute on function shopthie_private.staff_target_lookup(text,text),public.shopthie_staff_target_lookup(text,text) to authenticated;
create function shopthie_private.staff_role_change(p_target uuid,p_username text,p_role text,p_revision integer,p_reason text) returns jsonb
language plpgsql volatile security definer set search_path='' set lock_timeout='1s' as $$
declare actor uuid:=auth.uid(); proof jsonb; previous shopthie_private.app_user_roles;
  actor_role shopthie_private.app_user_roles; display text; changed integer;
begin
  if actor is null or current_setting('transaction_isolation')<>'read committed' then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  if p_target is null or p_username is null or p_username collate "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'
    or p_role is null or p_role not in ('customer','admin') or p_revision is null or p_revision<0
    or p_reason is null or p_reason not in ('staff_assignment','account_security') then
    raise exception using errcode='22023',message='staff_management_invalid_input'; end if;
  if p_target=actor then raise exception using errcode='42501',message='staff_management_denied'; end if;
  -- Parent and authority locking does not impose grant eligibility on revocation.
  proof:=shopthie_private.staff_lock(actor,p_target,false);
  select * into actor_role from shopthie_private.app_user_roles where user_id=actor;
  select * into previous from shopthie_private.app_user_roles where user_id=p_target;
  select username into display from shopthie_private.profiles where user_id=p_target;
  if previous.role_id is null or previous.role_id not in ('customer','admin') then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  if display is distinct from p_username or previous.role_revision<>p_revision then
    raise exception using errcode='P0001',message='staff_management_conflict'; end if;
  if previous.role_id=p_role then raise exception using errcode='22023',message='staff_management_unchanged'; end if;
  if p_revision=2147483647 then raise exception using errcode='P0001',message='staff_management_conflict'; end if;
  if p_role='admin' then proof:=shopthie_private.staff_lock(actor,p_target,true); end if;
  update shopthie_private.app_user_roles set role_id=p_role
    where user_id=p_target and role_id=previous.role_id and role_revision=p_revision;
  get diagnostics changed=row_count;
  if changed<>1 then raise exception using errcode='P0001',message='staff_management_conflict'; end if;
  perform shopthie_private.staff_audit(actor,p_target,'staff.role.change',p_reason,p_role);
  perform shopthie_private.staff_assert_environment();
  -- Immutable expected bindings are the input/captured facts, never RETURNING.
  if auth.uid() is distinct from actor or shopthie_private.staff_owner_proof(actor) is distinct from (proof-'target_factor')
    or not exists(select 1 from shopthie_private.app_user_roles r where r is not distinct from actor_role)
    or not exists(select 1 from shopthie_private.app_user_roles where user_id=p_target and role_id=p_role and role_revision=p_revision+1)
    or not exists(select 1 from shopthie_private.profiles where user_id=p_target and username collate "C"=p_username collate "C")
    or not exists(select 1 from auth.users where id=p_target)
    or (p_role='admin' and (not shopthie_private.staff_native_eligible(p_target)
      or not exists(select 1 from auth.mfa_factors where id=(proof->>'target_factor')::uuid and user_id=p_target
        and factor_type::text='totp' and status::text='verified'))) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  return jsonb_build_object('subject',p_target,'username',p_username,'role',p_role,'revision',p_revision+1);
exception
  when invalid_parameter_value then raise;
  when raise_exception then
    if sqlerrm='staff_management_conflict' then raise; end if;
    raise exception using errcode='42501',message='staff_management_denied';
  when others then raise exception using errcode='42501',message='staff_management_denied';
end;
$$;
create function public.shopthie_staff_role_change(p_target uuid,p_username text,p_role text,p_revision integer,p_reason text) returns jsonb
language sql volatile security invoker set search_path='' as $$select shopthie_private.staff_role_change(p_target,p_username,p_role,p_revision,p_reason);$$;
revoke all on function shopthie_private.staff_role_change(uuid,text,text,integer,text),
  public.shopthie_staff_role_change(uuid,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function shopthie_private.staff_role_change(uuid,text,text,integer,text),
  public.shopthie_staff_role_change(uuid,text,text,integer,text) to authenticated;
-- Independent of optional owner_setup. Reuses only the mandatory installed
-- provider identity pins; never calls/replaces a bootstrap function or recaptures.
create function shopthie_private.staff_assert_environment() returns void
language plpgsql volatile security invoker set search_path='' as $$
declare trusted oid; readers oid[]; gateway oid; obj regclass; f record;
begin
  select relowner into strict trusted from pg_catalog.pg_class where oid='shopthie_private.owner_freeze_cutover'::regclass;
  if not exists(select 1 from pg_catalog.pg_roles where oid=trusted and (rolsuper or rolbypassrls))
    or not exists(select 1 from pg_catalog.pg_roles where rolname=current_user and (oid=trusted or rolsuper))
    or not exists(select 1 from pg_catalog.pg_namespace where nspname='shopthie_private' and nspowner=trusted) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  if exists(select 1 from pg_catalog.pg_roles u where u.oid<>trusted and not u.rolsuper
    and pg_catalog.has_schema_privilege(u.oid,'shopthie_private','CREATE')) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  lock table shopthie_private.owner_bootstrap_platform_readers in share mode nowait;
  if (select count(*) from pg_catalog.pg_roles where rolname in ('supabase_read_only_user','supabase_etl_admin')) not in (0,2)
    or (select count(*) from shopthie_private.owner_bootstrap_platform_readers)
      <>(case when exists(select 1 from pg_catalog.pg_roles where rolname='supabase_etl_admin') then 8 else 0 end)
    or exists(select 1 from shopthie_private.owner_bootstrap_platform_readers b left join pg_catalog.pg_roles u on u.oid=b.role_oid and u.rolname=b.role_name
      where u.oid is null or b.role_name not in ('supabase_read_only_user','supabase_etl_admin','pg_read_all_data','pg_monitor','pg_read_all_settings','pg_read_all_stats','pg_stat_scan_tables','supabase_privileged_role')) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  select coalesce(array_agg(role_oid),array[]::oid[]) into readers from shopthie_private.owner_bootstrap_platform_readers
    where role_name in ('supabase_read_only_user','supabase_etl_admin');
  if exists(select 1 from pg_catalog.pg_roles u where u.oid=any(readers) and (
    u.rolcanlogin is distinct from true or u.rolinherit is distinct from true or u.rolbypassrls is distinct from true
    or u.rolsuper is distinct from false or u.rolcreaterole is distinct from false or u.rolcreatedb is distinct from false
    or u.rolreplication is distinct from (u.rolname='supabase_etl_admin')))
    or (cardinality(readers)>0 and (
      (select count(*) from pg_catalog.pg_auth_members m join shopthie_private.owner_bootstrap_platform_readers b on b.role_oid=m.member)<>8
      or exists(with expected_names(child,parent) as (values
        ('supabase_read_only_user','pg_read_all_data'),('supabase_read_only_user','pg_monitor'),
        ('supabase_etl_admin','pg_read_all_data'),('supabase_etl_admin','pg_monitor'),('supabase_etl_admin','supabase_privileged_role'),
        ('pg_monitor','pg_read_all_settings'),('pg_monitor','pg_read_all_stats'),('pg_monitor','pg_stat_scan_tables')),
      expected as (select c.role_oid member,p.role_oid roleid from expected_names e
        join shopthie_private.owner_bootstrap_platform_readers c on c.role_name=e.child
        join shopthie_private.owner_bootstrap_platform_readers p on p.role_name=e.parent),
      actual as (select m.* from pg_catalog.pg_auth_members m join shopthie_private.owner_bootstrap_platform_readers b on b.role_oid=m.member)
      select 1 from expected e full join actual a using(member,roleid) where e.member is null or a.member is null
        or a.admin_option is distinct from false or a.inherit_option is distinct from true or a.set_option is distinct from true))) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  -- PostgREST can explicitly SET ROLE authenticated; it must not inherit RPC
  -- EXECUTE, administer the membership, or expose this route to another role.
  select oid into gateway from pg_catalog.pg_roles where rolname='authenticator';
  if gateway is not null and (
    not exists(select 1 from pg_catalog.pg_roles g where g.oid=gateway and g.rolcanlogin and not g.rolinherit
      and not (g.rolsuper or g.rolbypassrls or g.rolcreaterole or g.rolcreatedb or g.rolreplication))
    or (select count(*) from pg_catalog.pg_auth_members m where m.member=gateway and m.roleid='authenticated'::regrole)=0
    or exists(select 1 from pg_catalog.pg_auth_members m where m.member=gateway and m.roleid='authenticated'::regrole
      and (m.admin_option or m.inherit_option or not m.set_option))
    or pg_catalog.pg_has_role(gateway,'authenticated','USAGE')
    or exists(select 1 from pg_catalog.pg_roles u where u.oid<>gateway and not u.rolsuper
      and pg_catalog.pg_has_role(u.oid,gateway,'MEMBER')
      and not ((u.rolname in ('supabase_storage_admin','cli_login_postgres') or u.oid=trusted)
        and shopthie_private.owner_bootstrap_provider_role_graph_valid(trusted)))) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  if exists(select 1 from pg_catalog.pg_roles u where u.oid<>trusted and not u.rolsuper and (
    (pg_catalog.pg_has_role(u.oid,trusted,'MEMBER') and not (u.rolname='cli_login_postgres'
      and shopthie_private.owner_bootstrap_provider_role_graph_valid(trusted)))
    or (u.rolname<>'authenticated' and u.oid is distinct from gateway and pg_catalog.pg_has_role(u.oid,'authenticated','MEMBER')
      and not (u.rolname in ('cli_login_postgres','supabase_storage_admin','supabase_realtime_admin')
        and shopthie_private.owner_bootstrap_provider_role_graph_valid(trusted)))
    or exists(select 1 from unnest(readers) reader where reader<>u.oid and pg_catalog.pg_has_role(u.oid,reader,'MEMBER'))
    or exists(select 1 from pg_catalog.pg_roles x where x.oid<>u.oid
      and (x.rolsuper or x.rolname in ('pg_write_all_data','pg_read_all_data'))
      and pg_catalog.pg_has_role(u.oid,x.oid,'MEMBER')
      and not (x.rolname='pg_read_all_data' and (u.oid=any(readers)
        or (u.rolname='cli_login_postgres' and shopthie_private.owner_bootstrap_provider_role_graph_valid(trusted)))))
    or pg_catalog.has_parameter_privilege(u.oid,'session_replication_role','SET')
    or pg_catalog.has_parameter_privilege(u.oid,'session_replication_role','ALTER SYSTEM'))) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  foreach obj in array array['shopthie_private.app_accounts'::regclass,'shopthie_private.app_user_roles'::regclass,
    'shopthie_private.profiles'::regclass,'shopthie_private.app_roles'::regclass,'shopthie_private.audit_events'::regclass,
    'shopthie_private.app_modules'::regclass,'shopthie_private.app_module_dependencies'::regclass,
    'shopthie_private.app_permissions'::regclass,'shopthie_private.app_role_permissions'::regclass,
    'shopthie_private.owner_bootstrap_platform_readers'::regclass,'shopthie_private.owner_freeze_cutover'::regclass] loop
    if not exists(select 1 from pg_catalog.pg_class where oid=obj and relowner=trusted and relkind='r'
      and (obj='shopthie_private.owner_freeze_cutover'::regclass or relrowsecurity))
      or exists(select 1 from pg_catalog.pg_roles u where u.oid<>trusted and not u.rolsuper and u.rolname not in ('pg_read_all_data','pg_write_all_data') and (
        pg_catalog.has_table_privilege(u.oid,obj,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        or pg_catalog.has_any_column_privilege(u.oid,obj,'INSERT,UPDATE,REFERENCES')
        or (not u.oid=any(readers) and (pg_catalog.has_table_privilege(u.oid,obj,'SELECT') or pg_catalog.has_any_column_privilege(u.oid,obj,'SELECT')))))
      or exists(select 1 from pg_catalog.pg_class c,lateral pg_catalog.aclexplode(c.relacl) a where c.oid=obj and a.grantee=0) then
      raise exception using errcode='42501',message='staff_management_denied'; end if;
  end loop;
  -- Ordinary public-schema defaults do not expose the protected private objects;
  -- public RPC ACLs created here are checked exactly below. Keep rejecting global
  -- and private-schema defaults that could expose future private objects.
  if exists(select 1 from pg_catalog.pg_default_acl d,lateral pg_catalog.aclexplode(d.defaclacl) a
    where d.defaclrole=trusted and (d.defaclnamespace=0 or d.defaclnamespace in (select oid from pg_catalog.pg_namespace where nspname='shopthie_private'))
      and d.defaclobjtype in ('f','r') and a.grantee<>trusted) then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  for f in select p.*,n.nspname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='shopthie_private' and p.proname in ('staff_role_revision_guard','staff_modules','staff_native_eligible','staff_owner_proof','staff_lock','staff_management_ready','staff_audit','staff_target_lookup','staff_role_change','staff_assert_environment'))
      or (n.nspname='public' and p.proname in ('shopthie_staff_management_ready','shopthie_staff_target_lookup','shopthie_staff_role_change')) loop
    if f.proowner<>trusted or f.provolatile<>'v'
      or f.prosecdef is distinct from (f.nspname='shopthie_private' and f.proname in ('staff_management_ready','staff_target_lookup','staff_role_change','staff_role_revision_guard'))
      or f.proconfig is distinct from (case when f.proname in ('staff_management_ready','staff_target_lookup','staff_role_change') then array['search_path=""','lock_timeout=1s'] else array['search_path=""'] end)
      or exists(select 1 from pg_catalog.pg_roles u where u.oid<>trusted and not u.rolsuper
        and (u.rolname<>'authenticated' or f.proname not in ('staff_management_ready','staff_target_lookup','staff_role_change','shopthie_staff_management_ready','shopthie_staff_target_lookup','shopthie_staff_role_change'))
        and pg_catalog.has_function_privilege(u.oid,f.oid,'EXECUTE'))
      or exists(select 1 from pg_catalog.aclexplode(f.proacl) a where a.grantee=0) then
      raise exception using errcode='42501',message='staff_management_denied'; end if;
  end loop;
  if not exists(select 1 from pg_catalog.pg_trigger where tgrelid='shopthie_private.app_user_roles'::regclass
    and tgname='a_staff_role_revision' and tgenabled='A' and tgtype=23 and not tgisinternal and not tgdeferrable
    and tgqual is null and tgnargs=0 and tgattr=''::int2vector and tgfoid='shopthie_private.staff_role_revision_guard()'::regprocedure)
    or (select count(*) from pg_catalog.pg_trigger t where t.tgrelid in ('shopthie_private.app_accounts'::regclass,'shopthie_private.app_user_roles'::regclass)
      and t.tgname in ('owner_freeze_guard','owner_freeze_truncate_guard') and t.tgenabled='A' and not t.tgisinternal
      and not t.tgdeferrable and not t.tginitdeferred and t.tgqual is null and t.tgnargs=0 and t.tgattr=''::int2vector
      and t.tgfoid=case t.tgname when 'owner_freeze_guard' then 'shopthie_private.owner_freeze_guard()'::regprocedure else 'shopthie_private.owner_freeze_truncate_guard()'::regprocedure end
      and t.tgtype=case when t.tgname='owner_freeze_truncate_guard' then 34 when t.tgrelid='shopthie_private.app_accounts'::regclass then 27 else 31 end)<>4
    or (select count(*) from shopthie_private.owner_freeze_cutover)<>1 then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  for f in select * from pg_catalog.pg_proc where oid in ('shopthie_private.owner_freeze_guard()'::regprocedure,'shopthie_private.owner_freeze_truncate_guard()'::regprocedure) loop
    if f.proowner<>trusted or not f.prosecdef or f.proconfig is distinct from array['search_path=""'] or f.provolatile<>'v'
      or md5(f.prosrc)<>(case f.proname when 'owner_freeze_guard' then '34e7f432147a9aaebf513a61ffaf9e96' else 'ba0e0610e62bc4a6dcb2f9adc15ad457' end)
      or exists(select 1 from pg_catalog.pg_roles u where u.oid<>trusted and not u.rolsuper and pg_catalog.has_function_privilege(u.oid,f.oid,'EXECUTE')) then
      raise exception using errcode='42501',message='staff_management_denied'; end if;
  end loop;
  if exists(select 1 from (values
    ('auth.users'::regclass,'id','uuid'::regtype),('auth.users'::regclass,'email_confirmed_at','timestamptz'::regtype),
    ('auth.users'::regclass,'deleted_at','timestamptz'::regtype),('auth.users'::regclass,'banned_until','timestamptz'::regtype),
    ('auth.sessions'::regclass,'id','uuid'::regtype),('auth.sessions'::regclass,'user_id','uuid'::regtype),('auth.sessions'::regclass,'factor_id','uuid'::regtype),
    ('auth.sessions'::regclass,'aal','auth.aal_level'::regtype),('auth.sessions'::regclass,'created_at','timestamptz'::regtype),('auth.sessions'::regclass,'not_after','timestamptz'::regtype),
    ('auth.sessions'::regclass,'refreshed_at','timestamp without time zone'::regtype),('auth.mfa_factors'::regclass,'id','uuid'::regtype),('auth.mfa_factors'::regclass,'user_id','uuid'::regtype),
    ('auth.mfa_factors'::regclass,'factor_type','auth.factor_type'::regtype),('auth.mfa_factors'::regclass,'status','auth.factor_status'::regtype),
    ('shopthie_private.app_user_roles'::regclass,'user_id','uuid'::regtype),('shopthie_private.app_user_roles'::regclass,'role_id','text'::regtype),
    ('shopthie_private.app_user_roles'::regclass,'assigned_at','timestamptz'::regtype),('shopthie_private.app_user_roles'::regclass,'role_revision','integer'::regtype),
    ('shopthie_private.profiles'::regclass,'username','text'::regtype)) e(rel,col,typ)
    where not exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=e.rel and a.attname=e.col and a.atttypid=e.typ and a.attnum>0 and not a.attisdropped))
    or exists(select 1 from pg_catalog.pg_type where oid in ('auth.aal_level'::regtype,'auth.factor_type'::regtype,'auth.factor_status'::regtype) and typtype<>'e') then
    raise exception using errcode='42501',message='staff_management_denied'; end if;
  foreach obj in array array['auth.users'::regclass,'auth.sessions'::regclass,'auth.mfa_factors'::regclass] loop
    if not pg_catalog.has_table_privilege(trusted,obj,'SELECT') or not pg_catalog.has_table_privilege(trusted,obj,'UPDATE') then
      raise exception using errcode='42501',message='staff_management_denied'; end if;
  end loop;
end;
$$;
revoke all on function shopthie_private.staff_assert_environment() from public,anon,authenticated,service_role;
select shopthie_private.staff_assert_environment();
commit;
