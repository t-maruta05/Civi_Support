-- Phase S1: broadcast session termination so connected guests return to entry immediately.

-- Ended sessions cannot be read or operated on, but active members must remain
-- authorized for the topic long enough to receive the final termination event.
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
    where members.user_id = (select auth.uid())
      and members.revoked_at is null
      and p_topic = 'session:' || members.session_id::text
  );
$function$;

revoke all on function private.can_access_session_topic(text) from public, anon, authenticated;
grant execute on function private.can_access_session_topic(text) to authenticated;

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
