#!/usr/bin/env python3
"""Exercise the exact Area14 migration on a private PostgreSQL cluster.

Synthetic Auth rows and claims only. No hosted connection or credentials.
"""
import importlib.util
import json
from pathlib import Path
import sys


def load_bootstrap_fixture():
    spec = importlib.util.spec_from_file_location(
        'shopthie_bootstrap_fixture', Path(__file__).with_name('owner-bootstrap-concurrency.py')
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


bootstrap = load_bootstrap_fixture()
r = bootstrap.r
candidate = bootstrap.CANDIDATE.with_name('20261109165944_staff_management.sql')


def owner_call(sql):
    return 'begin; ' + bootstrap.actor() + sql + ' commit;'


def change(role, revision):
    return 'select public.shopthie_staff_role_change(' + ','.join((
        r.lit(r.uid(3)), "'fixture_customer'", r.lit(role), str(revision), "'staff_assignment'"
    )) + ');'


def state():
    return r.ok("select role_id||':'||role_revision from shopthie_private.app_user_roles where user_id=" + r.lit(r.uid(3)))


def audits():
    return int(r.ok("select count(*) from shopthie_private.audit_events where event_type='staff.role.change'"))


def experiment():
    bootstrap.setup()
    r.ok('''alter role fixture_owner login inherit createdb createrole replication;

      create role fixture_alternate_grantor superuser;
      create role cli_login_postgres login noinherit;
      create role supabase_storage_admin login noinherit createrole;
      create role supabase_realtime_admin nologin noinherit;
      create role authenticator login noinherit;

      grant fixture_owner to cli_login_postgres with admin false, inherit false, set true granted by supabase_admin;
      grant authenticator to supabase_storage_admin with admin false, inherit false, set true granted by supabase_admin;
      grant anon,authenticated,service_role to supabase_realtime_admin with admin false, inherit false, set true granted by supabase_admin;
      grant anon,authenticated,service_role to authenticator with admin false, inherit false, set true granted by supabase_admin;
      grant anon,authenticated,authenticator,pg_create_subscription,pg_monitor,pg_read_all_data,pg_signal_backend,service_role
        to fixture_owner with admin true, inherit true, set true granted by supabase_admin;
      grant supabase_privileged_role to fixture_owner with admin false, inherit true, set true granted by supabase_admin;''')
    r.check('synthetic CLI owner edge and owner outgoing grant options match the recorded topology',
            r.ok("""select (
              (select count(*) from pg_auth_members where roleid='fixture_owner'::regrole)=1
              and exists(select 1 from pg_auth_members where roleid='fixture_owner'::regrole
                and member='cli_login_postgres'::regrole and grantor='supabase_admin'::regrole
                and not admin_option and not inherit_option and set_option)
              and (select count(*) from pg_auth_members where member='fixture_owner'::regrole)=9
              and (select count(*) from pg_auth_members where member='fixture_owner'::regrole
                and grantor='supabase_admin'::regrole and inherit_option and set_option
                and admin_option=(roleid<>'supabase_privileged_role'::regrole)
                and roleid in ('anon'::regrole,'authenticated'::regrole,'authenticator'::regrole,
                  'pg_create_subscription'::regrole,'pg_monitor'::regrole,'pg_read_all_data'::regrole,
                  'pg_signal_backend'::regrole,'service_role'::regrole,'supabase_privileged_role'::regrole))=9
            )""") == 't',
            r.ok("""select coalesce(jsonb_agg(jsonb_build_object(
              'member',member::regrole::text,'parent',roleid::regrole::text,
              'grantor',grantor::regrole::text,'admin',admin_option,
              'inherit',inherit_option,'set',set_option) order by member,roleid,grantor),'[]'::jsonb)
              from pg_auth_members where member='fixture_owner'::regrole or roleid='fixture_owner'::regrole"""))
    r.check('exact approved CLI, Storage, Realtime, gateway, and postgres role graph',
            r.ok("""select (
              (select rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb
                and not rolcreaterole and not rolreplication and not rolbypassrls
                from pg_roles where rolname='cli_login_postgres')
              and (select rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb
                and rolcreaterole and not rolreplication and not rolbypassrls
                from pg_roles where rolname='supabase_storage_admin')
              and (select not rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb
                and not rolcreaterole and not rolreplication and not rolbypassrls
                from pg_roles where rolname='supabase_realtime_admin')
              and (select rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb
                and not rolcreaterole and not rolreplication and not rolbypassrls
                from pg_roles where rolname='authenticator')
              and (select not rolsuper and rolcanlogin and rolinherit and rolcreatedb and rolcreaterole
                and rolreplication and rolbypassrls from pg_roles where rolname='fixture_owner')
              and (select count(*) from pg_auth_members where member in
                ('cli_login_postgres'::regrole,'supabase_storage_admin'::regrole,
                 'supabase_realtime_admin'::regrole,'authenticator'::regrole)
                and grantor<>'supabase_admin'::regrole)=0
              and (select count(*) from pg_auth_members where member='cli_login_postgres'::regrole)=1
              and (select count(*) from pg_auth_members where roleid='cli_login_postgres'::regrole)=0
              and exists(select 1 from pg_auth_members where member='cli_login_postgres'::regrole
                and roleid='fixture_owner'::regrole and not admin_option and not inherit_option and set_option
                and grantor='supabase_admin'::regrole)
              and (select count(*) from pg_auth_members where member='supabase_storage_admin'::regrole)=1
              and exists(select 1 from pg_auth_members where member='supabase_storage_admin'::regrole
                and roleid='authenticator'::regrole and not admin_option and not inherit_option and set_option)
              and (select count(*) from pg_auth_members where member='supabase_realtime_admin'::regrole)=3
              and (select count(*) from pg_auth_members where member='supabase_realtime_admin'::regrole
                and roleid in ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)
                and not admin_option and not inherit_option and set_option)=3
              and (select count(*) from pg_auth_members where member='authenticator'::regrole)=3
              and (select count(*) from pg_auth_members where member='authenticator'::regrole
                and roleid in ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)
                and not admin_option and not inherit_option and set_option)=3
              and (select count(*) from pg_auth_members where roleid='authenticator'::regrole)=2
              and exists(select 1 from pg_auth_members where roleid='authenticator'::regrole
                and member='fixture_owner'::regrole and admin_option and inherit_option and set_option)
              and (select count(*) from pg_auth_members where member='fixture_owner'::regrole)=9
              and (select count(*) from pg_auth_members where member='fixture_owner'::regrole
                and grantor='supabase_admin'::regrole and inherit_option and set_option
                and admin_option=(roleid<>'supabase_privileged_role'::regrole)
                and roleid in ('anon'::regrole,'authenticated'::regrole,'authenticator'::regrole,
                  'pg_create_subscription'::regrole,'pg_monitor'::regrole,'pg_read_all_data'::regrole,
                  'pg_signal_backend'::regrole,'service_role'::regrole,'supabase_privileged_role'::regrole))=9
            )""") == 't',
            r.ok("""select coalesce(jsonb_agg(jsonb_build_object(
              'member',member::regrole::text,'parent',roleid::regrole::text,
              'grantor',grantor::regrole::text,'admin',admin_option,
              'inherit',inherit_option,'set',set_option) order by member,roleid,grantor),'[]'::jsonb)
              from pg_auth_members where member in ('cli_login_postgres'::regrole,
                'supabase_storage_admin'::regrole,'supabase_realtime_admin'::regrole,
                'authenticator'::regrole,'fixture_owner'::regrole)
                or roleid in ('cli_login_postgres'::regrole,'supabase_storage_admin'::regrole,
                'supabase_realtime_admin'::regrole,'authenticator'::regrole,'fixture_owner'::regrole)"""))
    compatibility = r.run(file=bootstrap.CANDIDATE.with_name('20261109165000_owner_cli_compat.sql'))
    if compatibility.returncode:
        raise RuntimeError(compatibility.stderr)

    # Match observed hosted postgres-owned public defaults. They must not block
    # staff installation; actual public RPC ACLs remain checked exactly.
    r.ok('''alter default privileges for role fixture_owner in schema public
      grant execute on functions to anon,authenticated,service_role;
      alter default privileges for role fixture_owner in schema public
      grant select,insert,update,delete on tables to anon,authenticated,service_role;''')
    default_acl_count = r.ok("""select count(*) from pg_default_acl d, lateral aclexplode(d.defaclacl) a
      where d.defaclrole='fixture_owner'::regrole and d.defaclnamespace='public'::regnamespace
        and d.defaclobjtype in ('f','r') and a.grantee in
          ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)""")
    r.check('hosted public default ACL topology is present', int(default_acl_count) >= 2, default_acl_count)

    def assert_guard_drift(label, drift_sql, guard_sql):
        positive = r.run(guard_sql)
        r.check(label + ': accepted graph passes actual guard', positive.returncode == 0, positive.stderr)
        probe = r.run('''begin;
          ''' + drift_sql + '''
          do $$begin
            begin ''' + guard_sql.replace(';', '') + ''';
              raise exception 'fixture_guard_unexpectedly_accepted';
            exception when insufficient_privilege then null;
            end;
          end$$;
          rollback;''')
        r.check(label + ': drift denied by actual guard and transaction rolled back',
                probe.returncode == 0 and 'fixture_guard_unexpectedly_accepted' not in probe.stderr,
                probe.stderr)
        recovered = r.run(guard_sql)
        r.check(label + ': accepted graph recovers after rollback', recovered.returncode == 0, recovered.stderr)

    bootstrap_guard = 'select shopthie_private.owner_bootstrap_assert_environment();'
    for label, change_sql in [
        ('grantor', "set allow_system_table_mods = on; update pg_auth_members set grantor='fixture_alternate_grantor'::regrole where member='cli_login_postgres'::regrole and roleid='fixture_owner'::regrole;"),
        ('membership option', "revoke fixture_owner from cli_login_postgres; grant fixture_owner to cli_login_postgres with admin false, inherit false, set false granted by supabase_admin;"),
        ('role attribute', 'alter role cli_login_postgres createdb;'),
    ]:
        assert_guard_drift('bootstrap ' + label, change_sql, bootstrap_guard)

    # Negative control: an extra outgoing membership must invalidate the graph.
    drift_guard = r.run('''begin;
      create role fixture_unexpected_membership nologin;
      grant fixture_unexpected_membership to fixture_owner with admin false, inherit true, set true granted by supabase_admin;
      select shopthie_private.owner_bootstrap_provider_role_graph_valid('fixture_owner'::regrole);
      rollback;''')
    r.check('unexpected owner membership drift invalidates exact provider graph',
            drift_guard.returncode == 0 and drift_guard.stdout.rstrip().endswith('f'))
    attribute_drift = r.run('''begin;
      alter role cli_login_postgres createdb;
      select shopthie_private.owner_bootstrap_provider_role_graph_valid('fixture_owner'::regrole);
      rollback;''')
    r.check('CLI role attribute drift rejects provider graph without persistent changes',
            attribute_drift.returncode == 0 and attribute_drift.stdout.rstrip().endswith('f') and
            r.ok("select not rolcreatedb from pg_roles where rolname='cli_login_postgres'") == 't')
    option_drift = r.run('''begin;
      revoke fixture_owner from cli_login_postgres;
      grant fixture_owner to cli_login_postgres with admin false, inherit false, set false granted by supabase_admin;
      select shopthie_private.owner_bootstrap_provider_role_graph_valid('fixture_owner'::regrole);
      rollback;''')
    r.check('CLI membership SET-option drift rejects provider graph and rolls back',
            option_drift.returncode == 0 and option_drift.stdout.rstrip().endswith('f') and
            r.ok("select set_option from pg_auth_members where member='cli_login_postgres'::regrole and roleid='fixture_owner'::regrole") == 't')
    designation = r.ok('select shopthie_private.designate_first_owner(' +
                       r.lit(r.uid(1)) + ',' + r.lit(r.uid(3001)) + ')', 'fixture_owner')
    consent = json.loads(r.ok(owner_call('select public.shopthie_owner_bootstrap_consent(' + r.lit(designation) + ');')))
    activated = bootstrap.run_activate(designation, consent['intent']['id'])
    if activated.returncode:
        raise RuntimeError(activated.stderr)
    r.ok('insert into auth.mfa_factors(id,user_id,status) values (' +
         r.lit(r.uid(1003)) + ',' + r.lit(r.uid(3)) + ",'verified');")

    ddl_holder = r.Session('staff_ddl_holder')
    ddl_holder.send("begin; lock table shopthie_private.app_user_roles in access share mode; select 'DDL_HELD';")
    ddl_holder.mark('DDL_HELD')
    blocked = r.run(file=candidate)
    r.check('busy cutover fails with no revision column or staff RPC', blocked.returncode != 0 and
            'could not obtain lock' in blocked.stderr and r.ok("select not exists(select 1 from pg_attribute "
            "where attrelid='shopthie_private.app_user_roles'::regclass and attname='role_revision') "
            "and to_regprocedure('public.shopthie_staff_management_ready()') is null") == 't')
    ddl_holder.send('rollback;')
    ddl_holder.finish()
    applied = r.run(file=candidate)
    if applied.returncode:
        raise RuntimeError(applied.stderr)
    r.check('exact migration installs with current fixture Owner and provider-role baseline',
            r.ok(owner_call('select public.shopthie_staff_management_ready();')) == 't')
    staff_guard = 'select shopthie_private.staff_assert_environment();'
    for label, change_sql in [
        ('grantor', "set allow_system_table_mods = on; update pg_auth_members set grantor='fixture_alternate_grantor'::regrole where member='cli_login_postgres'::regrole and roleid='fixture_owner'::regrole;"),
        ('membership option', "revoke fixture_owner from cli_login_postgres; grant fixture_owner to cli_login_postgres with admin false, inherit false, set false granted by supabase_admin;"),
        ('role attribute', 'alter role cli_login_postgres createdb;'),
    ]:
        assert_guard_drift('staff ' + label, change_sql, staff_guard)
    assert_guard_drift('private default ACL',
        "alter default privileges for role fixture_owner in schema shopthie_private grant execute on functions to anon;",
        staff_guard)
    rpc = 'select public.shopthie_staff_management_ready();'
    direct_gateway = r.run('set session authorization authenticator; ' + rpc)
    r.check('gateway has no direct RPC execution but explicit authenticated switch works',
            direct_gateway.returncode != 0 and 'permission denied' in direct_gateway.stderr and
            r.ok('set session authorization authenticator; ' + owner_call(rpc)) == 't')

    factor_holder = r.Session('staff_target_factor_holder')
    factor_holder.send('begin; select id from auth.mfa_factors where id=' + r.lit(r.uid(1003)) +
                       " for update; select 'FACTOR_HELD';")
    factor_holder.mark('FACTOR_HELD')
    blocked = r.run(owner_call(change('admin', 0)))
    r.check('locked target factor denies grant without role or audit side effect', blocked.returncode != 0 and
            'staff_management_denied' in blocked.stderr and state() == 'customer:0' and audits() == 0)
    factor_holder.send('rollback;')
    factor_holder.finish()

    winner = r.Session('staff_first_grant')
    winner.send('begin; ' + bootstrap.actor() + change('admin', 0) + " select 'GRANT_PENDING';")
    winner.mark('GRANT_PENDING')
    blocked = r.run(owner_call(change('admin', 0)))
    r.check('simultaneous grant fails closed while first grant is uncommitted', blocked.returncode != 0 and
            'staff_management_denied' in blocked.stderr and state() == 'customer:0' and audits() == 0)
    winner.send('commit;')
    winner.finish()
    stale = r.run(owner_call(change('admin', 0)))
    r.check('stale grant conflicts after commit; role advanced exactly once and one audit persisted',
            stale.returncode != 0 and 'staff_management_conflict' in stale.stderr and state() == 'admin:1' and audits() == 1)

    readiness = 'select public.shopthie_audit_view_ready();'
    reader_context = bootstrap.actor(3)
    r.check('fresh Admin session can use existing audit viewer readiness',
            r.ok('begin; ' + reader_context + readiness + ' commit;') == 't')
    old = r.snapshot('staff_old_admin_snapshot', 'repeatable read')
    old.send(reader_context + readiness + " select 'ADMIN_READY';")
    old.mark('ADMIN_READY')
    r.check('old snapshot started with Admin readiness', 't' in old.lines)
    r.ok(owner_call(change('customer', 1)))
    fresh = r.run('begin; ' + reader_context + 'select public.shopthie_audit_events(null,null); commit;')
    r.check('fresh former-Admin call cannot read privileged audit history', fresh.returncode != 0 and
            'audit_view_denied' in fresh.stderr and state() == 'customer:2' and audits() == 2)
    old.send("select jsonb_typeof(public.shopthie_audit_events(null,null)); select 'OLD_VIEW_RESULT';")
    old.mark('OLD_VIEW_RESULT')
    result = old.lines[-2]
    r.check('existing audit viewer remains snapshot-bound in this already-open transaction', result == 'object')
    old.send('rollback;')
    old.finish()
    r.RESULT['observations']['revocation'] = 'Fresh former-Admin denied; already-open Repeatable Read fixture still returned an audit-view envelope. Not immediate cross-transaction revocation.'
    r.RESULT['observations']['authentication'] = 'Synthetic Auth and injected claims; not provider JWT/OTP verification.'


def main():
    # Match the managed grantor on this private cluster only.
    r.FIXTURE_ROOT = 'supabase_admin'
    r.INSTALL = r.SCRATCH / 'shopthie-postgres-18.7'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1.1-x86_64_v3.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    bootstrap.experiment = experiment
    bootstrap.main()


if __name__ == '__main__':
    main()
