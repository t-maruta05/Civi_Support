import { useEffect, useRef, useState } from 'react'
import {
  INITIAL_DEVICE_LIMIT,
  INITIAL_PLAYER_COUNT,
  JOIN_CODE_LENGTH,
  JOIN_WINDOW_MINUTES,
  MAX_DEVICE_LIMIT,
  MAX_PLAYER_COUNT,
  MIN_DEVICE_LIMIT,
  MIN_PLAYER_COUNT,
  createSessionErrorMessage,
  isEndedSessionState,
  isValidJoinCode,
  joinSessionErrorMessage,
  limitMemberName,
  mergeNewerSessionState,
  normalizeDeviceLimit,
  normalizePlayerCount,
  rejoinRequestErrorMessage,
  sanitizeJoinCode,
} from './sessionRules.js'
import { isTurnstileConfigured, turnstileSiteKey } from './lib/supabaseClient.js'
import {
  CIVILIZATION_CIVS,
  CIVILIZATION_CITY_KEYS,
  CIVILIZATION_PLAYER_COLORS,
  boardPlayers,
  cityCultureTotal,
  cityProductionTotal,
  totalTrade,
  visibleSettlers,
} from './civilizationBoard.js'
import {
  clearStoredHostSession,
  loadStoredHostSession,
  saveStoredHostSession,
} from './hostSessionStorage.js'
import {
  adjustBoardValue,
  approveRejoinRequest,
  checkRejoinRequest,
  createSharedSession,
  endSharedSession,
  hasAuthenticationSession,
  joinSharedSession,
  loadRejoinAdminState,
  loadSessionMembers,
  loadSharedSessionState,
  rejectRejoinRequest,
  requestRejoin,
  resumeHostSession,
  startSharedGame,
  subscribeToSharedSession,
  toggleBoardFlag,
  updateBoardPlayerIdentity,
} from './lib/sharedSession.js'

const CIVILIZATION_ICON_PATHS = {
  capitol: '/icons/civilization/capitol.svg',
  village: '/icons/civilization/village.svg',
  culture: '/icons/civilization/laurel-crown.svg',
  trade: '/icons/civilization/trade.svg',
  production: '/icons/civilization/anvil-impact.svg',
  transport: '/icons/civilization/old-wagon.svg',
  movement: '/icons/civilization/walking-boot.svg',
  stacking: '/icons/civilization/rally-the-troops.svg',
  combat: '/icons/civilization/crossed-swords.svg',
  building: '/icons/civilization/hammer-nails.svg',
}

const TURNSTILE_SCRIPT_ID = 'cloudflare-turnstile-script'
const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
let turnstileLoadPromise

function loadTurnstileApi() {
  if (window.turnstile) {
    return Promise.resolve(window.turnstile)
  }

  if (!turnstileLoadPromise) {
    turnstileLoadPromise = new Promise((resolve, reject) => {
      const existingScript = document.getElementById(TURNSTILE_SCRIPT_ID)
      const script = existingScript ?? document.createElement('script')

      script.addEventListener(
        'load',
        () => {
          if (window.turnstile) {
            resolve(window.turnstile)
          } else {
            reject(new Error('Turnstile の読み込みに失敗しました。'))
          }
        },
        { once: true },
      )
      script.addEventListener(
        'error',
        () => {
          script.remove()
          reject(new Error('Turnstile の読み込みに失敗しました。'))
        },
        { once: true },
      )

      if (!existingScript) {
        script.id = TURNSTILE_SCRIPT_ID
        script.src = TURNSTILE_SCRIPT_URL
        script.async = true
        script.defer = true
        document.head.append(script)
      }
    }).catch((error) => {
      turnstileLoadPromise = undefined
      throw error
    })
  }

  return turnstileLoadPromise
}

function TurnstileChallenge({ onTokenChange, resetSignal }) {
  const containerRef = useRef(null)
  const widgetRef = useRef(null)
  const [status, setStatus] = useState({
    phase: 'pending',
    message: 'セキュリティ確認を準備しています...',
  })

  useEffect(() => {
    let disposed = false

    loadTurnstileApi()
      .then((turnstile) => {
        if (disposed || !containerRef.current) {
          return
        }

        widgetRef.current = turnstile.render(containerRef.current, {
          sitekey: turnstileSiteKey,
          action: 'anonymous_auth',
          appearance: 'interaction-only',
          size: 'compact',
          theme: 'dark',
          callback(token) {
            onTokenChange(token)
            setStatus({
              phase: 'success',
              message: 'セキュリティ確認が完了しました。',
            })
          },
          'expired-callback'() {
            onTokenChange('')
            setStatus({
              phase: 'pending',
              message: '確認の有効時間が切れました。再確認しています...',
            })
          },
          'error-callback'() {
            onTokenChange('')
            setStatus({
              phase: 'error',
              message: 'セキュリティ確認に失敗しました。再度お試しください。',
            })
          },
        })

        setStatus({
          phase: 'pending',
          message: '必要な場合のみ追加の確認が表示されます。',
        })
      })
      .catch((error) => {
        if (!disposed) {
          setStatus({ phase: 'error', message: error.message })
        }
      })

    return () => {
      disposed = true

      if (widgetRef.current !== null && window.turnstile) {
        window.turnstile.remove(widgetRef.current)
      }
    }
  }, [onTokenChange])

  useEffect(() => {
    if (
      resetSignal === 0 ||
      widgetRef.current === null ||
      !window.turnstile
    ) {
      return
    }

    onTokenChange('')
    window.turnstile.reset(widgetRef.current)
    setStatus({
      phase: 'pending',
      message: '必要な場合のみ追加の確認が表示されます。',
    })
  }, [onTokenChange, resetSignal])

  return (
    <section className="turnstile-check" aria-label="セキュリティ確認">
      <p className="status-title">セキュリティ確認</p>
      <div className="turnstile-widget" ref={containerRef} />
      <p className={`turnstile-status is-${status.phase}`}>{status.message}</p>
    </section>
  )
}

