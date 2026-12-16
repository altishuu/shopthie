-- Staff shifts belong to one employment generation. Never grant access on install.
begin;
set local lock_timeout = '1s';

create table shopthie_private.shifts (
  id uuid primary key,
  employee uuid not null,
  generation integer not null check (generation > 0),
  username text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  cancelled boolean not null default false,
  clock_in timestamptz,
  clock_out timestamptz,
  tasks jsonb not null default '[]' check (jsonb_array_length(tasks) <= 32),
  revision integer not null check (revision > 0),
  check (starts_at < ends_at and ends_at - starts_at <= interval '24 hours'),
  check (not cancelled or clock_in is null),
  check (clock_in is null or (clock_in >= starts_at and clock_in < ends_at)),
  check (clock_out is null or (clock_in is not null and clock_in < clock_out))
);
create index shifts_employee on shopthie_private.shifts(employee,starts_at);
create unique index shifts_one_open on shopthie_private.shifts(employee) where clock_in is not null and clock_out is null;
-- The revision log survives account deletion. No provider data, claims or free-form reasons.
create table shopthie_private.shift_audit (
  shift_id uuid references shopthie_private.shifts(id),
  revision integer,
  actor uuid not null,
  operation text not null,
  reason text,
  recorded_at timestamptz not null,
  snapshot jsonb not null,
  primary key(shift_id,revision)
);
alter table shopthie_private.shifts enable row level security;
alter table shopthie_private.shift_audit enable row level security;
revoke all on shopthie_private.shifts, shopthie_private.shift_audit from public,anon,authenticated,service_role;

