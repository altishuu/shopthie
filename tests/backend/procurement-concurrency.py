#!/usr/bin/env python3
"""Concurrent procurement writers on the verified socket-only PostgreSQL fixture."""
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
    r.ok("update shopthie_private.app_modules set enabled=true where id in ('inventory','product_catalog','procurement')")
    r.ok('insert into auth.sessions(id,user_id,factor_id,aal,created_at) values (' +
         ','.join(r.lit(r.uid(n)) for n in (2003, 3, 1003)) + ",'aal2',now()-interval '1 hour')")
    r.ok(staff.owner_call(staff.change('admin', 2)))
    r.ok(staff.owner_call(f"select public.shopthie_work_change({r.lit(r.uid(3))},'fixture_customer','procurement',true,3,0,0,'staff_assignment');"))
    proof = r.lit(r.uid(2003)) + ',1'
    actor = staff.bootstrap.actor(3)

    def call(sql):
        return r.ok('begin; ' + actor + sql + ' commit;')

    def race(first, second, expected, commit=True):
        one, two = r.Session('first'), r.Session('second')
        one.send('begin; ' + actor + first + " select 'HELD';")
        one.mark('HELD')
        r.check('first writer saved', 'saved' in one.lines)
        two.send('begin; ' + actor + second + ' commit;')
        r.waiting('second')
        one.send('commit;' if commit else 'rollback;')
        one.finish()
        two.mark(expected)
        two.finish()
        r.check('queued writer returned ' + expected, expected in two.lines)

    supplier = r.lit(call(f"select public.shopthie_supplier_save({proof},null,0,'Fixture','Buyer','Test',false)->>'id';"))
    product = 'google-pixel-8'
    variant = product + '-128gb'

    def source(cost, revision=0):
        return f"select public.shopthie_source_save({proof},'{product}','{variant}',{supplier},{revision},'TEST',{cost},0,1);"

    race(source(200), source(300), 'stale')
    lines = r.lit(json.dumps([dict(product_id=product, variant_id=variant, quantity=6, source_revision=1)]))
    po = r.lit(call(f"select public.shopthie_purchase_order_create({proof},{supplier},'PO-1',{lines})->>'id';"))
    line = r.ok(f'select id from shopthie_private.purchase_order_lines where purchase_order_id={po}')

    race(source(400, 1), f"select public.shopthie_purchase_order_create({proof},{supplier},'STALE',{lines}) #>> '{{}}';", 'stale')
    r.check('queued order did not commit', r.ok("select count(*) from shopthie_private.purchase_orders") == '1')
    r.check('only original PO audited', r.ok("select count(*) from shopthie_private.audit_events where event_type='procurement.purchase_order.create'") == '1')

    def receive(key, quantity):
        items = r.lit(json.dumps([dict(line_id=line, quantity=quantity)]))
        return f"select public.shopthie_purchase_order_receive({proof},{po},'{key}',{items});"

    race(receive('one', 2), receive('one', 2), 'duplicate')
    race(receive('two', 3), receive('overflow', 2), 'invalid')
    race(receive('rollback', 1), receive('three', 1), 'saved', commit=False)
    r.check('ledger exactly once per committed receipt', r.ok("""
        select array_agg(quantity order by revision) from shopthie_private.inventory_adjustments a
        join shopthie_private.purchase_order_receipts r on a.receipt_id=r.id""") == '{2,5,6}')
    r.check('complete PO with first cost snapshot', r.ok(f"""
        select status||':'||quantity_received||':'||unit_cost_minor from shopthie_private.purchase_orders o
        join shopthie_private.purchase_order_lines l on l.purchase_order_id=o.id where o.id={po}""") == 'received:6:200')
    r.check('only committed receipts audited', r.ok("select count(*) from shopthie_private.audit_events where event_type='procurement.receipt.receive'") == '3')


if __name__ == '__main__':
    r.FIXTURE_ROOT = 'supabase_admin'
    r.SCRATCH = Path(__file__).resolve().parents[2] / 'playwright'
    r.INSTALL = r.SCRATCH / '.cache/pg05'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1-x86_64.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    staff.bootstrap.experiment = experiment
    staff.bootstrap.main()
