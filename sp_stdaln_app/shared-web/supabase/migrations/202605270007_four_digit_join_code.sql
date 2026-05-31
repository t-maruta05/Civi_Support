-- Phase S1: shorten newly generated participation codes to four digits.
-- Existing eight-digit sessions should be replaced with a new session after this migration.

alter table public.sessions
  drop constraint if exists sessions_join_code_hash_key;

create unique index if not exists sessions_open_join_code_hash_key
  on public.sessions (join_code_hash)
  where status <> 'ended';

create or replace function public.create_shared_session(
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
    from generate_series(1, 4) as digits(digit);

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

create or replace function public.join_shared_session(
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

  if p_join_code is null or p_join_code !~ '^[0-9]{4}$' then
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

create or replace function public.request_rejoin(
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

  if p_join_code is null or p_join_code !~ '^[0-9]{4}$' then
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
