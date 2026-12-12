import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {readdirSync} from 'node:fs';
import {withMigrationDirectory} from './replay.mjs';

const project='prj_SijFC9odtXKfcQMaIfn8yMCKn04z';
const team='team_Wk1AgjgyzQs9vgKuGRfLx5Xy';
export function route(ref){
 if(ref==='refs/heads/main')return {env:'production',ref:'sjqpfsjgfzmcsshkdrmc'};
 if(ref==='refs/heads/development')return {env:'development',ref:'zxqlncqrkbctmhvanoub'};
 throw Error('Not a migration branch');
}
async function vercel(path){
 const url=new URL(path,'https://api.vercel.com');
 url.searchParams.set('teamId',team);
 const res=await fetch(url,{headers:{Authorization:`Bearer ${process.env.VERCEL_TOKEN}`},redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Error(`Vercel environment lookup failed (HTTP ${res.status})`);
 return res.json();
}
export async function resolveRef(target,read=vercel){
 const matches=row=>row?.key==='NEXT_PUBLIC_SUPABASE_URL' && !row.gitBranch && Array.isArray(row.target) && row.target.includes(target.env);
 const {envs}=await read(`/v10/projects/${project}/env?decrypt=false`);
 const rows=envs.filter(matches);
 if(rows.length!==1||!rows[0].id)throw Error(`Expected exactly one ${target.env} NEXT_PUBLIC_SUPABASE_URL`);
 const row=await read(`/v1/projects/${project}/env/${encodeURIComponent(rows[0].id)}`);
 if(!matches(row)||row.id!==rows[0].id||typeof row.value!=='string')throw Error('Vercel variable identity mismatch');
 const match=/^https:\/\/([a-z]{20})\.supabase\.co\/?$/.exec(row.value.trim());
 if(match?.[1]!==target.ref)throw Error('Vercel URL does not match the approved Supabase project; refusing migration');
 return match[1];
}
export function checkPlan(plan,ref,final=false){
 if(plan?.target?.project_ref!==ref||plan.dryRun!==true||!Array.isArray(plan.migrations)||plan.seeds?.length!==0||plan.roles?.length!==0||plan.upToDate!==(plan.migrations.length===0))throw Error('Unexpected Supabase dry-run response');
 if(final&&plan.migrations.length)throw Error('Post-deployment check found pending migrations');
 return plan.migrations.length;
}
function push(ref,dry,workdir=[]){
 const args=['db','push',`--remote=${ref}`,'--skip-vault','--output-format','json',dry?'--dry-run':'--yes',...workdir];
 const {VERCEL_TOKEN,...env}=process.env;
 const result=spawnSync('supabase',args,{env,encoding:'utf8',timeout:360000,maxBuffer:4194304});
 if(result.error||result.status!==0){
  let code='';try{code=JSON.parse(result.stdout).error.code}catch{}
  throw Error(`Supabase ${dry?'preview':'apply'} failed ${/^[a-zA-Z0-9_]+$/.test(code)?code:''}; inspect migration history before retrying`);
 }
 try{return JSON.parse(result.stdout)}catch{throw Error('Expected JSON from Supabase CLI')}
}
async function run(){
 const target=route(process.env.GITHUB_REF);
 if(process.env.GITHUB_REPOSITORY!=='altishuu/shopthie'||process.env.GITHUB_EVENT_NAME!=='push'||process.env.DEPLOY_ENV!==target.env)throw Error('Unexpected deployment context');
 for(const key of ['VERCEL_TOKEN','SUPABASE_ACCESS_TOKEN'])if(!process.env[key])throw Error(`Missing ${key} in ${target.env} GitHub environment`);
 const ref=await resolveRef(target);
 console.log(`Verified Vercel ${target.env} → ${ref}`);
 const plan=push(ref,true);
 const count=checkPlan(plan,ref);
 if(!count){console.log('No pending migrations.');return}
 const files=new Set(readdirSync('supabase/migrations',{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name));
 for(const file of plan.migrations)if(!files.has(file)||!/^\d{14}_[a-zA-Z0-9_-]+\.sql$/.test(file))throw Error('Unexpected migration filename');
 console.log('Pending:',plan.migrations.join(', '));
 const result=withMigrationDirectory(ref,plan.migrations,workdir=>{
  if(workdir.length){
   const replay=push(ref,true,workdir);
   checkPlan(replay,ref);
   if(JSON.stringify(replay.migrations)!==JSON.stringify(plan.migrations))throw Error('Bootstrap preview changed');
   console.log('Verified development bootstrap plan with the existing CLI role validator');
  }
  return push(ref,false,workdir);
 });
 if(result?.target?.project_ref!==ref||result.dryRun!==false||JSON.stringify(result.migrations)!==JSON.stringify(plan.migrations))throw Error('Apply result differed from preview; inspect history');
 checkPlan(push(ref,true),ref,true);
 console.log(`Verified ${count} applied migrations; none pending.`);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 run().catch(error=>{console.error(error.message);process.exitCode=1});
}
