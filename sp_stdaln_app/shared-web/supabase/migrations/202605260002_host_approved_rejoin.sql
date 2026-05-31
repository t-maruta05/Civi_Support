-- Phase S1 extension: recover a lost anonymous browser session by host approval.
-- Apply after 202605260001_create_shared_sessions.sql.

create table public.session_players (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  player_index smallint not null check (player_index between 1 and 4),
  display_name text not null check (btrim(display_name) <> ''),
  created_at timestamptz not null default now(),
  unique (session_id, player_index)
);

alter table public.session_members
  add column player_id uuid references public.session_players (id) on delete cascade,
  add column revoked_at timestamptz;

with ranked_members as (
  select
    members.session_id,
    members.user_id,
    row_number() over (
      partition by members.session_id
      order by case when members.role = 'host' then 0 else 1 end, members.joined_at, members.user_id
    )::smallint as player_index
  from public.session_members as members
),
inserted_players as (
  insert into public.session_players (session_id, player_index, display_name)
  select
    ranked.session_id,
    ranked.player_index,
    'Player ' || ranked.player_index::text
  from ranked_members as ranked
  returning id, session_id, player_index
)
update public.session_members as members
set player_id = players.id
from ranked_members as ranked
join inserted_players as players
  on players.session_id = ranked.session_id
 and players.player_index = ranked.player_index
where members.session_id = ranked.session_id
  and members.user_id = ranked.user_id;

alter table public.session_members
  alter column player_id set not null;

create unique index session_members_one_active_player
  on public.session_members (session_id, player_id)
  where revoked_at is null;

create table public.rejoin_requests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  requesting_user_id uuid not null references auth.users (id) on delete cascade,
  assigned_player_id uuid references public.session_players (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null
);

create unique index rejoin_requests_one_pending_per_user
  on public.rejoin_requests (session_id, requesting_user_id)
  where status = 'pending';

alter table public.session_players enable row level security;
alter table public.rejoin_requests enable row level security;

revoke all on public.session_players from anon, authenticated;
revoke all on public.rejoin_requests from anon, authenticated;
grant select on public.session_players to authenticated;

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
      and members.revoked_at is null
      and sessions.status <> 'ended'
  );
$function$;

create or replace function private.is_session_host(p_session_id uuid)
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
      and members.role = 'host'
      and members.revoked_at is null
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
      and members.revoked_at is null
      and sessions.status <> 'ended'
      and p_topic = 'session:' || members.session_id::text
  );
$function$;

revoke all on function private.is_session_host(uuid) from public, anon, authenticated;
grant execute on function private.is_session_host(uuid) to authenticated;

create policy "members can read players in their sessions"
on public.session_players
for select
to authenticated
using ((select private.is_active_session_member(session_id)));

drop function public.create_shared_session(integer);

