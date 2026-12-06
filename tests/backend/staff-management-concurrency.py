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
    r.ok('create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator with inherit false;')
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
    r.INSTALL = r.SCRATCH / 'shopthie-postgres-18.7'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1.1-x86_64_v3.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    bootstrap.experiment = experiment
    bootstrap.main()


if __name__ == '__main__':
    main()
