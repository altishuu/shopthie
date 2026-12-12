import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const freeze = '20261104143127_owner_freeze.sql';
const bootstrap = '20261109164121_owner_bootstrap.sql';
const compat = '20261109165000_owner_cli_compat.sql';
const pins = new Map([
 [freeze,'88681c83c256f36c4425246dad1af48976d0a520b3c252482b998f278431677d'],
 [bootstrap,'f2ac1d8dd11902bfb58a52be2ed652df470394f565da85833e853cca4d99ff38'],
 [compat,'b253138908617c330a4179d4423fd3c7c8edf0ada733f1e2554ab142ecc5351f'],
]);
function replaceOnce(sql, from, to) {
 if(sql.split(from).length!==2) throw Error('Unexpected bootstrap source');
 return sql.replace(from,()=>to);
}
// Development-only replay. Historical migrations on disk and production stay immutable.
// Use the exact later validator during the two earlier install-time checks. Run the
// original compatibility migration normally so the persistent definitions match.
export function developmentReplay(raw){
 for(const [file,hash] of pins){
  if(createHash('sha256').update(raw.get(file)).digest('hex')!==hash) throw Error('Unreviewed bootstrap source');
 }
 const result=new Map(raw);
 const sql=raw.get(compat);
 const helper=sql.slice(sql.indexOf('create function'),sql.indexOf('do $$'));
 const drop='drop function shopthie_private.owner_bootstrap_provider_role_graph_valid(oid);';
 const predicate="pg_catalog.pg_has_role(r.oid, guard_owner, 'MEMBER')";
 const guarded=`(${predicate} and not (r.rolname='cli_login_postgres' and shopthie_private.owner_bootstrap_provider_role_graph_valid(guard_owner) is true))`;
 let first=replaceOnce(raw.get(freeze),'do $$',helper+'do $$');
 first=replaceOnce(first,predicate,guarded);
 result.set(freeze,replaceOnce(first,'commit;',drop+'\ncommit;'));
 const check='select shopthie_private.owner_bootstrap_assert_environment();';
 const original=raw.get(bootstrap);
 const start=original.indexOf('create function shopthie_private.owner_bootstrap_assert_environment()');
 const end=original.indexOf('$$;',start);
 const restore=original.slice(start,end+3).replace('create function','create or replace function');
 // Apply the exact compatibility patch before the assertion, then restore the
 // original routine in the same transaction. The next historical file upgrades it.
 const early=sql.slice(sql.indexOf('create function'),sql.indexOf(check));
 result.set(bootstrap,replaceOnce(original,check,[early,check,restore,drop].join('\n')));
 return result;
}
export function withMigrationDirectory(ref,pending,apply){
 if(ref!=='zxqlncqrkbctmhvanoub'||!pending.some(name=>name===freeze||name===bootstrap))return apply([]);
 const source='supabase/migrations';
 const raw=new Map(readdirSync(source).filter(f=>f.endsWith('.sql')).map(f=>[f,readFileSync(join(source,f),'utf8')]));
 const tmp=mkdtempSync(join(tmpdir(),'shopthie-replay-'));
 try{
  const dir=join(tmp,source);mkdirSync(dir,{recursive:true});
  for(const [file,sql] of developmentReplay(raw))writeFileSync(join(dir,file),sql);
  return apply(['--workdir',tmp]);
 }finally{rmSync(tmp,{recursive:true,force:true})}
}
