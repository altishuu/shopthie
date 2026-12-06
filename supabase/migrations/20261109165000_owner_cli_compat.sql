-- Forward-only compatibility for the provider's existing migration CLI role.
-- The installed bootstrap function is preserved and narrowly rewritten after
-- validating its exact source fragment; older applied migrations stay immutable.
begin;
set local lock_timeout='1s';
set local statement_timeout='15s';

create function shopthie_private.owner_bootstrap_provider_role_graph_valid(p_trusted oid) returns boolean
language sql volatile security invoker set search_path='' as $$
  with roles as (
    select (select oid from pg_catalog.pg_roles where rolname='cli_login_postgres') cli,
      (select oid from pg_catalog.pg_roles where rolname='supabase_storage_admin') storage,
      (select oid from pg_catalog.pg_roles where rolname='supabase_realtime_admin') realtime,
      (select oid from pg_catalog.pg_roles where rolname='authenticator') gateway,
      (select oid from pg_catalog.pg_roles where rolname='supabase_admin') grantor
  ), expected(member,roleid,admin_option,inherit_option,set_option) as (
    select cli,p_trusted,false,false,true from roles union all
    select storage,gateway,false,false,true from roles union all
    select realtime,p.oid,false,false,true from roles cross join unnest(array['anon','authenticated','service_role']::text[]) as names(role_name)
      join pg_catalog.pg_roles p on p.rolname=names.role_name
    union all select gateway,p.oid,false,false,true from roles cross join unnest(array['anon','authenticated','service_role']::text[]) as names(role_name)
      join pg_catalog.pg_roles p on p.rolname=names.role_name
    union all select p_trusted,p.oid,true,true,true from pg_catalog.pg_roles p
      where p.rolname in ('anon','authenticated','authenticator','pg_create_subscription','pg_monitor','pg_read_all_data','pg_signal_backend','service_role')
    union all select p_trusted,p.oid,false,true,true from pg_catalog.pg_roles p where p.rolname='supabase_privileged_role'
  ), actual as (
    select m.member,m.roleid,m.admin_option,m.inherit_option,m.set_option,m.grantor
    from pg_catalog.pg_auth_members m cross join roles r
    where m.member in (r.cli,r.storage,r.realtime,r.gateway,p_trusted)
       or m.roleid in (r.cli,r.storage,r.realtime,r.gateway,p_trusted)
  )
  select exists(select 1 from roles r join pg_catalog.pg_roles c on c.oid=r.cli
      join pg_catalog.pg_roles s on s.oid=r.storage join pg_catalog.pg_roles t on t.oid=r.realtime
      join pg_catalog.pg_roles g on g.oid=r.gateway join pg_catalog.pg_roles a on a.oid=r.grantor
      join pg_catalog.pg_roles owner_role on owner_role.oid=p_trusted
    where c.rolcanlogin and not c.rolinherit and not c.rolsuper and not c.rolcreatedb and not c.rolcreaterole and not c.rolreplication and not c.rolbypassrls
      and s.rolcanlogin and not s.rolinherit and not s.rolsuper and not s.rolcreatedb and s.rolcreaterole and not s.rolreplication and not s.rolbypassrls
      and not t.rolcanlogin and not t.rolinherit and not t.rolsuper and not t.rolcreatedb and not t.rolcreaterole and not t.rolreplication and not t.rolbypassrls
      and g.rolcanlogin and not g.rolinherit and not g.rolsuper and not g.rolcreatedb and not g.rolcreaterole and not g.rolreplication and not g.rolbypassrls
      and a.rolsuper and not owner_role.rolsuper and owner_role.rolcanlogin and owner_role.rolinherit
      and owner_role.rolcreatedb and owner_role.rolcreaterole and owner_role.rolreplication and owner_role.rolbypassrls
      and (select count(*) from actual)=17
      and not exists(select 1 from expected e left join actual x using(member,roleid,admin_option,inherit_option,set_option)
        where x.member is null)
      and not exists(select 1 from actual x left join expected e using(member,roleid,admin_option,inherit_option,set_option)
        where e.member is null or x.grantor<>r.grantor)
      and (select count(*) from pg_catalog.pg_auth_members m where m.roleid=r.cli)=0
      and (select count(*) from pg_catalog.pg_auth_members m where m.roleid=r.storage)=0
      and (select count(*) from pg_catalog.pg_auth_members m where m.roleid=r.realtime)=0
      and (select count(*) from pg_catalog.pg_auth_members m where m.roleid=r.gateway)=2
      and (select count(*) from pg_catalog.pg_auth_members m where m.roleid=p_trusted)=1
      and (select count(*) from pg_catalog.pg_auth_members m where m.member=r.cli)=1
      and (select count(*) from pg_catalog.pg_auth_members m where m.member=r.storage)=1
      and (select count(*) from pg_catalog.pg_auth_members m where m.member=r.realtime)=3
      and (select count(*) from pg_catalog.pg_auth_members m where m.member=r.gateway)=3
      and (select count(*) from pg_catalog.pg_auth_members m where m.member=p_trusted)=9);
$$;
revoke all on function shopthie_private.owner_bootstrap_provider_role_graph_valid(oid) from public,anon,authenticated,service_role;

do $$
declare definition text;
  old_fragment text:='pg_catalog.pg_has_role(u.oid,trusted,''MEMBER'') or';
  old_reader_fragment text:='and not (x.rolname=''pg_read_all_data'' and u.oid=any(platform_readers))';
  new_fragment text:='(pg_catalog.pg_has_role(u.oid,trusted,''MEMBER'') and not (u.rolname=''cli_login_postgres'' and shopthie_private.owner_bootstrap_provider_role_graph_valid(trusted))) or';
  new_reader_fragment text:='and not (x.rolname=''pg_read_all_data'' and (u.oid=any(platform_readers) or (u.rolname=''cli_login_postgres'' and shopthie_private.owner_bootstrap_provider_role_graph_valid(trusted))))';
begin
  definition:=pg_catalog.pg_get_functiondef('shopthie_private.owner_bootstrap_assert_environment()'::regprocedure);
  if length(definition)-length(replace(definition,old_fragment,''))<>length(old_fragment)
    or length(definition)-length(replace(definition,old_reader_fragment,''))<>length(old_reader_fragment) then
    raise exception using errcode='42501',message='owner_bootstrap_cli_migration_source_mismatch';
  end if;
  execute replace(replace(definition,old_fragment,new_fragment),old_reader_fragment,new_reader_fragment);
end;
$$;
select shopthie_private.owner_bootstrap_assert_environment();
commit;
