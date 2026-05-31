export const JOIN_CODE_LENGTH = 4
export const JOIN_WINDOW_MINUTES = 3
export const MIN_PLAYER_COUNT = 1
export const MAX_PLAYER_COUNT = 4
export const INITIAL_PLAYER_COUNT = 2
export const MIN_DEVICE_LIMIT = 1
export const MAX_DEVICE_LIMIT = 8
export const INITIAL_DEVICE_LIMIT = 4
export const MAX_MEMBER_NAME_LENGTH = 40

export function normalizePlayerCount(value) {
  const count = Number.parseInt(value, 10)

  if (!Number.isInteger(count)) {
    return INITIAL_PLAYER_COUNT
  }

  return Math.min(MAX_PLAYER_COUNT, Math.max(MIN_PLAYER_COUNT, count))
}

export function sanitizeJoinCode(value) {
  return value.replace(/\D/g, '').slice(0, JOIN_CODE_LENGTH)
}

export function isValidJoinCode(value) {
  return new RegExp(`^\\d{${JOIN_CODE_LENGTH}}$`).test(value)
}

export function createJoinDeadline(createdAt) {
  return new Date(createdAt.getTime() + JOIN_WINDOW_MINUTES * 60 * 1000)
}

export function isEndedSessionState(state) {
  return state?.session_status === 'ended'
}

export function mergeNewerSessionState(current, nextState) {
  if (!current || Number(nextState?.revision) <= Number(current.revision)) {
    return current
  }

  return {
    ...current,
    revision: nextState.revision,
    state_json: nextState.state_json,
    session_status: nextState.session_status ?? current.session_status,
    game_player_count:
      nextState.game_player_count ?? current.game_player_count,
  }
}

export function normalizeDeviceLimit(value) {
  const count = Number.parseInt(value, 10)

  if (!Number.isInteger(count)) {
    return INITIAL_DEVICE_LIMIT
  }

  return Math.min(MAX_DEVICE_LIMIT, Math.max(MIN_DEVICE_LIMIT, count))
}

export function limitMemberName(value) {
  return value.slice(0, MAX_MEMBER_NAME_LENGTH)
}

export function createSessionErrorMessage(message) {
  if (message.includes('SESSION_ACTIVE_EXISTS')) {
    return 'この端末では既に共有セッションを開催中です。終了してから新しいセッションを作成してください。'
  }

  if (message.includes('SESSION_CREATION_RATE_LIMITED')) {
    return 'この端末では1時間以内のセッション作成上限に達しました。時間を置いてから再度試してください。'
  }

  return `セッション作成に失敗しました: ${message}`
}

export function joinSessionErrorMessage(message) {
  if (message === 'ACCESS_CODE_INVALID') {
    return 'セッション番号が正しくないか、セッションが終了しています。'
  }

  if (message === 'ACCESS_RATE_LIMITED') {
    return 'セッション番号の入力を複数回誤りました。60秒待ってから再度試してください。'
  }

  return `セッション参加に失敗しました: ${message}`
}

export function rejoinRequestErrorMessage(message) {
  if (message === 'ACCESS_CODE_INVALID') {
    return 'セッション番号が正しくないか、セッションが終了しています。'
  }

  if (message === 'ACCESS_RATE_LIMITED') {
    return 'セッション番号の入力を複数回誤りました。60秒待ってから再度試してください。'
  }

  if (message === 'This browser is already participating.') {
    return 'このブラウザは既に参加中です。同じ端末で戻る場合は「参加する」を使用してください。再参加申請は別端末または認証情報を失ったブラウザ用です。'
  }

  return `再参加申請に失敗しました: ${message}`
}