create function public.create_shared_session(p_max_members integer)
returns table (
  session_id uuid,
  join_code text,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint,
  player_id uuid,
  player_name text,
  role text,
  is_host boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_join_code text;
  v_session public.sessions%rowtype;
  v_player public.session_players%rowtype;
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

  insert into public.session_players (session_id, player_index, display_name)
  values (v_session.id, 1, 'Player 1')
  returning * into v_player;

  insert into public.session_members (session_id, user_id, player_id, role)
  values (v_session.id, v_user_id, v_player.id, 'host');

  return query
  select
    v_session.id,
    v_join_code,
    'session:' || v_session.id::text,
    v_session.max_members,
    v_session.join_deadline,
    v_session.state_json,
    v_session.revision,
    v_player.id,
    v_player.display_name,
    'host'::text,
    true;
end;
$function$;

drop function public.join_shared_session(text);

create function public.join_shared_session(p_join_code text)
returns table (
  session_id uuid,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint,
  player_id uuid,
  player_name text,
  role text,
  is_host boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_session public.sessions%rowtype;
  v_member public.session_members%rowtype;
  v_player public.session_players%rowtype;
  v_player_count integer;
  v_player_index smallint;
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

  select *
  into v_member
  from public.session_members as members
  where members.session_id = v_session.id
    and members.user_id = v_user_id
    and members.revoked_at is null;

  if found then
    select * into v_player
    from public.session_players as players
    where players.id = v_member.player_id;
  else
    if exists (
      select 1
      from public.session_members as members
      where members.session_id = v_session.id
        and members.user_id = v_user_id
        and members.revoked_at is not null
    ) then
      raise exception 'Access was transferred. Request host approval to rejoin.';
    end if;

    select count(*)
    into v_player_count
    from public.session_players as players
    where players.session_id = v_session.id;

    if v_session.status <> 'active'
      or now() >= v_session.join_deadline
      or v_player_count >= v_session.max_members then
      raise exception 'New participation is closed. Request host approval to rejoin.';
    end if;

    select (coalesce(max(players.player_index), 0) + 1)::smallint
    into v_player_index
    from public.session_players as players
    where players.session_id = v_session.id;

    insert into public.session_players (session_id, player_index, display_name)
    values (v_session.id, v_player_index, 'Player ' || v_player_index::text)
    returning * into v_player;

    insert into public.session_members (session_id, user_id, player_id, role)
    values (v_session.id, v_user_id, v_player.id, 'guest');
  end if;

  return query
  select
    v_session.id,
    'session:' || v_session.id::text,
    v_session.max_members,
    v_session.join_deadline,
    v_session.state_json,
    v_session.revision,
    v_player.id,
    v_player.display_name,
    case when v_session.host_user_id = v_user_id then 'host' else 'guest' end,
    v_session.host_user_id = v_user_id;
end;
$function$;

create function public.request_rejoin(p_join_code text)
returns table (
  request_id uuid,
  request_status text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_session public.sessions%rowtype;
  v_request public.rejoin_requests%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication is required.';
  end if;

  if p_join_code is null or p_join_code !~ '^[0-9]{8}$' then
    raise exception 'Unable to request rejoin.';
  end if;

  select *
  into v_session
  from public.sessions as sessions
  where sessions.join_code_hash = private.hash_join_code(p_join_code)
    and sessions.status <> 'ended';

  if not found then
    raise exception 'Unable to request rejoin.';
  end if;

  if private.is_active_session_member(v_session.id) then
    raise exception 'This browser is already participating.';
  end if;

  select *
  into v_request
  from public.rejoin_requests as requests
  where requests.session_id = v_session.id
    and requests.requesting_user_id = v_user_id
    and requests.status = 'pending';

  if not found then
    insert into public.rejoin_requests (session_id, requesting_user_id)
    values (v_session.id, v_user_id)
    returning * into v_request;
  end if;

  return query select v_request.id, v_request.status;
end;
$function$;

create function public.check_rejoin_request(p_request_id uuid)
returns table (
  request_status text,
  session_id uuid,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint,
  player_id uuid,
  player_name text,
  role text,
  is_host boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_request public.rejoin_requests%rowtype;
begin
  select *
  into v_request
  from public.rejoin_requests as requests
  where requests.id = p_request_id
    and requests.requesting_user_id = v_user_id;

  if not found then
    raise exception 'Rejoin request was not found.';
  end if;

  if v_request.status <> 'approved' then
    return query
    select v_request.status, null::uuid, null::text, null::smallint,
      null::timestamptz, null::jsonb, null::bigint, null::uuid,
      null::text, null::text, false;
    return;
  end if;

  return query
  select
    v_request.status,
    sessions.id,
    'session:' || sessions.id::text,
    sessions.max_members,
    sessions.join_deadline,
    sessions.state_json,
    sessions.revision,
    players.id,
    players.display_name,
    'guest'::text,
    false
  from public.sessions as sessions
  join public.session_members as members
    on members.session_id = sessions.id
   and members.user_id = v_user_id
   and members.player_id = v_request.assigned_player_id
   and members.revoked_at is null
  join public.session_players as players on players.id = members.player_id
  where sessions.id = v_request.session_id
    and sessions.status <> 'ended';
end;
$function$;

create function public.list_pending_rejoin_requests(p_session_id uuid)
returns table (
  request_id uuid,
  requested_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  return query
  select requests.id, requests.requested_at
  from public.rejoin_requests as requests
  where requests.session_id = p_session_id
    and requests.status = 'pending'
  order by requests.requested_at;
end;
$function$;

create function public.list_replaceable_players(p_session_id uuid)
returns table (
  player_id uuid,
  player_index smallint,
  player_name text
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  return query
  select players.id, players.player_index, players.display_name
  from public.session_players as players
  join public.session_members as members
    on members.session_id = players.session_id
   and members.player_id = players.id
   and members.role = 'guest'
   and members.revoked_at is null
  where players.session_id = p_session_id
  order by players.player_index;
end;
$function$;

create function public.approve_rejoin_request(
  p_session_id uuid,
  p_request_id uuid,
  p_player_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_request public.rejoin_requests%rowtype;
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  select *
  into v_request
  from public.rejoin_requests as requests
  where requests.id = p_request_id
    and requests.session_id = p_session_id
    and requests.status = 'pending'
  for update;

  if not found then
    raise exception 'Pending request was not found.';
  end if;

  if exists (
    select 1
    from public.session_members as members
    where members.session_id = p_session_id
      and members.user_id = v_request.requesting_user_id
      and members.revoked_at is null
  ) then
    raise exception 'Requesting browser is already participating.';
  end if;

  if not exists (
    select 1
    from public.session_members as members
    where members.session_id = p_session_id
      and members.player_id = p_player_id
      and members.role = 'guest'
      and members.revoked_at is null
  ) then
    raise exception 'Only an active guest slot can be reassigned.';
  end if;

  update public.session_members as members
  set revoked_at = now()
  where members.session_id = p_session_id
    and members.player_id = p_player_id
    and members.role = 'guest'
    and members.revoked_at is null;

  insert into public.session_members (
    session_id,
    user_id,
    player_id,
    role,
    joined_at,
    revoked_at
  )
  values (
    p_session_id,
    v_request.requesting_user_id,
    p_player_id,
    'guest',
    now(),
    null
  )
  on conflict (session_id, user_id)
  do update set
    player_id = excluded.player_id,
    role = excluded.role,
    joined_at = excluded.joined_at,
    revoked_at = null;

  update public.rejoin_requests as requests
  set assigned_player_id = p_player_id,
      status = 'approved',
      reviewed_at = now(),
      reviewed_by = v_user_id
  where requests.id = p_request_id;
end;
$function$;

create function public.reject_rejoin_request(
  p_session_id uuid,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  update public.rejoin_requests as requests
  set status = 'rejected',
      reviewed_at = now(),
      reviewed_by = (select auth.uid())
  where requests.id = p_request_id
    and requests.session_id = p_session_id
    and requests.status = 'pending';

  if not found then
    raise exception 'Pending request was not found.';
  end if;
end;
$function$;

revoke all on function public.create_shared_session(integer) from public, anon;
revoke all on function public.join_shared_session(text) from public, anon;
revoke all on function public.request_rejoin(text) from public, anon;
revoke all on function public.check_rejoin_request(uuid) from public, anon;
revoke all on function public.list_pending_rejoin_requests(uuid) from public, anon;
revoke all on function public.list_replaceable_players(uuid) from public, anon;
revoke all on function public.approve_rejoin_request(uuid, uuid, uuid) from public, anon;
revoke all on function public.reject_rejoin_request(uuid, uuid) from public, anon;

grant execute on function public.create_shared_session(integer) to authenticated;
grant execute on function public.join_shared_session(text) to authenticated;
grant execute on function public.request_rejoin(text) to authenticated;
grant execute on function public.check_rejoin_request(uuid) to authenticated;
grant execute on function public.list_pending_rejoin_requests(uuid) to authenticated;
grant execute on function public.list_replaceable_players(uuid) to authenticated;
grant execute on function public.approve_rejoin_request(uuid, uuid, uuid) to authenticated;
grant execute on function public.reject_rejoin_request(uuid, uuid) to authenticated;