function HostPanel({ busy, onCreate }) {
  const [hostName, setHostName] = useState('')
  const [deviceLimit, setDeviceLimit] = useState(INITIAL_DEVICE_LIMIT)

  function handleSubmit(event) {
    event.preventDefault()
    onCreate(hostName, normalizeDeviceLimit(deviceLimit))
  }

  return (
    <form className="entry-panel" onSubmit={handleSubmit}>
      <p className="panel-label">HOST</p>
      <h2>セッションを作成</h2>
      <label className="field-label" htmlFor="host-name">
        参加者名
      </label>
      <input
        className="field-input"
        id="host-name"
        maxLength="40"
        onChange={(event) => setHostName(limitMemberName(event.target.value))}
        placeholder="空欄の場合は Host"
        value={hostName}
      />
      <label className="field-label form-field-space" htmlFor="device-limit">
        接続端末上限（ホストを含む）
      </label>
      <select
        className="field-input"
        id="device-limit"
        value={deviceLimit}
        onChange={(event) =>
          setDeviceLimit(normalizeDeviceLimit(event.target.value))
        }
      >
        {Array.from(
          { length: MAX_DEVICE_LIMIT - MIN_DEVICE_LIMIT + 1 },
          (_, offset) => MIN_DEVICE_LIMIT + offset,
        ).map((count) => (
          <option key={count} value={count}>
            {count}台
          </option>
        ))}
      </select>
      <p className="panel-description">
        盤面のプレイヤー数は、セッション作成後にロビーで設定します。
      </p>
      <button className="primary-button" disabled={busy} type="submit">
        {busy ? '作成中...' : 'セッションを作成'}
      </button>
    </form>
  )
}

function HostResumePanel({ busy, onDismiss, onResume, storedSession }) {
  return (
    <section className="host-resume" aria-label="開催中セッションの復帰">
      <div>
        <p className="panel-label">HOST SESSION</p>
        <h2>開催中のセッションがあります</h2>
        <p className="panel-description">
          このブラウザで作成したセッションへ戻れます。
        </p>
        <SessionCodeDisplay joinCode={storedSession.joinCode} />
      </div>
      <div className="host-resume-actions">
        <button
          className="primary-button"
          disabled={busy}
          onClick={onResume}
          type="button"
        >
          {busy ? '復帰中...' : 'セッションに戻る'}
        </button>
        <button
          className="secondary-button"
          disabled={busy}
          onClick={onDismiss}
          type="button"
        >
          保存情報を削除
        </button>
      </div>
    </section>
  )
}

function GuestPanel({ busy, onJoin, onRequestRejoin }) {
  const [joinCode, setJoinCode] = useState('')
  const [memberName, setMemberName] = useState('')
  const [error, setError] = useState('')

  function handleChange(event) {
    setJoinCode(sanitizeJoinCode(event.target.value))
    setError('')
  }

  function handleSubmit(event) {
    event.preventDefault()

    if (!isValidJoinCode(joinCode)) {
      setError(`${JOIN_CODE_LENGTH}桁の数字を入力してください。`)
      return
    }

    onJoin(joinCode, memberName)
  }

  return (
    <form className="entry-panel" onSubmit={handleSubmit}>
      <p className="panel-label">GUEST</p>
      <h2>セッションに参加</h2>
      <label className="field-label" htmlFor="join-code">
        参加コード
      </label>
      <input
        className="field-input join-code-input"
        id="join-code"
        inputMode="numeric"
        maxLength={JOIN_CODE_LENGTH}
        onChange={handleChange}
        pattern="[0-9]*"
        placeholder="0000"
        value={joinCode}
      />
      <label className="field-label form-field-space" htmlFor="guest-name">
        参加者名
      </label>
      <input
        className="field-input"
        id="guest-name"
        maxLength="40"
        onChange={(event) => setMemberName(limitMemberName(event.target.value))}
        placeholder="空欄の場合は Guest N"
        value={memberName}
      />
      <p className="field-error" role="alert">
        {error}
      </p>
      <button className="primary-button" disabled={busy} type="submit">
        {busy ? '参加中...' : '参加する'}
      </button>
      <button
        className="secondary-button rejoin-button"
        disabled={busy || !isValidJoinCode(joinCode)}
        onClick={() => onRequestRejoin(joinCode, memberName)}
        type="button"
      >
        再参加を申請
      </button>
      <p className="rejoin-description">
        再参加申請は別端末または認証情報を失ったブラウザ用です。同じ端末で
        戻る場合は「参加する」を使用してください。
      </p>
      <p className="rejoin-description">
        セッション番号を10分以内に5回間違えると、この端末は60秒間待機になります。
      </p>
    </form>
  )
}

