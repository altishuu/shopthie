import { readFile, readdir } from "node:fs/promises";
import { createAuthFixture, customerId, otherId } from "./auth-fixture.ts";

export const owner = customerId;
export const target = otherId;
export const session = "00000000-0000-4000-8000-000000000010";
export const factor = "00000000-0000-4000-8000-000000000011";
export const targetFactor = "00000000-0000-4000-8000-000000000021";
export const approval = "00000000-0000-4000-8000-000000000012";
export const directory = new URL("../../supabase/migrations/", import.meta.url);
export const candidate = "20261109165944_staff_management.sql";
export type DB = Awaited<ReturnType<typeof createAuthFixture>>;
// Enum-shaped local Auth and injected claims only; no signed JWT or OTP verification.
export async function claims(db: DB, patch: Record<string, unknown> = {}) {
  const now = (
    await db.query<{ n: number }>("select floor(extract(epoch from clock_timestamp()))::float8 n")
  ).rows[0].n;
  await db.query("select set_config('request.jwt.claims',$1,false)", [
    JSON.stringify({
      sub: owner,
      session_id: session,
      aal: "aal2",
      exp: now + 3600,
      amr: [{ method: "totp", timestamp: now }],
      ...patch,
    }),
  ]);
}
export async function bootstrap(db: DB) {
  await claims(db);
  const designation = (
    await db.query<{ id: string }>("select shopthie_private.designate_first_owner($1,$2) id", [
      owner,
      approval,
    ])
  ).rows[0].id;
  await db.exec("set role authenticated");
  const consent = (
    await db.query<{ r: { intent: { id: string } } }>(
      "select public.shopthie_owner_bootstrap_consent($1) r",
      [designation],
    )
  ).rows[0].r;
  await db.exec("reset role");
  await db.query("select shopthie_private.activate_first_owner($1,$2,$3)", [
    designation,
    consent.intent.id,
    approval,
  ]);
}
export async function fixture(options: { install?: boolean; zero?: boolean } = {}) {
  const db = await createAuthFixture();
  try {
    await db.exec(`create role service_role nologin;
      alter table auth.users add column email_confirmed_at timestamptz,add column banned_until timestamptz,add column deleted_at timestamptz;
      create type auth.aal_level as enum ('aal1','aal2','aal3');
      create type auth.factor_type as enum ('totp','webauthn','phone');
      create type auth.factor_status as enum ('unverified','verified');
      alter table auth.mfa_factors alter column factor_type drop default;
      alter table auth.mfa_factors alter column factor_type type auth.factor_type using factor_type::auth.factor_type;
      alter table auth.mfa_factors alter column factor_type set default 'totp';
      alter table auth.mfa_factors drop constraint mfa_factors_status_check;
      alter table auth.mfa_factors alter column status type auth.factor_status using status::auth.factor_status;
      create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,
        factor_id uuid,aal auth.aal_level,not_after timestamptz,created_at timestamptz,refreshed_at timestamp without time zone);`);
    const files = (await readdir(directory))
      .filter((n) => /^\d+_.+\.sql$/.test(n) && n < candidate)
      .sort();
    if (files.length !== 11) throw new Error("expected exactly eleven actual prior migrations");
    for (const file of files) await db.exec(await readFile(new URL(file, directory), "utf8"));
    await db.exec(`insert into auth.users(id,email_confirmed_at) values ('${owner}',clock_timestamp()),('${target}',clock_timestamp());
      insert into auth.mfa_factors(id,user_id,status) values ('${factor}','${owner}','verified'),('${targetFactor}','${target}','verified');
      insert into auth.sessions values ('${session}','${owner}','${factor}','aal2',clock_timestamp()+interval '1 hour',clock_timestamp()-interval '1 hour',clock_timestamp() at time zone 'UTC');
      insert into shopthie_private.profiles(user_id,username) values ('${owner}','Fixture_Owner'),('${target}','Fixture_Target');`);
    if (!options.zero) await bootstrap(db);
    if (options.install !== false && (await readdir(directory)).includes(candidate))
      await db.exec(await readFile(new URL(candidate, directory), "utf8"));
    await claims(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
export async function lookup(db: DB, username = "fixture_target", reason = "staff_assignment") {
  return (
    await db.query<{ r: unknown }>("select public.shopthie_staff_target_lookup($1,$2) r", [
      username,
      reason,
    ])
  ).rows[0].r;
}
export async function change(
  db: DB,
  role = "admin",
  revision = 0,
  username = "Fixture_Target",
  subject = target,
  reason = "staff_assignment",
) {
  return (
    await db.query<{ r: unknown }>("select public.shopthie_staff_role_change($1,$2,$3,$4,$5) r", [
      subject,
      username,
      role,
      revision,
      reason,
    ])
  ).rows[0].r;
}
export async function ready(db: DB) {
  return (await db.query<{ r: boolean }>("select public.shopthie_staff_management_ready() r"))
    .rows[0].r;
}
export async function state(db: DB) {
  return (
    await db.query<{ r: unknown }>(`select jsonb_build_array(
    (select jsonb_agg(r order by user_id) from shopthie_private.app_user_roles r),
    (select jsonb_agg(p order by user_id) from shopthie_private.profiles p),
    (select jsonb_agg(a order by user_id) from shopthie_private.app_accounts a),
    (select jsonb_agg(e order by id) from shopthie_private.audit_events e),
    (select jsonb_agg(s order by id) from auth.sessions s),
    (select jsonb_agg(f order by id) from auth.mfa_factors f)) r`)
  ).rows[0].r;
}
