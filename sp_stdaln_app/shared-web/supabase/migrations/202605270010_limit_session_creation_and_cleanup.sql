-- Phase S2: limit session creation by anonymous host ID and provide cleanup for retained data.
-- Schedule private.cleanup_expired_shared_data() with Supabase Cron after applying this migration.

alter table public.sessions
  add column ended_at timestamptz;

create index sessions_host_created_at_idx
  on public.sessions (host_user_id, created_at desc);

create index sessions_status_cleanup_idx
  on public.sessions (status, created_at, ended_at);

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

  -- Serialize creation attempts from the same authenticated anonymous browser.
  perform 1
  from auth.users as users
  where users.id = v_user_id
  for update;

  if exists (
    select 1
    from public.sessions as sessions
    where sessions.host_user_id = v_user_id
      and sessions.status <> 'ended'
  ) then
    raise exception 'SESSION_ACTIVE_EXISTS';
  end if;

  if (
    select count(*)
    from public.sessions as sessions
    where sessions.host_user_id = v_user_id
      and sessions.created_at >= now() - interval '1 hour'
  ) >= 3 then
    raise exception 'SESSION_CREATION_RATE_LIMITED';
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

revoke all on function public.create_shared_session(text, integer) from public, anon;
grant execute on function public.create_shared_session(text, integer) to authenticated;

create or replace function public.end_shared_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_session public.sessions%rowtype;
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  update public.sessions as sessions
  set
    status = 'ended',
    ended_at = now(),
    revision = sessions.revision + 1
  where sessions.id = p_session_id
    and sessions.status <> 'ended'
  returning * into v_session;

  if not found then
    raise exception 'This session is already ended.';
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
end;
$function$;

revoke all on function public.end_shared_session(uuid) from public, anon;
grant execute on function public.end_shared_session(uuid) to authenticated;

create function private.cleanup_expired_shared_data()
returns table (
  expired_sessions bigint,
  deleted_sessions bigint,
  deleted_anonymous_users bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_session public.sessions%rowtype;
  v_expired_sessions bigint := 0;
  v_deleted_sessions bigint;
  v_deleted_anonymous_users bigint;
begin
  with deleted as (
    delete from public.sessions as sessions
    where sessions.status = 'ended'
      and coalesce(sessions.ended_at, sessions.created_at) < now() - interval '1 hour'
    returning sessions.id
  )
  select count(*)::bigint into v_deleted_sessions from deleted;

  for v_session in
    update public.sessions as sessions
    set status = 'ended',
        ended_at = now(),
        revision = sessions.revision + 1
    where (
        sessions.status = 'waiting'
        and sessions.created_at < now() - interval '1 hour'
      )
      or (
        sessions.status = 'active'
        and sessions.created_at < now() - interval '24 hours'
      )
    returning sessions.*
  loop
    v_expired_sessions := v_expired_sessions + 1;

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
  end loop;

  with deleted as (
    delete from auth.users as users
    where users.is_anonymous is true
      and users.created_at < now() - interval '24 hours'
      and not exists (
        select 1
        from public.session_members as members
        where members.user_id = users.id
      )
      and not exists (
        select 1
        from public.rejoin_requests as requests
        where requests.requesting_user_id = users.id
      )
    returning users.id
  )
  select count(*)::bigint into v_deleted_anonymous_users from deleted;

  return query
  select v_expired_sessions, v_deleted_sessions, v_deleted_anonymous_users;
end;
$function$;

revoke all on function private.cleanup_expired_shared_data() from public, anon, authenticated;
