-- Phase S1: updated Civilization board layout and editable player identity.

create or replace function public.start_shared_game(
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
    jsonb_build_object(
      'id', 'player-' || player_index,
      'name', 'Player ' || player_index,
      'civ', 'アメリカ',
      'turnBonus', jsonb_build_object('culture', 0, 'trade', 0),
      'commonProduction', 0,
      'settlers', jsonb_build_array(
        jsonb_build_object('trade', 0, 'production', 0, 'culture', 0),
        jsonb_build_object('trade', 0, 'production', 0, 'culture', 0),
        jsonb_build_object('trade', 0, 'production', 0, 'culture', 0)
      ),
      'outskirts', jsonb_build_object(
        'capital', jsonb_build_object(
          'culture', 0, 'trade', 0, 'production', 0,
          'caravan', false, 'buildingPlan', false
        ),
        'first', jsonb_build_object(
          'culture', 0, 'trade', 0, 'production', 0,
          'caravan', false, 'buildingPlan', false
        ),
        'second', jsonb_build_object(
          'culture', 0, 'trade', 0, 'production', 0,
          'caravan', false, 'buildingPlan', false
        )
      ),
      'travelSpeed', 2,
      'stackingLimit', 2,
      'combatBonus', 0
    )
    order by player_index
  )
  into v_players
  from generate_series(1, p_game_player_count) as sequence(player_index);

  update public.sessions as sessions
  set game_player_count = p_game_player_count,
      state_json = jsonb_build_object(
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

create or replace function public.adjust_board_value(
  p_session_id uuid,
  p_player_id text,
  p_scope text,
  p_target text,
  p_field text,
  p_direction integer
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
  v_player_index integer;
  v_path text[];
  v_current integer;
  v_next integer;
  v_minimum integer := 0;
  v_step integer := 1;
  v_civ text;
begin
  if not private.is_active_session_member(p_session_id) then
    raise exception 'Active session membership is required.';
  end if;

  if p_direction is null or p_direction not in (-1, 1) then
    raise exception 'Direction must be -1 or 1.';
  end if;

  select *
  into v_session
  from public.sessions as sessions
  where sessions.id = p_session_id
    and sessions.status = 'active'
  for update;

  if not found then
    raise exception 'This session is not active.';
  end if;

  select (entry.ordinality - 1)::integer, entry.value ->> 'civ'
  into v_player_index, v_civ
  from jsonb_array_elements(v_session.state_json -> 'players')
    with ordinality as entry(value, ordinality)
  where entry.value ->> 'id' = p_player_id;

  if v_player_index is null then
    raise exception 'Unknown player.';
  end if;

  case p_scope
    when 'turnBonus' then
      if p_field is null or p_field not in ('culture', 'trade') then
        raise exception 'Unsupported turn bonus field.';
      end if;
      v_path := array['players', v_player_index::text, 'turnBonus', p_field];
    when 'commonProduction' then
      v_path := array['players', v_player_index::text, 'commonProduction'];
    when 'settler' then
      if p_target is null or p_target not in ('0', '1', '2')
        or p_field is null or p_field not in ('trade', 'production', 'culture')
        or (p_target = '2' and coalesce(v_civ, '') <> 'ローマ') then
        raise exception 'Unsupported settler field.';
      end if;
      v_path := array['players', v_player_index::text, 'settlers', p_target, p_field];
    when 'outskirts' then
      if p_target is null or p_target not in ('capital', 'first', 'second')
        or p_field is null or p_field not in ('culture', 'trade', 'production') then
        raise exception 'Unsupported outskirts field.';
      end if;
      v_path := array['players', v_player_index::text, 'outskirts', p_target, p_field];
    when 'military' then
      if p_field is null or p_field not in ('travelSpeed', 'stackingLimit', 'combatBonus') then
        raise exception 'Unsupported military field.';
      end if;
      v_path := array['players', v_player_index::text, p_field];
      if p_field in ('travelSpeed', 'stackingLimit') then
        v_minimum := 2;
      elsif p_field = 'combatBonus' then
        v_step := 2;
      end if;
    else
      raise exception 'Unsupported value scope.';
  end case;

  if v_session.state_json #> v_path is null then
    raise exception 'Civilization board state is unavailable.';
  end if;

  v_current := coalesce((v_session.state_json #>> v_path)::integer, v_minimum);
  v_next := greatest(v_minimum, v_current + (p_direction * v_step));

  if v_next = v_current then
    return query select v_session.id, v_session.state_json, v_session.revision;
    return;
  end if;

  update public.sessions as sessions
  set state_json = jsonb_set(sessions.state_json, v_path, to_jsonb(v_next), false),
      revision = sessions.revision + 1
  where sessions.id = p_session_id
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

  return query select v_session.id, v_session.state_json, v_session.revision;
end;
$function$;

create or replace function public.update_board_player_identity(
  p_session_id uuid,
  p_player_id text,
  p_field text,
  p_value text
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
  v_player_index integer;
  v_path text[];
  v_value text := trim(coalesce(p_value, ''));
begin
  if not private.is_active_session_member(p_session_id) then
    raise exception 'Active session membership is required.';
  end if;

  select *
  into v_session
  from public.sessions as sessions
  where sessions.id = p_session_id
    and sessions.status = 'active'
  for update;

  if not found then
    raise exception 'This session is not active.';
  end if;

  select (entry.ordinality - 1)::integer
  into v_player_index
  from jsonb_array_elements(v_session.state_json -> 'players')
    with ordinality as entry(value, ordinality)
  where entry.value ->> 'id' = p_player_id;

  if v_player_index is null then
    raise exception 'Unknown player.';
  end if;

  if p_field = 'name' then
    if length(v_value) < 1 or length(v_value) > 40 then
      raise exception 'Player name must contain between 1 and 40 characters.';
    end if;
  elsif p_field = 'civ' then
    if v_value not in (
      'アメリカ', '中国', 'エジプト', 'ドイツ', 'ローマ', 'ロシア',
      'アラビア', 'ギリシャ', 'インド', 'スペイン', 'アステカ',
      'イギリス', 'フランス', '日本', 'モンゴル', 'ズールー'
    ) then
      raise exception 'Unsupported civilization.';
    end if;
  else
    raise exception 'Unsupported player identity field.';
  end if;

  v_path := array['players', v_player_index::text, p_field];

  update public.sessions as sessions
  set state_json = jsonb_set(sessions.state_json, v_path, to_jsonb(v_value), false),
      revision = sessions.revision + 1
  where sessions.id = p_session_id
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

  return query select v_session.id, v_session.state_json, v_session.revision;
end;
$function$;

revoke all on function public.update_board_player_identity(uuid, text, text, text) from public, anon;
grant execute on function public.update_board_player_identity(uuid, text, text, text) to authenticated;
