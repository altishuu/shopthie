#!/usr/bin/env python3
"""Socket-only synthetic PostgreSQL; same guarded fixture as work-access-concurrency.py."""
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
    r.ok("update shopthie_private.app_modules set enabled=true where id in ('inventory','product_catalog')")
    r.ok('insert into auth.sessions(id,user_id,factor_id,aal,created_at) values (' +
         ','.join(r.lit(r.uid(n)) for n in (2003, 3, 1003)) + ",'aal2',now()-interval '1 hour')")
    r.ok(staff.owner_call(staff.change('admin', 2)))

    def grant(enabled):
        return f"select public.shopthie_work_change({r.lit(r.uid(3))},'fixture_customer','inventory',{enabled},3,0,{0 if enabled else 1},'staff_assignment');"

    def adjust(revision, quantity, option='128gb'):
        return staff.bootstrap.actor(3) + (f"select public.shopthie_inventory_adjust({r.lit(r.uid(2003))},1,"
                                           f"'google-pixel-8','google-pixel-8-{option}',{revision},{quantity},'correction');")

    def hold(name, sql):
        conn = r.Session(name)
        conn.send('begin; ' + sql + " select 'HELD';")
        conn.mark('HELD')
        return conn

    r.ok(staff.owner_call(grant(True)))
    for revision in (0, 1):
        winner = hold('first', adjust(revision, 10 + revision))
        r.check('writer saved revision ' + str(revision + 1), 'saved' in winner.lines)
        loser = r.Session('second')
        loser.send('begin; ' + adjust(revision, 7) + ' commit;')
        r.waiting('second')
        winner.send('commit;')
        winner.finish()
        loser.mark('stale')
        r.check('queued same-revision writer stale', 'saved' not in loser.finish())
    write = adjust(0, 2, '256gb')
    worker = hold('sibling', write)
    conflict = r.run(staff.owner_call(grant(False)))
    r.check('independent option at revision zero; pending adjustment excludes revoke',
            'saved' in worker.lines and conflict.returncode != 0 and 'could not obtain lock' in conflict.stderr)
    worker.send('rollback;')
    worker.finish()
    revoker = hold('revoke', staff.bootstrap.actor() + grant(False))
    read = staff.bootstrap.actor(3) + f'select public.shopthie_inventory_editor({r.lit(r.uid(2003))},1);'
    for sql in (read, write):
        result = r.run('begin; ' + sql + ' commit;')
        r.check('pending revoke excludes inventory operation', result.returncode != 0 and 'could not obtain lock' in result.stderr)
    revoker.send('commit;')
    revoker.finish()
    for sql in (read, write):
        result = r.run('begin; ' + sql + ' commit;')
        r.check('committed revoke denies same-session operation', result.returncode != 0 and 'work_denied' in result.stderr)
    r.check('no duplicate or rolled-back events', r.ok("select array_agg(quantity order by revision) from shopthie_private.inventory_adjustments") == '{10,11}')


if __name__ == '__main__':
    r.FIXTURE_ROOT = 'supabase_admin'
    r.SCRATCH = Path(__file__).resolve().parents[2] / 'playwright'
    r.INSTALL = r.SCRATCH / '.cache/pg05'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1-x86_64.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    staff.bootstrap.experiment = experiment
    staff.bootstrap.main()
