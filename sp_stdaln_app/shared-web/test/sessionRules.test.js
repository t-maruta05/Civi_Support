import assert from 'node:assert/strict'
import test from 'node:test'
import {
  INITIAL_PLAYER_COUNT,
  INITIAL_DEVICE_LIMIT,
  JOIN_WINDOW_MINUTES,
  MAX_DEVICE_LIMIT,
  MAX_MEMBER_NAME_LENGTH,
  MAX_PLAYER_COUNT,
  MIN_DEVICE_LIMIT,
  MIN_PLAYER_COUNT,
  createJoinDeadline,
  createSessionErrorMessage,
  isValidJoinCode,
  isEndedSessionState,
  joinSessionErrorMessage,
  limitMemberName,
  mergeNewerSessionState,
  normalizeDeviceLimit,
  normalizePlayerCount,
  rejoinRequestErrorMessage,
  sanitizeJoinCode,
} from '../src/sessionRules.js'

test('join code accepts only a four-digit value', () => {
  assert.equal(isValidJoinCode('0123'), true)
  assert.equal(isValidJoinCode('123'), false)
  assert.equal(isValidJoinCode('12ab'), false)
})

test('join code input strips non-digits and limits input length', () => {
  assert.equal(sanitizeJoinCode('12-34 567890'), '1234')
})

test('player count is kept within supported capacity', () => {
  assert.equal(normalizePlayerCount(MIN_PLAYER_COUNT - 1), MIN_PLAYER_COUNT)
  assert.equal(normalizePlayerCount(MAX_PLAYER_COUNT + 1), MAX_PLAYER_COUNT)
  assert.equal(normalizePlayerCount('invalid'), INITIAL_PLAYER_COUNT)
})

test('device limit is independent of player count and supports eight devices', () => {
  assert.equal(normalizeDeviceLimit(MIN_DEVICE_LIMIT - 1), MIN_DEVICE_LIMIT)
  assert.equal(normalizeDeviceLimit(MAX_DEVICE_LIMIT), MAX_DEVICE_LIMIT)
  assert.equal(normalizeDeviceLimit(MAX_DEVICE_LIMIT + 1), MAX_DEVICE_LIMIT)
  assert.equal(normalizeDeviceLimit('invalid'), INITIAL_DEVICE_LIMIT)
})

test('participant name input is limited before it is sent', () => {
  const longName = 'a'.repeat(MAX_MEMBER_NAME_LENGTH + 3)

  assert.equal(limitMemberName(longName).length, MAX_MEMBER_NAME_LENGTH)
})

test('join deadline expires three minutes after creation', () => {
  const createdAt = new Date('2026-05-26T10:00:00.000Z')
  const expected = new Date(
    createdAt.getTime() + JOIN_WINDOW_MINUTES * 60 * 1000,
  )

  assert.deepEqual(createJoinDeadline(createdAt), expected)
})

test('ended session state returns participants to the entry screen', () => {
  assert.equal(isEndedSessionState({ session_status: 'ended' }), true)
  assert.equal(isEndedSessionState({ session_status: 'active' }), false)
})

test('an older RPC response cannot replace a newer session state', () => {
  const current = {
    revision: 11,
    state_json: { value: 11 },
    session_status: 'active',
    join_code: '1234',
  }

  assert.equal(
    mergeNewerSessionState(current, {
      revision: 10,
      state_json: { value: 10 },
    }),
    current,
  )
  assert.deepEqual(
    mergeNewerSessionState(current, {
      revision: 12,
      state_json: { value: 12 },
      session_status: 'ended',
    }),
    {
      revision: 12,
      state_json: { value: 12 },
      session_status: 'ended',
      join_code: '1234',
      game_player_count: undefined,
    },
  )
})

test('session creation errors explain host limits', () => {
  assert.equal(
    createSessionErrorMessage('SESSION_ACTIVE_EXISTS'),
    'この端末では既に共有セッションを開催中です。終了してから新しいセッションを作成してください。',
  )
  assert.equal(
    createSessionErrorMessage('SESSION_CREATION_RATE_LIMITED'),
    'この端末では1時間以内のセッション作成上限に達しました。時間を置いてから再度試してください。',
  )
})

test('rejoin error explains that an active browser should join normally', () => {
  assert.equal(
    rejoinRequestErrorMessage('This browser is already participating.'),
    'このブラウザは既に参加中です。同じ端末で戻る場合は「参加する」を使用してください。再参加申請は別端末または認証情報を失ったブラウザ用です。',
  )
})

test('join access errors explain invalid and temporarily blocked attempts', () => {
  assert.equal(
    joinSessionErrorMessage('ACCESS_CODE_INVALID'),
    'セッション番号が正しくないか、セッションが終了しています。',
  )
  assert.equal(
    rejoinRequestErrorMessage('ACCESS_RATE_LIMITED'),
    'セッション番号の入力を複数回誤りました。60秒待ってから再度試してください。',
  )
})
