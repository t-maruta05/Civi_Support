-- Phase S1: minimal shared-session data model and private Broadcast authorization.
-- Apply this migration from the Supabase SQL Editor before testing session sync.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  host_user_id uuid not null references auth.users (id) on delete cascade,
  join_code_hash text not null unique,
  max_members smallint not null check (max_members between 1 and 4),
  join_deadline timestamptz not null,
  state_json jsonb not null default '{"sync_counter": 0}'::jsonb,
  revision bigint not null default 0 check (revision >= 0),
  status text not null default 'active' check (status in ('waiting', 'active', 'ended')),
  created_at timestamptz not null default now()
);

create table public.session_members (
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('host', 'guest')),
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

create unique index session_members_one_host
  on public.session_members (session_id)
  where role = 'host';

create index session_members_user_id_idx
  on public.session_members (user_id);

alter table public.sessions enable row level security;
alter table public.session_members enable row level security;

revoke all on public.sessions from anon, authenticated;
revoke all on public.session_members from anon, authenticated;
grant select on public.sessions to authenticated;
grant select on public.session_members to authenticated;

create or replace function private.hash_join_code(p_join_code text)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select encode(extensions.digest(convert_to(p_join_code, 'UTF8'), 'sha256'), 'hex');
$function$;

create or replace function private.is_active_session_member(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.session_members as members
    join public.sessions as sessions on sessions.id = members.session_id
    where members.session_id = p_session_id
      and members.user_id = (select auth.uid())
      and sessions.status <> 'ended'
  );
$function$;

create or replace function private.can_access_session_topic(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.session_members as members
    join public.sessions as sessions on sessions.id = members.session_id
    where members.user_id = (select auth.uid())
      and sessions.status <> 'ended'
      and p_topic = 'session:' || members.session_id::text
  );
$function$;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active_session_member(uuid) to authenticated;
grant execute on function private.can_access_session_topic(text) to authenticated;

create policy "members can read their sessions"
on public.sessions
for select
to authenticated
using ((select private.is_active_session_member(id)));

create policy "members can read participants in their sessions"
on public.session_members
for select
to authenticated
using ((select private.is_active_session_member(session_id)));

create policy "session members can receive private broadcasts"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and (select private.can_access_session_topic(realtime.topic()))
);

-- Clients intentionally receive no INSERT policy on realtime.messages.
-- Accepted state changes are RPC calls; only database code emits Broadcast events.

create or replace function public.create_shared_session(p_max_members integer)
returns table (
  session_id uuid,
  join_code text,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_join_code text;
  v_session public.sessions%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication is required.';
  end if;

  if p_max_members is null or p_max_members < 1 or p_max_members > 4 then
    raise exception 'Player count must be between 1 and 4.';
  end if;

  loop
    select string_agg(
      (get_byte(extensions.gen_random_bytes(1), 0) % 10)::text,
      '' order by digit
    )
    into v_join_code
    from generate_series(1, 8) as digits(digit);

    begin
      insert into public.sessions (
        host_user_id,
        join_code_hash,
        max_members,
        join_deadline,
        state_json,
        status
      )
      values (
        v_user_id,
        private.hash_join_code(v_join_code),
        p_max_members,
        now() + interval '3 minutes',
        '{"sync_counter": 0}'::jsonb,
        'active'
      )
      returning * into v_session;

      exit;
    exception
      when unique_violation then
        null;
    end;
  end loop;

  insert into public.session_members (session_id, user_id, role)
  values (v_session.id, v_user_id, 'host');

  return query
  select
    v_session.id,
    v_join_code,
    'session:' || v_session.id::text,
    v_session.max_members,
    v_session.join_deadline,
    v_session.state_json,
    v_session.revision;
end;
$function$;

create or replace function public.join_shared_session(p_join_code text)
returns table (
  session_id uuid,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_session public.sessions%rowtype;
  v_member_exists boolean;
  v_member_count integer;
begin
  if v_user_id is null then
    raise exception 'Authentication is required.';
  end if;

  if p_join_code is null or p_join_code !~ '^[0-9]{8}$' then
    raise exception 'Unable to join this session.';
  end if;

  select *
  into v_session
  from public.sessions as sessions
  where sessions.join_code_hash = private.hash_join_code(p_join_code)
    and sessions.status <> 'ended'
  for update;

  if not found then
    raise exception 'Unable to join this session.';
  end if;

  select exists (
    select 1
    from public.session_members as members
    where members.session_id = v_session.id
      and members.user_id = v_user_id
  )
  into v_member_exists;

  if not v_member_exists then
    select count(*)
    into v_member_count
    from public.session_members as members
    where members.session_id = v_session.id;

    if v_session.status <> 'active'
      or now() >= v_session.join_deadline
      or v_member_count >= v_session.max_members then
      raise exception 'Unable to join this session.';
    end if;

    insert into public.session_members (session_id, user_id, role)
    values (v_session.id, v_user_id, 'guest');
  end if;

  return query
  select
    v_session.id,
    'session:' || v_session.id::text,
    v_session.max_members,
    v_session.join_deadline,
    v_session.state_json,
    v_session.revision;
end;
$function$;

create or replace function public.adjust_sync_counter(
  p_session_id uuid,
  p_delta integer
)
returns table (
  session_id uuid,
  state_json jsonb,
  revision bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_session public.sessions%rowtype;
  v_value integer;
begin
  if (select auth.uid()) is null
    or not private.is_active_session_member(p_session_id) then
    raise exception 'Session access is not permitted.';
  end if;

  if p_delta not in (-1, 1) then
    raise exception 'Counter delta is not permitted.';
  end if;

  select *
  into v_session
  from public.sessions as sessions
  where sessions.id = p_session_id
    and sessions.status = 'active'
  for update;

  if not found then
    raise exception 'Session is not active.';
  end if;

  v_value := greatest(
    0,
    coalesce((v_session.state_json ->> 'sync_counter')::integer, 0) + p_delta
  );

  if v_value = coalesce((v_session.state_json ->> 'sync_counter')::integer, 0) then
    return query
    select v_session.id, v_session.state_json, v_session.revision;
    return;
  end if;

  update public.sessions as sessions
  set state_json = jsonb_set(
        sessions.state_json,
        '{sync_counter}',
        to_jsonb(v_value),
        true
      ),
      revision = sessions.revision + 1
  where sessions.id = v_session.id
  returning * into v_session;

  perform realtime.send(
    jsonb_build_object(
      'session_id', v_session.id,
      'state_json', v_session.state_json,
      'revision', v_session.revision
    ),
    'state_changed',
    'session:' || v_session.id::text,
    true
  );

  return query
  select v_session.id, v_session.state_json, v_session.revision;
end;
$function$;

revoke all on function public.create_shared_session(integer) from public, anon;
revoke all on function public.join_shared_session(text) from public, anon;
revoke all on function public.adjust_sync_counter(uuid, integer) from public, anon;

grant execute on function public.create_shared_session(integer) to authenticated;
grant execute on function public.join_shared_session(text) to authenticated;
grant execute on function public.adjust_sync_counter(uuid, integer) to authenticated;
