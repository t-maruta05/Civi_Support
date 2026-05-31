-- Phase S2: allow an existing participant to observe session termination after
-- missing the final Broadcast while temporarily disconnected.

create function public.load_shared_session_state(p_session_id uuid)
returns table (
  state_json jsonb,
  revision bigint,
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
    sessions.state_json,
    sessions.revision,
    sessions.status,
    sessions.game_player_count
  from public.sessions as sessions
  join public.session_members as members
    on members.session_id = sessions.id
   and members.user_id = (select auth.uid())
   and members.revoked_at is null
  where sessions.id = p_session_id;

  if not found then
    raise exception 'Session access is not permitted.';
  end if;
end;
$function$;

revoke all on function public.load_shared_session_state(uuid) from public, anon;
grant execute on function public.load_shared_session_state(uuid) to authenticated;
