import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {developmentReplay,withMigrationDirectory} from './replay.mjs';
const dir='supabase/migrations/';
const files=readdirSync(dir).filter(n=>n.endsWith('.sql')).sort();
const raw=new Map(files.map(n=>[n,readFileSync(dir+n,'utf8')]));
test('production and incremental runs always use the original directory',()=>{
 assert.deepEqual(withMigrationDirectory('sjqpfsjgfzmcsshkdrmc',files,args=>args),[]);
 assert.deepEqual(withMigrationDirectory('zxqlncqrkbctmhvanoub',files.slice(10),args=>args),[]);
 const changed=new Map(raw);changed.set(files[8],raw.get(files[8])+' ');
 assert.throws(()=>developmentReplay(changed),/Unreviewed/);
});
// Synthetic hosted roles and Auth table shapes; no login, customer or production data.
test('replay the reviewed chain on a provider-shaped empty database',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role fixture_root superuser; set session authorization fixture_root;
 alter role postgres rename to supabase_admin; set role supabase_admin;
 create role fixture_owner login inherit createdb createrole replication bypassrls;
 create role anon; create role authenticated; create role service_role; create role supabase_auth_admin;
 create role supabase_privileged_role; create role supabase_read_only_user login inherit bypassrls;
 create role supabase_etl_admin login inherit bypassrls replication;
 grant pg_read_all_data,pg_monitor to supabase_read_only_user,supabase_etl_admin;
 grant supabase_privileged_role to supabase_etl_admin;
 create role cli_login_postgres login noinherit; create role supabase_storage_admin login noinherit createrole;
 create role supabase_realtime_admin nologin noinherit; create role authenticator login noinherit;
 grant fixture_owner to cli_login_postgres with admin false, inherit false, set true;
 grant authenticator to supabase_storage_admin with admin false, inherit false, set true;
 grant anon,authenticated,service_role to supabase_realtime_admin,authenticator with admin false, inherit false, set true;
 grant anon,authenticated,authenticator,pg_create_subscription,pg_monitor,pg_read_all_data,pg_signal_backend,service_role to fixture_owner with admin true, inherit true, set true;
 grant supabase_privileged_role to fixture_owner with admin false, inherit true, set true;
 create schema auth;
 create type auth.aal_level as enum ('aal1','aal2','aal3');
 create type auth.factor_type as enum ('totp','webauthn','phone');
 create type auth.factor_status as enum ('unverified','verified');
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz, raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}');
 create table auth.mfa_factors(id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,factor_type auth.factor_type not null default 'totp',status auth.factor_status not null);
 create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,factor_id uuid,aal auth.aal_level,not_after timestamptz,created_at timestamptz,refreshed_at timestamp without time zone);
 create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
 grant usage on schema auth to fixture_owner,anon,authenticated,supabase_auth_admin;
 grant select,update,trigger,references on auth.users to fixture_owner;
 grant select,update on auth.sessions,auth.mfa_factors to fixture_owner;
 grant create on schema public to fixture_owner; grant create on database postgres to fixture_owner;
 set role fixture_owner;`);

 const candidate=developmentReplay(raw);
 for(const file of files){
 if(file.endsWith('_owner_freeze.sql')){
 await assert.rejects(db.exec(raw.get(file)),/owner_freeze_unsafe_trusted_membership/);await db.exec('rollback');
 await db.exec('reset role; alter role cli_login_postgres createdb; set role fixture_owner');
 await assert.rejects(db.exec(candidate.get(file)),/owner_freeze_unsafe_trusted_membership/);
 await db.exec('rollback; reset role; alter role cli_login_postgres nocreatedb; set role fixture_owner');
 }
 if(file.endsWith('_owner_bootstrap.sql')){
 await assert.rejects(db.exec(raw.get(file)),/owner_bootstrap_unsafe_role/);await db.exec('rollback');
 }
 try{await db.exec(candidate.get(file))}catch(e){throw Error(`${file}: ${e.message}`)}
 }
 await db.exec('select shopthie_private.owner_bootstrap_assert_environment(); select shopthie_private.staff_assert_environment()');
 assert.deepEqual((await db.query(`select count(*)::int as guards from pg_trigger where tgname like 'owner_freeze%' and tgenabled='A'`)).rows,[{guards:4}]);
 assert.equal((await db.query('select count(*)::int n from shopthie_private.app_user_roles')).rows[0].n,0);
 }finally{await db.close()}
});
