import {
  isSupabaseConfigured,
  isTurnstileConfigured,
  supabase,
} from './supabaseClient.js'

function requireClient() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error(
      'Supabase 接続設定が見つかりません。共有版の環境変数を確認してください。',
    )
  }

  return supabase
}

function firstResult(data) {
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Supabase からセッション情報を取得できませんでした。')
  }

  return data[0]
}

function permittedResult(data) {
  const result = firstResult(data)

  if (result.access_error) {
    throw new Error(result.access_error)
  }

  return result
}

export async function hasAuthenticationSession() {
  const client = requireClient()
  const {
    data: { session },
    error,
  } = await client.auth.getSession()

  if (error) {
    throw error
  }

  return Boolean(session?.user)
}

export async function ensureAnonymousAuthentication(captchaToken = '') {
  const client = requireClient()
  const {
    data: { session },
    error: sessionError,
  } = await client.auth.getSession()

  if (sessionError) {
    throw sessionError
  }

  if (session?.user) {
    return { reused: true }
  }

  if (isTurnstileConfigured && !captchaToken) {
    throw new Error('セキュリティ確認を完了してから操作してください。')
  }

  const { error: signInError } = await client.auth.signInAnonymously(
    captchaToken ? { options: { captchaToken } } : undefined,
  )

  if (signInError) {
    throw signInError
  }

  return { reused: false }
}

export async function createSharedSession(hostName, maxMembers, captchaToken) {
  const client = requireClient()
  await ensureAnonymousAuthentication(captchaToken)

  const { data, error } = await client.rpc('create_shared_session', {
    p_host_name: hostName,
    p_max_members: maxMembers,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function joinSharedSession(joinCode, memberName, captchaToken) {
  const client = requireClient()
  await ensureAnonymousAuthentication(captchaToken)

  const { data, error } = await client.rpc('join_shared_session', {
    p_join_code: joinCode,
    p_member_name: memberName,
  })

  if (error) {
    throw error
  }

  return permittedResult(data)
}

export async function requestRejoin(joinCode, memberName, captchaToken) {
  const client = requireClient()
  await ensureAnonymousAuthentication(captchaToken)

  const { data, error } = await client.rpc('request_rejoin', {
    p_join_code: joinCode,
    p_member_name: memberName,
  })

  if (error) {
    throw error
  }

  return permittedResult(data)
}

export async function resumeHostSession(sessionId) {
  const client = requireClient()
  const { data, error } = await client.rpc('resume_host_session', {
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function checkRejoinRequest(requestId) {
  const client = requireClient()
  const { data, error } = await client.rpc('check_rejoin_request', {
    p_request_id: requestId,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function loadRejoinAdminState(sessionId) {
  const client = requireClient()
  const [requestsResult, playersResult] = await Promise.all([
    client.rpc('list_pending_rejoin_member_requests', {
      p_session_id: sessionId,
    }),
    client.rpc('list_replaceable_members', {
      p_session_id: sessionId,
    }),
  ])

  if (requestsResult.error) {
    throw requestsResult.error
  }

  if (playersResult.error) {
    throw playersResult.error
  }

  return {
    members: playersResult.data ?? [],
    requests: requestsResult.data ?? [],
  }
}

export async function approveRejoinRequest(sessionId, requestId, replacedUserId) {
  const client = requireClient()
  const { error } = await client.rpc('approve_member_rejoin_request', {
    p_replaced_user_id: replacedUserId,
    p_request_id: requestId,
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }
}

export async function rejectRejoinRequest(sessionId, requestId) {
  const client = requireClient()
  const { error } = await client.rpc('reject_rejoin_request', {
    p_request_id: requestId,
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }
}

export async function loadSessionMembers(sessionId) {
  const client = requireClient()
  const { data, error } = await client.rpc('list_session_members', {
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }

  return data ?? []
}

export async function startSharedGame(sessionId, gamePlayerCount) {
  const client = requireClient()
  const { data, error } = await client.rpc('start_shared_game', {
    p_game_player_count: gamePlayerCount,
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function endSharedSession(sessionId) {
  const client = requireClient()
  const { error } = await client.rpc('end_shared_session', {
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }
}

export async function adjustBoardValue(
  sessionId,
  playerId,
  scope,
  target,
  field,
  direction,
) {
  const client = requireClient()
  const { data, error } = await client.rpc('adjust_board_value', {
    p_direction: direction,
    p_field: field,
    p_player_id: playerId,
    p_scope: scope,
    p_session_id: sessionId,
    p_target: target,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function toggleBoardFlag(sessionId, playerId, cityId, field) {
  const client = requireClient()
  const { data, error } = await client.rpc('toggle_board_flag', {
    p_city_id: cityId,
    p_field: field,
    p_player_id: playerId,
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function updateBoardPlayerIdentity(sessionId, playerId, field, value) {
  const client = requireClient()
  const { data, error } = await client.rpc('update_board_player_identity', {
    p_field: field,
    p_player_id: playerId,
    p_session_id: sessionId,
    p_value: value,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function loadSharedSessionState(sessionId) {
  const client = requireClient()
  const { data, error } = await client.rpc('load_shared_session_state', {
    p_session_id: sessionId,
  })

  if (error) {
    throw error
  }

  return firstResult(data)
}

export async function subscribeToSharedSession(channelTopic, onState, onStatus) {
  const client = requireClient()
  const {
    data: { session },
    error,
  } = await client.auth.getSession()

  if (error) {
    throw error
  }

  if (!session?.access_token) {
    throw new Error('Realtime 接続用の匿名認証セッションがありません。')
  }

  await client.realtime.setAuth(session.access_token)

  const channel = client
    .channel(channelTopic, { config: { private: true } })
    .on('broadcast', { event: 'state_changed' }, ({ payload }) => {
      onState(payload)
    })
    .subscribe((status, error) => {
      onStatus(status, error)
    })

  return () => {
    client.removeChannel(channel)
  }
}
