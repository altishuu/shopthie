#!/usr/bin/env python3
"""Synthetic, socket-only PostgreSQL. Reuse the signed-package and shutdown checks.

Place the two signed Arch 18.7-1 x86_64 packages, signatures and extracted usr/
in playwright/.cache/pg05. No network or external connection arguments.
"""
import importlib.util
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location('staff', Path(__file__).with_name('staff-management-concurrency.py'))
assert spec and spec.loader
staff = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(staff)
r = staff.r


def experiment():
    staff.experiment()
    for file in sorted(staff.candidate.parent.glob('*.sql')):
        if file.name > staff.candidate.name:
            result = r.run(file=file)
            if result.returncode:
                raise RuntimeError(file.name + ': ' + result.stderr)
    r.ok("update shopthie_private.app_modules set enabled=true where id='product_catalog'")
    r.ok('insert into auth.sessions(id,user_id,factor_id,aal,created_at) values (' +
         ','.join(r.lit(r.uid(n)) for n in (2003, 3, 1003)) + ",'aal2',now()-interval '1 hour')")
    r.ok(staff.owner_call(staff.change('admin', 2)))
    r.ok(staff.owner_call("select public.shopthie_catalog_draft_save('concurrent',null,'Sample','Details',1200,'Studio','speakers',2);"))
    sid = r.lit(r.uid(2003))
    for scope, operation in [('pricing', f"select public.shopthie_work_price({sid},1,'google-pixel-8',0,1500);"),
                             ('publish', f"select public.shopthie_work_publish({sid},1,'concurrent',0);")]:
        def assign(grant):
            return f"select public.shopthie_work_change({r.lit(r.uid(3))},'fixture_customer','{scope}',{grant},3,0,{0 if grant else 1},'staff_assignment');"

        r.ok(staff.owner_call(assign(True)))
        edit = staff.bootstrap.actor(3) + operation
        worker = r.Session('edit_' + scope)
        worker.send('begin; ' + edit + " select 'SAVED';")
        worker.mark('SAVED')
        blocked = r.run(staff.owner_call(assign(False)))
        r.check(scope + ': in-flight edit excludes revoke', 'saved' in worker.lines and blocked.returncode != 0
                and 'could not obtain lock' in blocked.stderr)
        worker.send('rollback;')
        worker.finish()
        revoker = r.Session('revoke_' + scope)
        revoker.send('begin; ' + staff.bootstrap.actor() + assign(False) + " select 'REVOKED';")
        revoker.mark('REVOKED')
        blocked = r.run('begin; ' + edit + ' commit;')
        r.check(scope + ': pending revoke excludes edit', blocked.returncode != 0 and 'could not obtain lock' in blocked.stderr)
        revoker.send('commit;')
        revoker.finish()
        rejected = r.run('begin; ' + edit + ' commit;')
        r.check(scope + ': same session denied after commit; no leaked edit or audit',
                rejected.returncode != 0 and 'work_denied' in rejected.stderr and
                r.ok("select count(*) from shopthie_private.catalog_audit") == '0' and
                r.ok("select revision from shopthie_private.catalog_products where id='google-pixel-8'") == '0' and
                r.ok("select published_id is null from shopthie_private.catalog_product_entries where id='concurrent'") == 't')


if __name__ == '__main__':
    r.FIXTURE_ROOT = 'supabase_admin'
    r.SCRATCH = Path(__file__).resolve().parents[2] / 'playwright'
    r.INSTALL = r.SCRATCH / '.cache/pg05'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1-x86_64.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    staff.bootstrap.experiment = experiment
    staff.bootstrap.main()
