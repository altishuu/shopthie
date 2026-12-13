-- B8 candidate only. No existing account is marked or backfilled by this migration.
-- Future trusted enrollment must seed the canonical profile and mark the account in
-- the same locked operation, before confirmation. Auth user metadata is not authority.
begin;

alter table shopthie_private.app_accounts
  add column b8_username_immutable boolean not null default false;

create or replace function shopthie_private.profile_save(p_username text, p_phone text, p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  immutable_username boolean;
  saved shopthie_private.profiles%rowtype;
begin
  if not shopthie_private.has_permission('profile.update_own') then
    raise exception using errcode = '42501', message = 'profile_denied';
  end if;

  -- Serialize first saves, edits and any trusted enrollment for this account.
  select b8_username_immutable into immutable_username
    from shopthie_private.app_accounts where user_id = actor_id for update;
  if not found or not shopthie_private.has_permission('profile.update_own') then
    raise exception using errcode = '42501', message = 'profile_denied';
  end if;

  if p_revision is null or p_revision < 0 then
    raise exception using errcode = '22023', message = 'profile_invalid_revision';
  end if;
  if p_username is null or p_username collate "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$' then
    raise exception using errcode = '22023', message = 'profile_invalid_username';
  end if;
  if p_phone is not null and p_phone collate "C" !~ '^[+][1-9][0-9]{1,14}$' then
    raise exception using errcode = '22023', message = 'profile_invalid_phone';
  end if;

  select * into saved from shopthie_private.profiles where user_id = actor_id;
  -- A marked account must already have a canonical reserved username. Fail closed on
  -- incomplete provisioning; even later role changes do not grant username editing.
  if immutable_username and (
    saved.user_id is null or saved.username collate "C" !~ '^[a-z0-9][a-z0-9_-]{2,29}$'
    or p_username collate "C" <> saved.username collate "C"
  ) then
    raise exception using errcode = 'P0001', message = 'profile_username_immutable';
  end if;
  if found then
    if p_revision is distinct from saved.revision then
      raise exception using errcode = 'P0001', message = 'profile_conflict';
    end if;
    update shopthie_private.profiles
    set username = p_username, phone = p_phone, revision = revision + 1, updated_at = pg_catalog.clock_timestamp()
    where user_id = actor_id returning * into saved;
  else
    if p_revision is distinct from 0 then
      raise exception using errcode = 'P0001', message = 'profile_conflict';
    end if;
    insert into shopthie_private.profiles (user_id, username, phone)
    values (actor_id, p_username, p_phone) returning * into saved;
  end if;
  return pg_catalog.jsonb_build_object('username', saved.username, 'phone', saved.phone, 'revision', saved.revision);
end;
$$;
revoke all on function shopthie_private.profile_save(text, text, integer) from public, anon, authenticated;
grant execute on function shopthie_private.profile_save(text, text, integer) to authenticated;

commit;
