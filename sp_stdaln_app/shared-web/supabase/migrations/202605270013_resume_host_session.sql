-- Phase S2: allow a host browser to return after its session tab is closed.
-- The join code remains client-side; this RPC validates host ownership by session id.

create function public.resume_host_session(p_session_id uuid)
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
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication is required.';
  end if;

  return query
  select
    sessions.id,
    'session:' || sessions.id::text,
    sessions.max_members,
    sessions.join_deadline,
    sessions.state_json,
    sessions.revision,
    members.display_name,
    members.role,
    true,
    sessions.status,
    sessions.game_player_count
  from public.sessions as sessions
  join public.session_members as members
    on members.session_id = sessions.id
   and members.user_id = (select auth.uid())
   and members.role = 'host'
   and members.revoked_at is null
  where sessions.id = p_session_id;

  if not found then
    raise exception 'Host session is not available.';
  end if;
end;
$function$;

revoke all on function public.resume_host_session(uuid) from public, anon;
grant execute on function public.resume_host_session(uuid) to authenticated;