-- Bind the request to one current session and one grant, not just a role.
create function shopthie_private.shift_proof(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare proof jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' or auth.uid() is null
    or p_session is null or p_generation is null or auth.jwt()->>'is_anonymous' = 'true' then return null; end if;
  if p_generation = 0 then
    proof := shopthie_private.staff_owner_proof(auth.uid()) || jsonb_build_object('role','owner','subject',auth.uid());
  else
    proof := shopthie_private.work_access();
    if proof->'grants'->(case proof->>'role' when 'admin' then 'scheduling' else 'employment' end)
      is distinct from to_jsonb(p_generation) then return null; end if;
  end if;
  if proof->>'session' = p_session::text then return proof; end if;
  return null;
end;
$$;
create function shopthie_private.shift_lock(p_session uuid,p_generation integer) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare actor uuid := auth.uid(); proof jsonb := shopthie_private.shift_proof(p_session,p_generation);
begin
  if proof is null then raise insufficient_privilege using message='shift_denied'; end if;
  if p_generation = 0 then
    perform shopthie_private.staff_lock(actor,null,false);
  else
    lock table shopthie_private.app_modules, shopthie_private.app_module_dependencies,
      shopthie_private.app_permissions, shopthie_private.app_role_permissions in share mode nowait;
    perform from shopthie_private.app_accounts where user_id=actor for share nowait;
    perform from shopthie_private.app_user_roles where user_id=actor for share nowait;
    perform from auth.users where id=actor for share nowait;
    perform from auth.sessions where id=p_session and user_id=actor for share nowait;
    perform from auth.mfa_factors where id=(proof->>'factor')::uuid and user_id=actor for share nowait;
    perform from shopthie_private.work_grants where user_id=actor and scope in ('employment','scheduling') for share nowait;
  end if;
  if shopthie_private.shift_proof(p_session,p_generation) is distinct from proof then
    raise insufficient_privilege using message='shift_denied'; end if;
  return proof;
end;
$$;
create view shopthie_private.shift_people with (security_invoker=true) as
  select g.user_id employee, g.generation, p.username
  from shopthie_private.work_grants g join shopthie_private.app_accounts a using(user_id,status_revision)
    join shopthie_private.app_user_roles r using(user_id,role_revision) join shopthie_private.profiles p using(user_id)
  where g.scope='employment' and g.granted and r.role_id='customer' and p.username is not null
    and shopthie_private.staff_native_eligible(g.user_id)
    and exists(select from auth.mfa_factors f where f.user_id=g.user_id and f.status='verified' and f.factor_type='totp');
revoke all on shopthie_private.shift_people from public,anon,authenticated,service_role;

-- Pad a UTC week by a day at each boundary for local calendar dates. Keep an
-- open punch reachable even if the employee returns after the end of the week.
create function shopthie_private.shift_week(p_session uuid,p_generation integer,p_day date) returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout='1s' set timezone='UTC' as $$
declare proof jsonb := shopthie_private.shift_lock(p_session,p_generation);
  manage boolean := proof->>'role' in ('owner','admin'); result jsonb;
begin
  if p_day is null or p_day not between date '1999-01-01' and date '2101-12-31' then
    raise invalid_parameter_value using message='shift_invalid'; end if;
  select jsonb_build_object('people',case when manage then coalesce((select jsonb_agg(to_jsonb(p) order by p.username)
    from shopthie_private.shift_people p),'[]'::jsonb) else '[]'::jsonb end,
    'shifts',coalesce(jsonb_agg(jsonb_build_object('id',s.id,'revision',s.revision,'start',s.starts_at,'end',s.ends_at,
      'cancelled',s.cancelled,'clock_in',s.clock_in,'clock_out',s.clock_out,'tasks',s.tasks) ||
      case when manage then jsonb_build_object('username',s.username,'employee',s.employee,'generation',s.generation)
        else '{}'::jsonb end order by s.starts_at,s.id),'[]'::jsonb)) into result
    from shopthie_private.shifts s where (case when manage then s.employee<>auth.uid()
      else s.employee=auth.uid() and s.generation=p_generation end)
      and ((s.starts_at < p_day+8 and s.ends_at > p_day-1) or (s.clock_in is not null and s.clock_out is null));
  if shopthie_private.shift_proof(p_session,p_generation) is distinct from proof then
    raise insufficient_privilege using message='shift_denied'; end if;
  return result;
end;
$$;
create function public.shopthie_shift_week(p_session uuid,p_generation integer,p_day date) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.shift_week(p_session,p_generation,p_day);
$$;

create function shopthie_private.shift_change(p_session uuid,p_generation integer,p_command jsonb) returns text
language plpgsql volatile security definer set search_path = '' set lock_timeout='1s' set timezone='UTC' as $$
declare
  proof jsonb := shopthie_private.shift_lock(p_session,p_generation);
  manage boolean := proof->>'role' in ('owner','admin');
  op text := p_command->>'op';
  worker uuid;
  old_shift shopthie_private.shifts;
  fields text[];
  title text;
  task integer;
  moment timestamptz;
  first_at timestamptz;
  last_at timestamptz;
  expected shopthie_private.shifts;
  event shopthie_private.shift_audit;
  stamp constant text := '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]Z$';
begin
  if jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>4096
    or op is null or op not in ('create','edit','cancel','assign','correct','in','out','complete') then return 'invalid'; end if;
  if manage <> (op in ('create','edit','cancel','assign','correct')) then
    raise insufficient_privilege using message='shift_denied'; end if;
  fields := case when op='create' then array['op','employee','generation','username','request'] else array['op','id','revision'] end;
  if op in ('create','edit','correct') then fields := fields || array['start','end']; end if;
  if op='correct' then fields := fields || array['employee','username','generation','reason']; end if;
  if op='assign' then fields := array_append(fields,'title'); end if;
  if op='complete' then fields := array_append(fields,'task'); end if;
  if not (p_command ?& fields) or p_command-fields <> '{}'::jsonb then return 'invalid'; end if;
  if op='create' then
    if jsonb_typeof(p_command->'username') <> 'string' or jsonb_typeof(p_command->'generation') <> 'number' then return 'invalid'; end if;
    worker := (p_command->>'employee')::uuid;
    if not exists(select from shopthie_private.shift_people where employee=worker) then return 'stale'; end if;
  else
    -- A later promotion must not allow an employee to correct their own attendance.
    select * into old_shift from shopthie_private.shifts where id=(p_command->>'id')::uuid
      and (case when manage then employee<>auth.uid() else employee=auth.uid() and generation=p_generation end);
    if not found or to_jsonb(old_shift.revision) <> p_command->'revision' then return 'stale'; end if;
    if jsonb_typeof(p_command->'employee') <> 'string'
      or jsonb_typeof(p_command->'username') <> 'string'
      or jsonb_typeof(p_command->'generation') <> 'number'
      or p_command->>'employee' <> old_shift.employee::text
      or p_command->>'generation' <> old_shift.generation::text then return 'stale'; end if;
    worker := old_shift.employee;
  end if;
  -- Serialize all writes for one employee, including across employment generations.
  perform from shopthie_private.app_accounts where user_id=worker for update nowait;
  if not found then
    if op not in ('cancel','correct') then return 'stale'; end if;
    -- Historical corrections still serialize after account deletion.
    perform from shopthie_private.shifts where employee=worker order by id for update nowait;
  end if;
  perform from shopthie_private.app_user_roles where user_id=worker for share nowait;
  perform from shopthie_private.profiles where user_id=worker for share nowait;
  perform from auth.users where id=worker for share nowait;
  perform from auth.mfa_factors where user_id=worker and factor_type='totp' and status='verified' for share nowait;
  perform from shopthie_private.work_grants where user_id=worker and scope='employment' for share nowait;
  if op='create' then
    select p.username,p.generation into expected.username,expected.generation from shopthie_private.shift_people p
      where p.employee=worker and p.username collate "C"=p_command->>'username' and to_jsonb(p.generation)=p_command->'generation';
    if not found then return 'stale'; end if;
    -- The request UUID remains consumed after edits and cancellation.
    expected.id := (p_command->>'request')::uuid;
    if expected.id is null then return 'invalid'; end if;
    if exists(select from shopthie_private.shifts where id=expected.id) then return 'stale'; end if;
    expected.employee := worker; expected.cancelled := false;
    expected.tasks := '[]'; expected.revision := 1;
  else
    select * into expected from shopthie_private.shifts where id=old_shift.id for update nowait;
    if expected is distinct from old_shift then return 'stale'; end if;
    if expected.cancelled then return 'closed'; end if;
    if op not in ('cancel','correct') and not exists(select from shopthie_private.shift_people
        where employee=worker and generation=expected.generation) then return 'stale'; end if;
    if op='correct' then
      -- A correction must confirm the identity currently displayed to the operator.
      -- Deleted or retired employment remains correctable by an authorized manager,
      -- but an active rename/reuse must not silently change the audit target.
      if exists(select from shopthie_private.shift_people
        where employee=worker and generation=expected.generation) then
        if not exists(select from shopthie_private.shift_people
          where employee=worker and generation=expected.generation
            and username collate "C"=p_command->>'username') then return 'stale'; end if;
        expected.username := p_command->>'username';
      elsif p_command->>'username' collate "C" is distinct from expected.username collate "C" then
        return 'stale';
      end if;
    end if;
    expected.revision := expected.revision+1;
  end if;
  moment := clock_timestamp();
  if op in ('create','edit','correct') then
    if (p_command->>'start' collate "C" ~ stamp) is not true or (p_command->>'end' collate "C" ~ stamp) is not true then return 'invalid'; end if;
    first_at := (p_command->>'start')::timestamptz;
    last_at := (p_command->>'end')::timestamptz;
    if first_at >= last_at then return 'invalid'; end if;
  end if;
  if op in ('create','edit','cancel') and expected.clock_in is not null then return 'closed'; end if;
  case op
    when 'create','edit' then
      if last_at-first_at > interval '24 hours' then return 'invalid'; end if;
      if exists(select from shopthie_private.shifts where employee=worker and id<>expected.id and not cancelled
        and starts_at < last_at and ends_at > first_at) then return 'overlap'; end if;
      expected.starts_at := first_at; expected.ends_at := last_at;
    when 'cancel' then expected.cancelled := true;
    when 'assign' then
      if expected.clock_out is not null then return 'closed'; end if;
      -- Do not depend on database locale for non-breaking / Unicode spaces.
      title := btrim(regexp_replace(p_command->>'title',
        U&'[ \00a0\1680\2000-\200b\2028\2029\202f\205f\3000\feff]+', ' ', 'g'));
      if jsonb_typeof(p_command->'title') <> 'string' or char_length(title) not between 1 and 120
        or p_command->>'title' ~ U&'[\0001-\001f\007f-\009f]' or jsonb_array_length(expected.tasks)>=32 then return 'invalid'; end if;
      if exists(select from jsonb_array_elements(expected.tasks) t where lower(t->>'title')=lower(title)) then return 'duplicate'; end if;
      expected.tasks := expected.tasks || jsonb_build_object('title',title,'done',null);
    when 'complete' then
      if jsonb_typeof(p_command->'task') <> 'number' or p_command->>'task' !~ '^[0-9]{1,2}$' then return 'invalid'; end if;
      task := (p_command->>'task')::integer;
      if task >= jsonb_array_length(expected.tasks) then return 'invalid'; end if;
      if expected.clock_in is null or expected.clock_out is not null or expected.tasks->task->>'done' is not null then return 'closed'; end if;
      expected.tasks := jsonb_set(expected.tasks,array[task::text,'done'],to_jsonb(moment));
    when 'in' then
      if expected.clock_in is not null or moment<expected.starts_at or moment>=expected.ends_at then return 'closed'; end if;
      expected.clock_in := moment;
    when 'out' then
      if expected.clock_in is null or expected.clock_out is not null or moment<=expected.clock_in then return 'closed'; end if;
      expected.clock_out := moment;
    when 'correct' then
      if (p_command->>'reason' in ('missed_punch','wrong_time')) is not true or first_at<expected.starts_at
        or first_at>=expected.ends_at or last_at>moment then return 'invalid'; end if;
      expected.clock_in := first_at; expected.clock_out := last_at;
  end case;
  if op in ('in','correct') and exists(select from shopthie_private.shifts where employee=worker and id<>expected.id
    and clock_in is not null and (clock_out is null or clock_out>expected.clock_in)
    and (expected.clock_out is null or clock_in<expected.clock_out)) then return 'attendance_overlap'; end if;
  if op='create' then
    insert into shopthie_private.shifts values(expected.*);
  else
    update shopthie_private.shifts set starts_at=expected.starts_at,ends_at=expected.ends_at,cancelled=expected.cancelled,
      username=expected.username,clock_in=expected.clock_in,clock_out=expected.clock_out,tasks=expected.tasks,revision=expected.revision where id=expected.id;
  end if;
  event := row(expected.id,expected.revision,auth.uid(),op,p_command->>'reason',moment,to_jsonb(expected));
  insert into shopthie_private.shift_audit values(event.*);
  if not exists(select from shopthie_private.shifts s where s is not distinct from expected)
    or not exists(select from shopthie_private.shift_audit a where a is not distinct from event)
    or (op not in ('cancel','correct') and not exists(select from shopthie_private.shift_people where employee=worker and generation=expected.generation))
    or shopthie_private.shift_proof(p_session,p_generation) is distinct from proof then raise exception 'shift_unconfirmed'; end if;
  return 'saved';
exception when invalid_text_representation or datetime_field_overflow then return 'invalid';
end;
$$;
create function public.shopthie_shift_change(p_session uuid,p_generation integer,p_command jsonb) returns text
language sql volatile security invoker set search_path = '' as $$
  select shopthie_private.shift_change(p_session,p_generation,p_command);
$$;
revoke all on function shopthie_private.shift_proof(uuid,integer),shopthie_private.shift_lock(uuid,integer),
  shopthie_private.shift_week(uuid,integer,date),public.shopthie_shift_week(uuid,integer,date),
  shopthie_private.shift_change(uuid,integer,jsonb),public.shopthie_shift_change(uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function shopthie_private.shift_week(uuid,integer,date),public.shopthie_shift_week(uuid,integer,date),
  shopthie_private.shift_change(uuid,integer,jsonb),public.shopthie_shift_change(uuid,integer,jsonb) to authenticated;
commit;
