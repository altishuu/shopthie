#!/usr/bin/env python3
"""Socket-only synthetic PostgreSQL; same signed packages as work-access-concurrency.py."""
import importlib.util
import json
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
    r.ok('insert into auth.sessions(id,user_id,factor_id,aal,created_at) values (' +
         ','.join(r.lit(r.uid(n)) for n in (2003, 3, 1003)) + ",'aal2',now()-interval '1 hour')")

    def grant(enabled):
        return f"select public.shopthie_work_change({r.lit(r.uid(3))},'fixture_customer','employment',{enabled},2,0,{0 if enabled else 1},'staff_assignment');"

    def change(command, owner=True):
        actor = 1 if owner else 3
        session = r.lit(r.uid(2000 + actor))
        return staff.bootstrap.actor(actor) + f'select public.shopthie_shift_change({session},{0 if owner else 1},{r.lit(json.dumps(command))});'

    def blocked(label, sql):
        result = r.run('begin; ' + sql + ' commit;')
        r.check(label, result.returncode != 0 and 'could not obtain lock' in result.stderr)

    def hold(label, sql):
        connection = r.Session(label)
        connection.send('begin; ' + sql + " select 'HELD';")
        connection.mark('HELD')
        return connection

    r.ok(staff.owner_call(grant(True)))
    start, end = [r.ok(f'''select to_char(clock_timestamp() at time zone 'UTC' + interval '{n} hours','YYYY-MM-DD"T"HH24:MI"Z"')''') for n in (-1, 1)]
    new_shift = dict(op='create', employee=r.uid(3), username='fixture_customer', generation=1, start=start, end=end)
    writer = hold('schedule', change(dict(new_shift, request=r.uid(7001))))
    schedule = change(dict(new_shift, request=r.uid(7002)))
    r.check('first shift saved', 'saved' in writer.lines)
    blocked('concurrent overlapping create blocked', schedule)
    writer.send('commit;')
    writer.finish()
    r.check('retry detects overlap after commit', r.ok('begin; ' + schedule + ' commit;') == 'overlap')
    shift = r.ok('select id from shopthie_private.shifts')
    punch = change(dict(op='in', id=shift, revision=1), False)
    cancel = change(dict(op='cancel', id=shift, revision=1))
    worker = hold('punch', punch)
    r.check('punch saved', 'saved' in worker.lines)
    blocked('punch excludes cancel', cancel)
    blocked('punch excludes duplicate punch', punch)
    blocked('punch excludes revoke', staff.bootstrap.actor() + grant(False))
    worker.send('commit;')
    worker.finish()
    r.check('cancel is stale', r.ok('begin; ' + cancel + ' commit;') == 'stale')
    leave = change(dict(op='out', id=shift, revision=2), False)
    revoker = hold('revoke', staff.bootstrap.actor() + grant(False))
    blocked('revoke excludes clock-out', leave)
    revoker.send('commit;')
    revoker.finish()
    result = r.run('begin; ' + leave + ' commit;')
    r.check('revoked employee denied; exactly two snapshots and original open punch',
            result.returncode != 0 and 'shift_denied' in result.stderr and
            r.ok('select count(*) from shopthie_private.shift_audit') == '2' and
            r.ok('select clock_in is not null and clock_out is null and revision=2 from shopthie_private.shifts') == 't')


if __name__ == '__main__':
    r.FIXTURE_ROOT = 'supabase_admin'
    r.SCRATCH = Path(__file__).resolve().parents[2] / 'playwright'
    r.INSTALL = r.SCRATCH / '.cache/pg05'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1-x86_64.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    staff.bootstrap.experiment = experiment
    staff.bootstrap.main()
