-- Phase S1: allow the host to terminate a shared session explicitly.

create function public.end_shared_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.is_session_host(p_session_id) then
    raise exception 'Host access is required.';
  end if;

  update public.sessions as sessions
  set
    status = 'ended',
    revision = sessions.revision + 1
  where sessions.id = p_session_id
    and sessions.status <> 'ended';

  if not found then
    raise exception 'This session is already ended.';
  end if;
end;
$function$;

revoke all on function public.end_shared_session(uuid) from public, anon;
grant execute on function public.end_shared_session(uuid) to authenticated;
