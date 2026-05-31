-- Phase S1 correction: separate connected devices from Civilization players.
-- Apply after 202605260002_host_approved_rejoin.sql.
-- The legacy session_players/player_id pair is retained only to migrate existing rows safely.

alter table public.sessions
  add column game_player_count smallint check (game_player_count between 1 and 4),
  drop constraint sessions_max_members_check,
  add constraint sessions_max_members_check check (max_members between 1 and 8);

alter table public.session_players
  drop constraint session_players_player_index_check,
  add constraint session_players_player_index_check check (player_index between 1 and 8);

alter table public.session_members
  add column display_name text,
  add column member_index smallint;

with ranked as (
  select
    members.session_id,
    members.user_id,
    row_number() over (
      partition by members.session_id
      order by case when members.role = 'host' then 0 else 1 end, members.joined_at, members.user_id
    )::smallint as member_index,
    members.role
  from public.session_members as members
)
update public.session_members as members
set member_index = ranked.member_index,
    display_name = case
      when ranked.role = 'host' then 'Host'
      else 'Guest ' || (ranked.member_index - 1)::text
    end
from ranked
where members.session_id = ranked.session_id
  and members.user_id = ranked.user_id;

alter table public.session_members
  alter column display_name set not null,
  add constraint session_members_display_name_check check (
    char_length(btrim(display_name)) between 1 and 40
  ),
  alter column member_index set not null,
  add constraint session_members_member_index_check check (
    member_index between 1 and 8
  );

create unique index session_members_one_active_index
  on public.session_members (session_id, member_index)
  where revoked_at is null;

alter table public.rejoin_requests
  add column requested_display_name text,
  add column replaced_user_id uuid references auth.users (id) on delete set null,
  add constraint rejoin_requests_requested_display_name_check check (
    requested_display_name is null
    or char_length(btrim(requested_display_name)) between 1 and 40
  );

drop policy if exists "members can read participants in their sessions"
  on public.session_members;
drop policy if exists "members can read players in their sessions"
  on public.session_players;
revoke select on public.session_members from authenticated;
revoke select on public.session_players from authenticated;

create or replace function private.normalize_member_name(
  p_name text,
  p_fallback text
)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_name is null or btrim(p_name) = '' then p_fallback
    when char_length(btrim(p_name)) > 40 then left(btrim(p_name), 40)
    else btrim(p_name)
  end;
$function$;

revoke all on function public.create_shared_session(integer) from authenticated;
revoke all on function public.join_shared_session(text) from authenticated;
revoke all on function public.request_rejoin(text) from authenticated;
revoke all on function public.list_replaceable_players(uuid) from authenticated;
revoke all on function public.approve_rejoin_request(uuid, uuid, uuid) from authenticated;

create function public.create_shared_session(
  p_host_name text,
  p_max_members integer
)
returns table (
  session_id uuid,
  join_code text,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint,
  member_name text,
  role text,
  is_host boolean,
  session_status text,
  game_player_count smallint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_join_code text;
  v_session public.sessions%rowtype;
  v_legacy_slot public.session_players%rowtype;
  v_host_name text := private.normalize_member_name(p_host_name, 'Host');
begin
  if v_user_id is null then
    raise exception 'Authentication is required.';
  end if;

  if p_max_members is null or p_max_members < 1 or p_max_members > 8 then
    raise exception 'Device limit must be between 1 and 8.';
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
        '{"sync_counter": 0, "game_started": false}'::jsonb,
        'waiting'
      )
      returning * into v_session;

      exit;
    exception
      when unique_violation then
        null;
    end;
  end loop;

  -- Legacy linkage retained until the earlier player-slot migration can be removed.
  insert into public.session_players (session_id, player_index, display_name)
  values (v_session.id, 1, v_host_name)
  returning * into v_legacy_slot;

  insert into public.session_members (
    session_id,
    user_id,
    player_id,
    role,
    display_name,
    member_index
  )
  values (
    v_session.id,
    v_user_id,
    v_legacy_slot.id,
    'host',
    v_host_name,
    1
  );

  return query
  select
    v_session.id,
    v_join_code,
    'session:' || v_session.id::text,
    v_session.max_members,
    v_session.join_deadline,
    v_session.state_json,
    v_session.revision,
    v_host_name,
    'host'::text,
    true,
    v_session.status,
    v_session.game_player_count;
end;
$function$;

