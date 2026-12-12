import {test} from 'node:test';
import assert from 'node:assert/strict';
import {route, resolveRef, checkPlan} from './database.mjs';
const prod='sjqpfsjgfzmcsshkdrmc', dev='zxqlncqrkbctmhvanoub';
const variable=(target,ref)=>({id:target,key:'NEXT_PUBLIC_SUPABASE_URL',target:[target],value:`https://${ref}.supabase.co`});
for (const [branch,env,ref,wrong] of [['main','production',prod,dev],['development','development',dev,prod]]) {
 test(`${branch} uses only ${env}`,async()=>{
  const target=route('refs/heads/'+branch);assert.equal(target.env,env);
  const row=variable(env,ref);
  const read=async path=>path.startsWith('/v10/')?{envs:[variable('preview',wrong),row]}:row;
  assert.equal(await resolveRef(target,read),ref);
  for(const envs of [[],[row,row],[variable('preview',ref)],[variable(env,wrong)]]){
   await assert.rejects(resolveRef(target,async path=>path.startsWith('/v10/')?{envs}:envs[0]));
  }
  const plan={target:{project_ref:ref},dryRun:true,migrations:[],upToDate:true,seeds:[],roles:[]};
  assert.equal(checkPlan(plan,ref),0);
  assert.throws(()=>checkPlan({...plan,target:{project_ref:wrong}},ref));
  assert.throws(()=>checkPlan({...plan,seeds:['seed.sql']},ref));
  assert.throws(()=>checkPlan({...plan,upToDate:false,migrations:['20261213100000_example.sql']},ref,true));
 });
}
test('no fallback for tags or other branches',()=>{for(const ref of ['refs/tags/main','refs/heads/feature',''])assert.throws(()=>route(ref))});
