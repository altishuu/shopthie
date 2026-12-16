-- Work assignments are not roles or draft designations. No users are granted access here.
begin;
set local lock_timeout = '1s';

-- Keep tombstones so a revoked and reissued grant cannot accept an old form.
create table shopthie_private.work_grants (
  user_id uuid references shopthie_private.app_user_roles(user_id) on delete cascade,
  scope text check (scope in ('employment','copy','pricing','publish','inventory')),
  role_revision integer not null check (role_revision >= 0),
  status_revision integer not null check (status_revision >= 0),
  generation integer not null check (generation > 0),
  granted boolean not null,
  primary key (user_id, scope)
);
alter table shopthie_private.work_grants enable row level security;
revoke all on shopthie_private.work_grants from public, anon, authenticated, service_role;

-- Reuse the audited exact-username lookup and its parent-first locks. This projection
-- describes assignments, not whether the target currently has a usable session.
create function shopthie_private.work_target(p_username text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  target jsonb := shopthie_private.staff_target_lookup(p_username, p_reason);
  result jsonb;
begin
  if target = 'null'::jsonb then return null; end if;
  select target || jsonb_build_object('status_revision', a.status_revision, 'grants',
    coalesce((select jsonb_object_agg(g.scope, jsonb_build_object('generation',g.generation,
      'granted',g.granted and g.role_revision = (target->>'revision')::integer and g.status_revision = a.status_revision))
      from shopthie_private.work_grants g where g.user_id = a.user_id
        and (g.scope = 'employment') = (target->>'role' = 'customer')), '{}'::jsonb))
    into strict result from shopthie_private.app_accounts a where a.user_id = (target->>'subject')::uuid;
  return result;
end;
$$;
create function public.shopthie_work_target(p_username text, p_reason text) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.work_target(p_username,p_reason);
$$;

create function shopthie_private.work_change(p_target uuid, p_username text, p_scope text, p_grant boolean,
  p_revision integer, p_status_revision integer, p_generation integer, p_reason text) returns integer
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  actor uuid := auth.uid();
  proof jsonb;
  previous shopthie_private.work_grants;
  expected shopthie_private.work_grants;
  required_role text := case when p_scope = 'employment' then 'customer' else 'admin' end;
begin
  if actor is null or actor = p_target or current_setting('transaction_isolation') <> 'read committed' then
    raise insufficient_privilege using message = 'work_denied';
  end if;
  if p_target is null or p_username is null or p_username collate "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'
    or p_scope is null or p_scope not in ('employment','copy','pricing','publish','inventory') or p_grant is null
    or p_revision is null or p_revision < 0 or p_status_revision is null or p_status_revision < 0
    or p_generation is null or p_generation not between 0 and 2147483646
    or p_reason is null or p_reason not in ('staff_assignment','account_security') then
    raise invalid_parameter_value using message = 'work_invalid';
  end if;
  proof := shopthie_private.staff_lock(actor,p_target,p_grant);
  if not exists (select from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
    join shopthie_private.profiles p using(user_id) where r.user_id = p_target and r.role_id = required_role
      and r.role_revision = p_revision and a.status_revision = p_status_revision and p.username collate "C" = p_username) then
    raise exception 'work_conflict';
  end if;
  select * into previous from shopthie_private.work_grants where user_id = p_target and scope = p_scope for update nowait;
  if coalesce(previous.generation,0) <> p_generation or p_grant = coalesce(previous.granted
    and previous.role_revision = p_revision and previous.status_revision = p_status_revision,false) then
    raise exception 'work_conflict';
  end if;
  expected := row(p_target,p_scope,p_revision,p_status_revision,p_generation+1,p_grant);
  insert into shopthie_private.work_grants values (expected.*) on conflict(user_id,scope) do update set
    role_revision = excluded.role_revision, status_revision = excluded.status_revision,
    generation = excluded.generation, granted = excluded.granted;
  perform shopthie_private.staff_audit(actor,p_target,'work.'||p_scope,p_reason,case when p_grant then 'grant' else 'revoke' end);
  if shopthie_private.staff_lock(actor,p_target,p_grant) is distinct from proof
    or not exists (select from shopthie_private.work_grants g where g is not distinct from expected)
    or not exists (select from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
      join shopthie_private.profiles p using(user_id) where r.user_id = p_target and r.role_id = required_role
        and r.role_revision = p_revision and a.status_revision = p_status_revision and p.username collate "C" = p_username) then
    raise insufficient_privilege using message = 'work_denied';
  end if;
  return expected.generation;
end;
$$;
create function public.shopthie_work_change(p_target uuid, p_username text, p_scope text, p_grant boolean,
  p_revision integer, p_status_revision integer, p_generation integer, p_reason text) returns integer
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.work_change(p_target,p_username,p_scope,p_grant,p_revision,p_status_revision,p_generation,p_reason);
$$;

-- Never infer work access from a Customer's any-factor MFA flag. Match the
-- provider's live session AND its factor; the server cross-checks both IDs.
create function shopthie_private.work_access() returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout = '1s' as $$
declare
  claims jsonb := auth.jwt();
  item jsonb;
  stamp numeric;
  newest numeric;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or claims->>'aal' is distinct from 'aal2' or claims->>'is_anonymous' = 'true'
    or jsonb_typeof(claims->'exp') is distinct from 'number' or claims->>'exp' !~ '^[0-9]{1,12}$'
    or jsonb_typeof(claims->'amr') is distinct from 'array' then return null; end if;
  if (claims->>'exp')::numeric > 253402300799 then return null; end if;
  -- As with staff_owner_proof, malformed or future AMR entries invalidate the
  -- proof. Only Owner management requires step-up within the last five minutes.
  for item in select value from jsonb_array_elements(claims->'amr') loop
    if jsonb_typeof(item->'method') is distinct from 'string' or item->>'method' = ''
      or jsonb_typeof(item->'timestamp') is distinct from 'number'
      or item->>'timestamp' !~ '^[0-9]{1,12}$' then return null; end if;
    stamp := (item->>'timestamp')::numeric;
    if stamp = 0 or stamp > extract(epoch from clock_timestamp()) then return null; end if;
    if item->>'method' = 'totp' then newest := greatest(newest,stamp); end if;
  end loop;
  if newest is null then return null; end if;
  return (with recursive required(id) as (
    select unnest(array['staff','profiles','identity','access','audit'] ||
      case when exists (select from shopthie_private.app_user_roles where user_id = auth.uid() and role_id = 'admin')
        then array['product_catalog'] else array[]::text[] end)
    union select d.depends_on from shopthie_private.app_module_dependencies d join required on required.id = d.module_id
  )
  select jsonb_build_object('subject',r.user_id,'role',r.role_id,'session',s.id,'factor',f.id,
    'grants',jsonb_object_agg(g.scope,g.generation))
  from shopthie_private.app_user_roles r join shopthie_private.app_accounts a using(user_id)
  join shopthie_private.work_grants g using(user_id,role_revision,status_revision)
  join auth.sessions s on s.user_id = r.user_id
  join auth.mfa_factors f on f.id = s.factor_id and f.user_id = s.user_id
  where r.user_id = auth.uid() and g.granted and shopthie_private.staff_native_eligible(r.user_id)
    and not exists (select from required left join shopthie_private.app_modules m using(id) where m.enabled is not true)
    and ((r.role_id = 'customer' and g.scope = 'employment') or (r.role_id = 'admin' and g.scope <> 'employment'
      and exists (select from shopthie_private.staff_entry() e where e.user_id = r.user_id and e.role = 'admin')))
    and (claims->>'exp')::numeric > extract(epoch from clock_timestamp())
    and claims->>'session_id' = s.id::text and s.aal = 'aal2' and f.factor_type = 'totp' and f.status = 'verified'
    and (s.not_after is null or s.not_after > clock_timestamp()) and s.created_at <= clock_timestamp()
    and (s.refreshed_at is null or s.refreshed_at at time zone 'UTC' <= clock_timestamp())
    and newest >= floor(extract(epoch from s.created_at))
  group by r.user_id,r.role_id,s.id,f.id);
end;
$$;
create function public.shopthie_work_access() returns jsonb
language sql volatile security invoker set search_path = '' as $$ select shopthie_private.work_access(); $$;

revoke all on function shopthie_private.work_target(text,text), public.shopthie_work_target(text,text),
  shopthie_private.work_change(uuid,text,text,boolean,integer,integer,integer,text),
  public.shopthie_work_change(uuid,text,text,boolean,integer,integer,integer,text),
  shopthie_private.work_access(), public.shopthie_work_access() from public, anon, authenticated, service_role;
grant execute on function shopthie_private.work_target(text,text), public.shopthie_work_target(text,text),
  shopthie_private.work_change(uuid,text,text,boolean,integer,integer,integer,text),
  public.shopthie_work_change(uuid,text,text,boolean,integer,integer,integer,text),
  shopthie_private.work_access(), public.shopthie_work_access() to authenticated;
commit;