create function public.join_shared_session(
  p_join_code text,
  p_member_name text
)
returns table (
  session_id uuid,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint,
  member_name text,
  role text,
  is_host boolean,
  session_status text,
  game_player_count smallint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_session public.sessions%rowtype;
  v_member public.session_members%rowtype;
  v_legacy_slot public.session_players%rowtype;
  v_active_count integer;
  v_next_index smallint;
  v_member_name text;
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

  if not found then
    if exists (
      select 1
      from public.session_members as members
      where members.session_id = v_session.id
        and members.user_id = v_user_id
        and members.revoked_at is not null
    ) then
      raise exception 'Access was transferred. Request host approval to rejoin.';
    end if;

    select count(*), (coalesce(max(members.member_index), 0) + 1)::smallint
    into v_active_count, v_next_index
    from public.session_members as members
    where members.session_id = v_session.id
      and members.revoked_at is null;

    if v_session.status <> 'waiting'
      or now() >= v_session.join_deadline
      or v_active_count >= v_session.max_members then
      raise exception 'New participation is closed. Request host approval to rejoin.';
    end if;

    v_member_name := private.normalize_member_name(
      p_member_name,
      'Guest ' || (v_next_index - 1)::text
    );

    insert into public.session_players (session_id, player_index, display_name)
    values (v_session.id, v_next_index, v_member_name)
    returning * into v_legacy_slot;

    insert into public.session_members (
      session_id,
      user_id,
      player_id,
      role,
      display_name,
      member_index
    )
    values (
      v_session.id,
      v_user_id,
      v_legacy_slot.id,
      'guest',
      v_member_name,
      v_next_index
    )
    returning * into v_member;
  end if;

  return query
  select
    v_session.id,
    'session:' || v_session.id::text,
    v_session.max_members,
    v_session.join_deadline,
    v_session.state_json,
    v_session.revision,
    v_member.display_name,
    v_member.role,
    v_member.role = 'host',
    v_session.status,
    v_session.game_player_count;
end;
$function$;

create function public.list_session_members(p_session_id uuid)
returns table (
  member_user_id uuid,
  member_name text,
  member_role text,
  member_index smallint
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
  select members.user_id, members.display_name, members.role, members.member_index
  from public.session_members as members
  where members.session_id = p_session_id
    and members.revoked_at is null
  order by members.member_index;
end;
$function$;

create function public.start_shared_game(
  p_session_id uuid,
  p_game_player_count integer
)
returns table (
  session_id uuid,
  state_json jsonb,
  revision bigint,
  session_status text,
  game_player_count smallint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_session public.sessions%rowtype;
  v_players jsonb;
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  if p_game_player_count is null
    or p_game_player_count < 1
    or p_game_player_count > 4 then
    raise exception 'Game player count must be between 1 and 4.';
  end if;

  select jsonb_agg(
    jsonb_build_object('id', 'player-' || player_index, 'name', 'Player ' || player_index)
    order by player_index
  )
  into v_players
  from generate_series(1, p_game_player_count) as sequence(player_index);

  update public.sessions as sessions
  set game_player_count = p_game_player_count,
      state_json = jsonb_build_object(
        'sync_counter', 0,
        'game_started', true,
        'players', v_players
      ),
      revision = sessions.revision + 1,
      status = 'active'
  where sessions.id = p_session_id
    and sessions.status = 'waiting'
  returning * into v_session;

  if not found then
    raise exception 'This session cannot be started.';
  end if;

  perform realtime.send(
    jsonb_build_object(
      'session_id', v_session.id,
      'state_json', v_session.state_json,
      'revision', v_session.revision,
      'session_status', v_session.status,
      'game_player_count', v_session.game_player_count
    ),
    'state_changed',
    'session:' || v_session.id::text,
    true
  );

  return query
  select
    v_session.id,
    v_session.state_json,
    v_session.revision,
    v_session.status,
    v_session.game_player_count;
end;
$function$;

create function public.request_rejoin(
  p_join_code text,
  p_member_name text
)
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
  v_requested_name text := private.normalize_member_name(p_member_name, 'Replacement device');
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
    insert into public.rejoin_requests (
      session_id,
      requesting_user_id,
      requested_display_name
    )
    values (
      v_session.id,
      v_user_id,
      v_requested_name
    )
    returning * into v_request;
  end if;

  return query select v_request.id, v_request.status;
end;
$function$;

create function public.list_pending_rejoin_member_requests(p_session_id uuid)
returns table (
  request_id uuid,
  requested_name text,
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
  select requests.id, requests.requested_display_name, requests.requested_at
  from public.rejoin_requests as requests
  where requests.session_id = p_session_id
    and requests.status = 'pending'
  order by requests.requested_at;
end;
$function$;

create function public.list_replaceable_members(p_session_id uuid)
returns table (
  member_user_id uuid,
  member_name text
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
  select members.user_id, members.display_name
  from public.session_members as members
  where members.session_id = p_session_id
    and members.role = 'guest'
    and members.revoked_at is null
  order by members.member_index;
end;
$function$;

create function public.approve_member_rejoin_request(
  p_session_id uuid,
  p_request_id uuid,
  p_replaced_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_request public.rejoin_requests%rowtype;
  v_previous_member public.session_members%rowtype;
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

  select *
  into v_previous_member
  from public.session_members as members
  where members.session_id = p_session_id
    and members.user_id = p_replaced_user_id
    and members.role = 'guest'
    and members.revoked_at is null
  for update;

  if not found then
    raise exception 'Only an active guest device can be replaced.';
  end if;

  update public.session_members as members
  set revoked_at = now()
  where members.session_id = p_session_id
    and members.user_id = p_replaced_user_id
    and members.revoked_at is null;

  insert into public.session_members (
    session_id,
    user_id,
    player_id,
    role,
    joined_at,
    revoked_at,
    display_name,
    member_index
  )
  values (
    p_session_id,
    v_request.requesting_user_id,
    v_previous_member.player_id,
    'guest',
    now(),
    null,
    v_previous_member.display_name,
    v_previous_member.member_index
  )
  on conflict (session_id, user_id)
  do update set
    player_id = excluded.player_id,
    role = excluded.role,
    joined_at = excluded.joined_at,
    revoked_at = null,
    display_name = excluded.display_name,
    member_index = excluded.member_index;

  update public.rejoin_requests as requests
  set replaced_user_id = p_replaced_user_id,
      status = 'approved',
      reviewed_at = now(),
      reviewed_by = v_user_id
  where requests.id = p_request_id;
end;
$function$;

drop function public.check_rejoin_request(uuid);

create function public.check_rejoin_request(p_request_id uuid)
returns table (
  request_status text,
  session_id uuid,
  channel_topic text,
  max_members smallint,
  join_deadline timestamptz,
  state_json jsonb,
  revision bigint,
  member_name text,
  role text,
  is_host boolean,
  session_status text,
  game_player_count smallint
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
      null::timestamptz, null::jsonb, null::bigint, null::text,
      null::text, false, null::text, null::smallint;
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
    members.display_name,
    'guest'::text,
    false,
    sessions.status,
    sessions.game_player_count
  from public.sessions as sessions
  join public.session_members as members
    on members.session_id = sessions.id
   and members.user_id = v_user_id
   and members.revoked_at is null
  where sessions.id = v_request.session_id
    and sessions.status <> 'ended';
end;
$function$;

revoke all on function private.normalize_member_name(text, text) from public, anon, authenticated;

revoke all on function public.create_shared_session(text, integer) from public, anon;
revoke all on function public.join_shared_session(text, text) from public, anon;
revoke all on function public.list_session_members(uuid) from public, anon;
revoke all on function public.start_shared_game(uuid, integer) from public, anon;
revoke all on function public.request_rejoin(text, text) from public, anon;
revoke all on function public.check_rejoin_request(uuid) from public, anon;
revoke all on function public.list_pending_rejoin_member_requests(uuid) from public, anon;
revoke all on function public.list_replaceable_members(uuid) from public, anon;
revoke all on function public.approve_member_rejoin_request(uuid, uuid, uuid) from public, anon;

grant execute on function public.create_shared_session(text, integer) to authenticated;
grant execute on function public.join_shared_session(text, text) to authenticated;
grant execute on function public.list_session_members(uuid) to authenticated;
grant execute on function public.start_shared_game(uuid, integer) to authenticated;
grant execute on function public.request_rejoin(text, text) to authenticated;
grant execute on function public.check_rejoin_request(uuid) to authenticated;
grant execute on function public.list_pending_rejoin_member_requests(uuid) to authenticated;
grant execute on function public.list_replaceable_members(uuid) to authenticated;
grant execute on function public.approve_member_rejoin_request(uuid, uuid, uuid) to authenticated;