function RejoinWaiting({ busy, onCheck, request }) {
  return (
    <section className="waiting-card" aria-label="再参加承認待ち">
      <p className="panel-label">REJOIN REQUEST</p>
      <h2>ホストの承認待ちです</h2>
      <p>
        ホストが以前のゲスト端末を選択して承認すると、この端末で操作を再開できます。
      </p>
      <SessionCodeDisplay joinCode={request.join_code} />
      <button
        className="primary-button"
        disabled={busy}
        onClick={() => onCheck(request.request_id)}
        type="button"
      >
        {busy ? '確認中...' : '承認状態を確認'}
      </button>
    </section>
  )
}

function SessionCodeDisplay({ joinCode }) {
  if (!joinCode) {
    return null
  }

  return (
    <div className="join-code-display">
      <p>セッション番号</p>
      <strong>{joinCode}</strong>
      <span>再接続時に必要です。ゲーム終了まで控えてください。</span>
    </div>
  )
}

function HostRejoinPanel({ sessionId }) {
  const [state, setState] = useState({
    busy: false,
    error: '',
    members: [],
    requests: [],
  })

  async function refreshRequests() {
    setState((current) => ({ ...current, busy: true, error: '' }))

    try {
      const nextState = await loadRejoinAdminState(sessionId)
      setState({
        busy: false,
        error: '',
        members: nextState.members,
        requests: nextState.requests,
      })
    } catch (error) {
      setState((current) => ({
        ...current,
        busy: false,
        error: `再参加申請の取得に失敗しました: ${error.message}`,
      }))
    }
  }

  useEffect(() => {
    refreshRequests()
  }, [sessionId])

  async function handleApprove(requestId, memberUserId) {
    setState((current) => ({ ...current, busy: true, error: '' }))

    try {
      await approveRejoinRequest(sessionId, requestId, memberUserId)
      await refreshRequests()
    } catch (error) {
      setState((current) => ({
        ...current,
        busy: false,
        error: `承認に失敗しました: ${error.message}`,
      }))
    }
  }

  async function handleReject(requestId) {
    setState((current) => ({ ...current, busy: true, error: '' }))

    try {
      await rejectRejoinRequest(sessionId, requestId)
      await refreshRequests()
    } catch (error) {
      setState((current) => ({
        ...current,
        busy: false,
        error: `却下に失敗しました: ${error.message}`,
      }))
    }
  }

  return (
    <section className="host-rejoin" aria-label="再参加申請管理">
      <div className="host-rejoin-header">
        <div>
          <p className="field-label">再参加申請</p>
          <p className="counter-note">
            承認すると選択したゲスト端末の権限を新端末へ移します。
          </p>
        </div>
        <button
          className="secondary-button"
          disabled={state.busy}
          onClick={refreshRequests}
          type="button"
        >
          申請を更新
        </button>
      </div>
      {state.error && <p className="host-rejoin-error">{state.error}</p>}
      {!state.busy && state.requests.length === 0 && (
        <p className="host-rejoin-empty">承認待ちの申請はありません。</p>
      )}
      {state.requests.map((request, index) => (
        <div className="rejoin-request" key={request.request_id}>
          <p>
            申請 {index + 1}: {request.requested_name || '新しい端末'}
          </p>
          {state.members.length === 0 && (
            <p className="no-transfer-target">
              移管できる参加済みゲスト端末がありません。再参加申請は、新規参加の承認ではなく、既存ゲスト端末の置き換えに使用します。
            </p>
          )}
          <div className="slot-actions">
            {state.members.map((member) => (
              <button
                className="secondary-button"
                disabled={state.busy}
                key={member.member_user_id}
                onClick={() =>
                  handleApprove(request.request_id, member.member_user_id)
                }
                type="button"
              >
                {member.member_name}の端末を移管
              </button>
            ))}
            <button
              className="reject-button"
              disabled={state.busy}
              onClick={() => handleReject(request.request_id)}
              type="button"
            >
              却下
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

function HostMemberPanel({ sessionId }) {
  const [state, setState] = useState({
    busy: false,
    error: '',
    members: [],
  })

  async function refreshMembers() {
    setState((current) => ({ ...current, busy: true, error: '' }))

    try {
      const members = await loadSessionMembers(sessionId)
      setState({ busy: false, error: '', members })
    } catch (error) {
      setState((current) => ({
        ...current,
        busy: false,
        error: `参加者一覧の取得に失敗しました: ${error.message}`,
      }))
    }
  }

  useEffect(() => {
    refreshMembers()
  }, [sessionId])

  return (
    <section className="host-members" aria-label="参加端末一覧">
      <div className="host-rejoin-header">
        <div>
          <p className="field-label">参加端末</p>
          <p className="counter-note">
            参加端末とゲーム盤面上のプレイヤーは別に管理します。
          </p>
        </div>
        <button
          className="secondary-button"
          disabled={state.busy}
          onClick={refreshMembers}
          type="button"
        >
          一覧を更新
        </button>
      </div>
      {state.error && <p className="host-rejoin-error">{state.error}</p>}
      <ul className="member-list">
        {state.members.map((member) => (
          <li key={member.member_user_id}>
            <span>{member.member_role === 'host' ? 'HOST' : 'GUEST'}</span>
            {member.member_name}
          </li>
        ))}
      </ul>
    </section>
  )
}

function EndSessionButton({ onEnd, pending }) {
  function handleEnd() {
    if (
      window.confirm(
        '共有セッションを終了して入口画面へ戻りますか？終了後はゲストも操作できません。',
      )
    ) {
      onEnd()
    }
  }

  return (
    <button
      className="end-session-button"
      disabled={pending}
      onClick={handleEnd}
      type="button"
    >
      セッションを終了して戻る
    </button>
  )
}

function SessionLobby({ channelStatus, onEnd, onStart, pending, session }) {
  const [gamePlayerCount, setGamePlayerCount] = useState(INITIAL_PLAYER_COUNT)

  return (
    <section className="session-room" aria-label="ゲーム開始待機ロビー">
      <div className="room-header">
        <div>
          <p className="panel-label">WAITING ROOM</p>
          <h2>ゲーム開始待機中</h2>
          <p className="counter-note">参加者: {session.member_name}</p>
        </div>
        <p className={`realtime-state is-${channelStatus.phase}`}>
          {channelStatus.message}
        </p>
      </div>

      <SessionCodeDisplay joinCode={session.join_code} />

      {session.is_host ? (
        <>
          <section className="start-settings" aria-label="ゲーム開始設定">
            <div>
              <label className="field-label" htmlFor="game-player-count">
                ゲームプレイヤー数
              </label>
              <select
                className="field-input"
                id="game-player-count"
                onChange={(event) =>
                  setGamePlayerCount(normalizePlayerCount(event.target.value))
                }
                value={gamePlayerCount}
              >
                {Array.from(
                  { length: MAX_PLAYER_COUNT - MIN_PLAYER_COUNT + 1 },
                  (_, offset) => MIN_PLAYER_COUNT + offset,
                ).map((count) => (
                  <option key={count} value={count}>
                    {count}人
                  </option>
                ))}
              </select>
            </div>
            <p className="counter-note">
              接続端末上限: {session.max_members}台。全参加端末が開始後に盤面全体を操作できます。
            </p>
            <button
              className="primary-button start-button"
              disabled={pending}
              onClick={() => onStart(gamePlayerCount)}
              type="button"
            >
              {pending ? '開始中...' : 'ゲーム開始'}
            </button>
          </section>
          <HostMemberPanel sessionId={session.session_id} />
          <HostRejoinPanel sessionId={session.session_id} />
          <EndSessionButton onEnd={onEnd} pending={pending} />
        </>
      ) : (
        <p className="lobby-waiting-message">
          ホストがゲームを開始すると、共有盤面を操作できるようになります。
        </p>
      )}
    </section>
  )
}

function BoardCounter({
  label,
  minimum = 0,
  onAdjust,
  pending,
  step = 1,
  value,
}) {
  return (
    <div className="board-counter">
      <strong>{value}</strong>
      <div>
        <button
          aria-label={`${label}を${step}増やす`}
          disabled={pending}
          onClick={() => onAdjust(1)}
          type="button"
        >
          +
        </button>
        <button
          aria-label={`${label}を${step}減らす`}
          disabled={pending || value <= minimum}
          onClick={() => onAdjust(-1)}
          type="button"
        >
          -
        </button>
      </div>
    </div>
  )
}

function CivilizationIcon({ icon }) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className="civilization-icon"
      src={CIVILIZATION_ICON_PATHS[icon]}
    />
  )
}

function CivilizationLabel({ children, icon }) {
  return (
    <span className="civilization-label">
      {icon && <CivilizationIcon icon={icon} />}
      {children}
    </span>
  )
}

function SharedGroupTitle({ children, icon }) {
  return (
    <h4>
      <CivilizationIcon icon={icon} />
      {children}
    </h4>
  )
}

function PlayerNameInput({ onCommit, pending, player }) {
  const [draft, setDraft] = useState(player.name)

  useEffect(() => {
    setDraft(player.name)
  }, [player.name])

  function commitName() {
    const name = draft.trim()

    if (!name) {
      setDraft(player.name)
    } else if (name !== player.name) {
      onCommit(player.id, 'name', name)
    }
  }

  return (
    <input
      aria-label={`${player.name}の名前`}
      disabled={pending}
      maxLength="40"
      onBlur={commitName}
      onChange={(event) => setDraft(event.target.value)}
      value={draft}
    />
  )
}

function SharedPlayerCard({
  color,
  onAdjustValue,
  onUpdateIdentity,
  onToggleFlag,
  pending,
  player,
}) {
  const settlers = visibleSettlers(player)

  return (
    <article className="shared-player-card" style={{ '--player-accent': color }}>
      <header className="shared-player-header">
        <PlayerNameInput
          onCommit={onUpdateIdentity}
          pending={pending}
          player={player}
        />
        <select
          aria-label={`${player.name}の文明`}
          disabled={pending}
          onChange={(event) =>
            onUpdateIdentity(player.id, 'civ', event.target.value)
          }
          value={player.civ}
        >
          {CIVILIZATION_CIVS.map((civilization) => (
            <option key={civilization} value={civilization}>
              {civilization}
            </option>
          ))}
        </select>
      </header>

      <section className="shared-board-group">
        <SharedGroupTitle icon="culture">ターン開始ボーナス</SharedGroupTitle>
        <div className="shared-two-column">
          {[
            ['culture', '文化点', 'culture'],
            ['trade', '商業点', 'trade'],
          ].map(([field, label, icon]) => (
            <div className="board-metric" key={field}>
              <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
              <BoardCounter
                label={`${player.name}の${label}`}
                onAdjust={(direction) =>
                  onAdjustValue(player.id, 'turnBonus', null, field, direction)
                }
                pending={pending}
                value={player.turnBonus[field]}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="shared-board-group">
        <SharedGroupTitle icon="production">共通生産ボーナス</SharedGroupTitle>
        <BoardCounter
          label={`${player.name}の共通生産ボーナス`}
          onAdjust={(direction) =>
            onAdjustValue(player.id, 'commonProduction', null, null, direction)
          }
          pending={pending}
          value={player.commonProduction}
        />
      </section>

      <section className="shared-board-group">
        <SharedGroupTitle icon="transport">輸送</SharedGroupTitle>
        <div className={`shared-table shared-table--settlers-${settlers.length}`}>
          <span />
          {settlers.map((_, index) => (
            <CivilizationLabel icon="transport" key={index}>
              開拓隊 {index + 1}
            </CivilizationLabel>
          ))}
          {[
            ['trade', '商業点', 'trade'],
            ['production', '生産点', 'production'],
            ['culture', '文化力', 'culture'],
          ].map(([field, label, icon]) => (
            <div className="shared-table-row" key={field}>
              <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
              {settlers.map((settler, index) => (
                <BoardCounter
                  key={`${field}-${index}`}
                  label={`${player.name}の開拓隊${index + 1}の${label}`}
                  onAdjust={(direction) =>
                    onAdjustValue(player.id, 'settler', String(index), field, direction)
                  }
                  pending={pending}
                  value={settler[field]}
                />
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="shared-board-group">
        <SharedGroupTitle icon="village">郊外産出</SharedGroupTitle>
        <div className="shared-table shared-table--cities">
          <span />
          {CIVILIZATION_CITY_KEYS.map((city) => (
            <CivilizationLabel icon={city.icon} key={city.id}>
              {city.label}
            </CivilizationLabel>
          ))}
          {[
            ['culture', '文化力', 'culture'],
            ['trade', '商業力', 'trade'],
            ['production', '基礎生産力', 'production'],
          ].map(([field, label, icon]) => (
            <div className="shared-table-row" key={field}>
              <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
              {CIVILIZATION_CITY_KEYS.map((city) => (
                <BoardCounter
                  key={city.id}
                  label={`${player.name}の${city.label}の${label}`}
                  onAdjust={(direction) =>
                    onAdjustValue(player.id, 'outskirts', city.id, field, direction)
                  }
                  pending={pending}
                  value={player.outskirts[city.id][field]}
                />
              ))}
            </div>
          ))}
          {[
            ['caravan', '隊商', 'trade'],
            ['buildingPlan', '建設計画', 'building'],
          ].map(([field, label, icon]) => (
            <div className="shared-table-row shared-toggle-row" key={field}>
              <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
              {CIVILIZATION_CITY_KEYS.map((city) => (
                <label key={city.id}>
                  <input
                    checked={player.outskirts[city.id][field]}
                    disabled={pending}
                    onChange={() => onToggleFlag(player.id, city.id, field)}
                    type="checkbox"
                  />
                  <span className="sr-only">{`${player.name}の${city.label}の${label}`}</span>
                </label>
              ))}
            </div>
          ))}
          <div className="shared-table-row shared-result-row">
            <CivilizationLabel icon="production">生産点</CivilizationLabel>
            {CIVILIZATION_CITY_KEYS.map((city) => (
              <strong key={city.id}>{cityProductionTotal(player, city.id)}</strong>
            ))}
          </div>
          <div className="shared-table-row shared-result-row">
            <CivilizationLabel icon="culture">文化点</CivilizationLabel>
            {CIVILIZATION_CITY_KEYS.map((city) => (
              <strong key={city.id}>{cityCultureTotal(player, city.id)}</strong>
            ))}
          </div>
          <div className="shared-table-row shared-result-row">
            <CivilizationLabel icon="trade">商業点</CivilizationLabel>
            <span />
            <strong>{totalTrade(player)}</strong>
            <span />
          </div>
        </div>
      </section>

      <section className="shared-board-group">
        <SharedGroupTitle icon="combat">軍隊 &amp; 開拓隊</SharedGroupTitle>
        <div className="shared-three-column">
          {[
            ['travelSpeed', '移動力', 'movement', 2, 1],
            ['stackingLimit', 'スタック', 'stacking', 2, 1],
            ['combatBonus', '戦闘ボーナス', 'combat', 0, 2],
          ].map(([field, label, icon, minimum, step]) => (
            <div className="board-metric" key={field}>
              <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
              <BoardCounter
                label={`${player.name}の${label}`}
                minimum={minimum}
                onAdjust={(direction) =>
                  onAdjustValue(player.id, 'military', null, field, direction)
                }
                pending={pending}
                step={step}
                value={player[field]}
              />
            </div>
          ))}
        </div>
      </section>
    </article>
  )
}

function SessionRoom({
  channelStatus,
  onAdjustValue,
  onEnd,
  onToggleFlag,
  onUpdateIdentity,
  pending,
  session,
}) {
  const players = boardPlayers(session.state_json)
  const hasDetailedBoard = players.every(
    (player) =>
      player.turnBonus &&
      player.outskirts &&
      Array.isArray(player.settlers) &&
      player.settlers.length >= 2,
  )

  return (
    <section className="session-room active-game-room" aria-label="共有 Civilization 盤面">
      <div className="room-header">
        <div>
          <p className="panel-label">SHARED SESSION</p>
          <h2>Civilization 共有盤面</h2>
          <p className="counter-note">参加者: {session.member_name}</p>
        </div>
        <p className={`realtime-state is-${channelStatus.phase}`}>
          {channelStatus.message}
        </p>
      </div>

      <SessionCodeDisplay joinCode={session.join_code} />

      {hasDetailedBoard ? (
        <div className="shared-players">
          {players.map((player, index) => (
            <SharedPlayerCard
              color={CIVILIZATION_PLAYER_COLORS[index]}
              key={player.id}
              onAdjustValue={onAdjustValue}
              onToggleFlag={onToggleFlag}
              onUpdateIdentity={onUpdateIdentity}
              pending={pending}
              player={player}
            />
          ))}
        </div>
      ) : (
        <p className="legacy-board-message">
          このセッションの盤面データを表示できません。新しいセッションを作成してください。
        </p>
      )}
      {session.is_host && (
        <>
          <HostMemberPanel sessionId={session.session_id} />
          <HostRejoinPanel sessionId={session.session_id} />
          <EndSessionButton onEnd={onEnd} pending={pending} />
        </>
      )}
    </section>
  )
}

function App() {
  const [session, setSession] = useState(null)
  const [rejoinRequest, setRejoinRequest] = useState(null)
  const [storedHostSession, setStoredHostSession] = useState(() =>
    loadStoredHostSession(),
  )
  const [captchaToken, setCaptchaToken] = useState('')
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0)
  const [authenticationConfirmed, setAuthenticationConfirmed] = useState(false)
  const [requestStatus, setRequestStatus] = useState({
    busy: false,
    phase: '',
    message: '',
  })
  const [channelStatus, setChannelStatus] = useState({
    phase: 'pending',
    message: 'セッション参加後に接続します。',
  })

  function resetTurnstileChallenge() {
    if (!isTurnstileConfigured) {
      return
    }

    setCaptchaToken('')
    setTurnstileResetSignal((current) => current + 1)
  }

  function removeStoredHostSession() {
    clearStoredHostSession()
    setStoredHostSession(null)
  }

  function rememberHostSession(nextSession) {
    if (!nextSession?.is_host || !nextSession.join_code) {
      return true
    }

    const savedSession = {
      joinCode: nextSession.join_code,
      sessionId: nextSession.session_id,
    }
    const saved = saveStoredHostSession(savedSession)

    if (saved) {
      setStoredHostSession(savedSession)
    }

    return saved
  }

  useEffect(() => {
    let disposed = false

    hasAuthenticationSession()
      .then((hasSession) => {
        if (!disposed && hasSession) {
          setAuthenticationConfirmed(true)
        }
      })
      .catch(() => undefined)

    return () => {
      disposed = true
    }
  }, [])

  useEffect(() => {
    if (!session?.channel_topic) {
      return undefined
    }

    let disposed = false
    let unsubscribe

    setChannelStatus({
      phase: 'pending',
      message: '接続しています...',
    })

    function returnFromEndedSession() {
      if (session.is_host) {
        removeStoredHostSession()
      }

      setSession(null)
      setRejoinRequest(null)
      setChannelStatus({
        phase: 'pending',
        message: 'セッション参加後に接続します。',
      })
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: session.is_host
          ? '共有セッションを終了しました。'
          : 'ホストが共有セッションを終了しました。入口画面へ戻りました。',
      })
    }

    function applyState(nextState) {
      if (isEndedSessionState(nextState)) {
        returnFromEndedSession()
        return
      }

      setSession((current) => {
        return mergeNewerSessionState(current, nextState)
      })
    }

    async function reloadCurrentState() {
      try {
        const latestState = await loadSharedSessionState(session.session_id)

        if (!disposed) {
          applyState(latestState)
        }
      } catch (error) {
        if (!disposed) {
          setChannelStatus({
            phase: 'error',
            message: `最新状態の取得に失敗しました: ${error.message}`,
          })
        }
      }
    }

    async function connectRealtime() {
      try {
        const cleanup = await subscribeToSharedSession(
          session.channel_topic,
          (payload) => {
            if (!disposed && payload.session_id === session.session_id) {
              applyState(payload)
            }
          },
          (status) => {
            if (disposed) {
              return
            }

            if (status === 'SUBSCRIBED') {
              setChannelStatus({
                phase: 'success',
                message: '接続済み',
              })
              reloadCurrentState()
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              setChannelStatus({
                phase: 'error',
                message: '接続に失敗しました。',
              })
            }
          },
        )

        if (disposed) {
          cleanup()
        } else {
          unsubscribe = cleanup
        }
      } catch (error) {
        if (!disposed) {
          setChannelStatus({
            phase: 'error',
            message: `接続に失敗しました: ${error.message}`,
          })
        }
      }
    }

    connectRealtime()

    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [session?.channel_topic, session?.session_id])

  async function handleCreateSession(hostName, maxMembers) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: 'セッションを作成しています...',
    })

    try {
      const createdSession = await createSharedSession(
        hostName,
        maxMembers,
        captchaToken,
      )
      setAuthenticationConfirmed(true)
      setSession(createdSession)
      const recoverySaved = rememberHostSession(createdSession)
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: recoverySaved
          ? '共有セッションを作成しました。参加コードをゲストへ伝えてください。'
          : '共有セッションを作成しました。復帰情報を保存できないため、参加コードを控えてください。',
      })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: createSessionErrorMessage(error.message),
      })
    } finally {
      if (captchaToken) {
        resetTurnstileChallenge()
      }
    }
  }

  async function handleJoinSession(joinCode, memberName) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: 'セッションに参加しています...',
    })

    try {
      const joinedSession = await joinSharedSession(
        joinCode,
        memberName,
        captchaToken,
      )
      setAuthenticationConfirmed(true)
      const nextSession = { ...joinedSession, join_code: joinCode }
      setSession(nextSession)
      rememberHostSession(nextSession)
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: '共有セッションへ参加しました。',
      })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: joinSessionErrorMessage(error.message),
      })
    } finally {
      if (captchaToken) {
        resetTurnstileChallenge()
      }
    }
  }

  async function handleResumeHostSession() {
    if (!storedHostSession) {
      return
    }

    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: '開催中のセッションへ戻っています...',
    })

    try {
      if (!(await hasAuthenticationSession())) {
        throw new Error(
          '作成時のブラウザ認証情報がありません。保存情報を削除し、新しいセッションを作成してください。',
        )
      }

      const resumedSession = await resumeHostSession(storedHostSession.sessionId)

      if (isEndedSessionState(resumedSession)) {
        removeStoredHostSession()
        setRequestStatus({
          busy: false,
          phase: 'error',
          message: '保存されていたセッションは終了しています。',
        })
        return
      }

      setAuthenticationConfirmed(true)
      setSession({ ...resumedSession, join_code: storedHostSession.joinCode })
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: '開催中のセッションへ戻りました。',
      })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `セッションへの復帰に失敗しました: ${error.message}`,
      })
    }
  }

  async function handleRequestRejoin(joinCode, memberName) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: '再参加申請を送信しています...',
    })

    try {
      const request = await requestRejoin(joinCode, memberName, captchaToken)
      setAuthenticationConfirmed(true)
      setRejoinRequest({ ...request, join_code: joinCode })
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: '再参加申請を送信しました。ホストの承認を待ってください。',
      })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: rejoinRequestErrorMessage(error.message),
      })
    } finally {
      if (captchaToken) {
        resetTurnstileChallenge()
      }
    }
  }

  async function handleCheckRejoinRequest(requestId) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: '承認状態を確認しています...',
    })

    try {
      const result = await checkRejoinRequest(requestId)

      if (result.request_status === 'approved') {
        setSession({ ...result, join_code: rejoinRequest.join_code })
        setRejoinRequest(null)
        setRequestStatus({
          busy: false,
          phase: 'success',
          message: '再参加が承認されました。新しい端末へ操作権限を移管しました。',
        })
      } else if (result.request_status === 'rejected') {
        setRejoinRequest(null)
        setRequestStatus({
          busy: false,
          phase: 'error',
          message: '再参加申請はホストにより却下されました。',
        })
      } else {
        setRequestStatus({
          busy: false,
          phase: 'pending',
          message: '承認待ちです。ホストに申請の確認を依頼してください。',
        })
      }
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `承認状態の確認に失敗しました: ${error.message}`,
      })
    }
  }

  async function handleAdjustBoardValue(
    playerId,
    scope,
    target,
    field,
    direction,
  ) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: '値を更新しています...',
    })

    try {
      const nextState = await adjustBoardValue(
        session.session_id,
        playerId,
        scope,
        target,
        field,
        direction,
      )
      setSession((current) => mergeNewerSessionState(current, nextState))
      setRequestStatus({ busy: false, phase: '', message: '' })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `値の更新に失敗しました: ${error.message}`,
      })
    }
  }

  async function handleToggleBoardFlag(playerId, cityId, field) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: 'チェック項目を更新しています...',
    })

    try {
      const nextState = await toggleBoardFlag(
        session.session_id,
        playerId,
        cityId,
        field,
      )
      setSession((current) => mergeNewerSessionState(current, nextState))
      setRequestStatus({ busy: false, phase: '', message: '' })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `チェック項目の更新に失敗しました: ${error.message}`,
      })
    }
  }

  async function handleUpdateBoardIdentity(playerId, field, value) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: 'プレイヤー情報を更新しています...',
    })

    try {
      const nextState = await updateBoardPlayerIdentity(
        session.session_id,
        playerId,
        field,
        value,
      )
      setSession((current) => mergeNewerSessionState(current, nextState))
      setRequestStatus({ busy: false, phase: '', message: '' })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `プレイヤー情報の更新に失敗しました: ${error.message}`,
      })
    }
  }

  async function handleStartGame(gamePlayerCount) {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: 'ゲームを開始しています...',
    })

    try {
      const startedSession = await startSharedGame(
        session.session_id,
        gamePlayerCount,
      )
      setSession((current) => mergeNewerSessionState(current, startedSession))
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: `${gamePlayerCount}人のゲームを開始しました。`,
      })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `ゲーム開始に失敗しました: ${error.message}`,
      })
    }
  }

  async function handleEndSession() {
    setRequestStatus({
      busy: true,
      phase: 'pending',
      message: 'セッションを終了しています...',
    })

    try {
      await endSharedSession(session.session_id)
      if (session.is_host) {
        removeStoredHostSession()
      }
      setSession(null)
      setRejoinRequest(null)
      setChannelStatus({
        phase: 'pending',
        message: 'セッション参加後に接続します。',
      })
      setRequestStatus({
        busy: false,
        phase: 'success',
        message: '共有セッションを終了しました。',
      })
    } catch (error) {
      setRequestStatus({
        busy: false,
        phase: 'error',
        message: `セッション終了に失敗しました: ${error.message}`,
      })
    }
  }

  return (
    <main className="shared-app">
      <header className="hero">
        <h1>
          <span className="brand-small">SID MEIER&apos;S</span>
          <span className="brand-title">CIVILIZATION</span>
          <span className="brand-mode">SHARED</span>
        </h1>
        <p className="hero-description">
          同じ盤面を複数端末で操作できます
        </p>
      </header>

      {!session && !rejoinRequest && (
        <>
          {isTurnstileConfigured && !authenticationConfirmed && (
            <TurnstileChallenge
              onTokenChange={setCaptchaToken}
              resetSignal={turnstileResetSignal}
            />
          )}
          {storedHostSession && (
            <HostResumePanel
              busy={requestStatus.busy}
              onDismiss={removeStoredHostSession}
              onResume={handleResumeHostSession}
              storedSession={storedHostSession}
            />
          )}
          <section className="entry-grid" aria-label="セッション操作">
            <HostPanel
              busy={requestStatus.busy}
              onCreate={handleCreateSession}
            />
            <GuestPanel
              busy={requestStatus.busy}
              onJoin={handleJoinSession}
              onRequestRejoin={handleRequestRejoin}
            />
          </section>
        </>
      )}

      {requestStatus.message && (
        <section
          className={`connection-message is-${requestStatus.phase}`}
          aria-live="polite"
        >
          <p>{requestStatus.message}</p>
        </section>
      )}

      {session?.session_status === 'active' ? (
        <SessionRoom
          channelStatus={channelStatus}
          onAdjustValue={handleAdjustBoardValue}
          onEnd={handleEndSession}
          onToggleFlag={handleToggleBoardFlag}
          onUpdateIdentity={handleUpdateBoardIdentity}
          pending={requestStatus.busy}
          session={session}
        />
      ) : session ? (
        <SessionLobby
          channelStatus={channelStatus}
          onEnd={handleEndSession}
          onStart={handleStartGame}
          pending={requestStatus.busy}
          session={session}
        />
      ) : rejoinRequest ? (
        <RejoinWaiting
          busy={requestStatus.busy}
          onCheck={handleCheckRejoinRequest}
          request={rejoinRequest}
        />
      ) : (
        <section className="rules-card" aria-label="共有セッションのルール">
          <h2>参加ルール</h2>
          <div className="rule-list">
            <p>
              <strong>CODE</strong>
              ランダムな4桁数字
            </p>
            <p>
              <strong>JOIN</strong>
              作成から{JOIN_WINDOW_MINUTES}分以内
            </p>
            <p>
              <strong>CAPACITY</strong>
              端末上限はホストが指定
            </p>
            <p>
              <strong>REJOIN</strong>
              期限後はホスト承認で端末を移管
            </p>
          </div>
        </section>
      )}
    </main>
  )
}

export default App
