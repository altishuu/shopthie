#!/usr/bin/env python3
"""Independent transactions against a local socket-only, synthetic PostgreSQL cluster."""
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
    r.ok("update shopthie_private.app_modules set enabled=true where id in ('inventory','product_catalog','orders')")
    for n in (91, 92):
        r.ok(f"""insert into auth.users(id,email_confirmed_at) values ('{r.uid(n)}',now());
            insert into auth.sessions(id,user_id,aal,created_at) values ('{r.uid(2000+n)}','{r.uid(n)}','aal1',now());
            insert into shopthie_private.address_books values ('{r.uid(n)}',1);
            insert into shopthie_private.addresses(id,user_id,recipient,line1,country_code,subdivision_text,locality,postal_code)
            values ('{r.uid(3000+n)}','{r.uid(n)}','Test','Test Lane','US','CA','Test City','90001');""")
    r.ok(f"""insert into shopthie_private.inventory_adjustments(product_id,variant_id,revision,quantity,reason,actor_id,recorded_at)
        values ('google-pixel-8','google-pixel-8-128gb',1,1,'initial_count','{r.uid(1)}',now());""")

    def place(n, key):
        lines = r.lit(json.dumps([dict(productId='google-pixel-8', variantId='google-pixel-8-128gb',
                                       option='128 GB', name='Pixel 8', unitMinor=54900, quantity=1)]))
        return staff.bootstrap.actor(n, 'aal1') + f"""select coalesce(result->>'id',result#>>'{{}}') from
          (select public.shopthie_order_place('{r.uid(2000+n)}','{r.uid(key)}','{r.uid(3000+n)}',1,'pay_on_delivery',{lines}) result) q;"""

    def race(first, second, expected, rollback=False):
        one, two = r.Session('first'), r.Session('second')
        one.send('begin; ' + first + " select 'HELD';")
        one.mark('HELD')
        two.send('begin; ' + second + ' commit;')
        r.waiting('second')
        one.send('rollback;' if rollback else 'commit;')
        one.finish()
        two.mark(expected)
        two.finish()
        r.check('queued writer returned ' + expected, expected in two.lines)

    order = place(91, 901)
    race("update shopthie_private.catalog_products set price_minor=1 where id='google-pixel-8';", order, 'changed')
    race("update shopthie_private.catalog_products set price_minor=54900 where id='google-pixel-8'; insert into shopthie_private.catalog_hidden_products values ('google-pixel-8');", order, 'unavailable')
    r.ok('delete from shopthie_private.catalog_hidden_products')
    race(order, place(92, 902), 'unavailable')
    oid = r.ok('select id from shopthie_private.customer_orders')
    r.check('last unit sold to winner only', r.ok('select customer_id from shopthie_private.customer_orders') == r.uid(91))
    cancel = staff.bootstrap.actor(91, 'aal1') + f"select public.shopthie_order_cancel('{r.uid(2091)}','{oid}')->>'id';"
    race(cancel, cancel, oid)
    race(order, order, oid)
    retry = place(92, 902).replace("coalesce(result->>'id',result#>>'{}')", "case when result ? 'id' then 'placed' end")
    race(place(91, 903), retry, 'placed', rollback=True)
    r.check('no rollback residue', r.ok('select array_agg(quantity order by revision) from shopthie_private.inventory_adjustments') == '{1,0,1,0}')
    r.check('no duplicate audit', r.ok("select count(*) from shopthie_private.audit_events where event_type like 'order.%'") == '3')

    r.ok("update shopthie_private.app_modules set enabled=true where id='fulfillment'")

    def prepare():
        oid = r.ok("select id from shopthie_private.customer_orders where status='placed'")
        task = r.ok(f"select id from shopthie_private.order_fulfillment_tasks where order_id='{oid}'")
        args = f"'{r.uid(2001)}',0,'{oid}','{task}'"
        r.ok(staff.owner_call(f"select public.shopthie_fulfillment_claim('{r.uid(2001)}',0,'{task}','claim');"))
        for step in ('processing', 'packed'):
            r.ok(staff.owner_call(f"select public.shopthie_fulfillment_transition({args},'{step}','{step}');"))
        return args, staff.bootstrap.actor() + f"select coalesce(result->>'status',result#>>'{{}}') from (select public.shopthie_fulfillment_transition({args},'out_for_delivery','ship') result) q;"

    args, dispatch = prepare()
    oid = r.ok("select id from shopthie_private.customer_orders where status='packed'")
    cancel = staff.bootstrap.actor(92, 'aal1') + f"select public.shopthie_order_cancel('{r.uid(2092)}','{oid}')#>>'{{}}';"
    race(cancel, dispatch, 'conflict')
    r.check('cancel wins once', r.ok(f"select count(*) from shopthie_private.inventory_adjustments where order_id='{oid}' and reason='order_cancelled'") == '1')
    r.ok('begin; ' + place(92, 904) + ' commit;')
    args, dispatch = prepare()
    new_oid = r.ok("select id from shopthie_private.customer_orders where status='packed'")
    race(dispatch, cancel.replace(oid, new_oid), 'unavailable')
    for operation, expected in [('fulfillment_collect', 'delivered'), ('order_return_refund', 'returned')]:
        retry = staff.bootstrap.actor() + f"select public.shopthie_{operation}({args},'retry')->>'status';"
        race(retry, retry, expected)
    r.check('one collection, return and refund', r.ok(f"select array_agg(kind order by kind) from shopthie_private.order_transactions where order_id='{new_oid}'") == '{collection,refund,return,sale}')
    r.check('exactly one restock, no cancellation', r.ok(f"select array_agg(reason order by revision) from shopthie_private.inventory_adjustments where order_id='{new_oid}'") == '{order_placed,order_returned}')
    r.check('no repeated audit', r.ok(f"select count(*) from shopthie_private.audit_events where target_id='{new_oid}' and event_type in ('order.collect','order.return','order.refund')") == '3')


if __name__ == '__main__':
    r.FIXTURE_ROOT = 'supabase_admin'
    r.SCRATCH = Path(__file__).resolve().parents[2] / 'playwright'
    r.INSTALL = r.SCRATCH / '.cache/pg05'
    r.PACKAGES = [r.INSTALL / f'{name}-18.7-1-x86_64.pkg.tar.zst' for name in ('postgresql', 'postgresql-libs')]
    r.ENV['LD_LIBRARY_PATH'] = str(r.INSTALL / 'usr/lib')
    staff.bootstrap.experiment = experiment
    staff.bootstrap.main()
