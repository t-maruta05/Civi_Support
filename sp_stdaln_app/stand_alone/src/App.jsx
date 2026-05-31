import { useEffect, useState } from 'react'
import { usePersistentHistory } from './hooks/usePersistentHistory.js'

const CIVILIZATION_STORAGE_KEY = 'board-counter.civilization.v1'
const INITIAL_CIVILIZATION_BOARD = { players: [] }
export const RESET_CONFIRM_MESSAGE = 'すべての値とチェックを初期状態に戻しますか？'
const CIVILIZATION_CIVS = [
  'アメリカ',
  '中国',
  'エジプト',
  'ドイツ',
  'ローマ',
  'ロシア',
  'アラビア',
  'ギリシャ',
  'インド',
  'スペイン',
  'アステカ',
  'イギリス',
  'フランス',
  '日本',
  'モンゴル',
  'ズールー',
]
const CIVILIZATION_CITY_KEYS = [
  { id: 'capital', icon: 'capitol', label: '首都' },
  { id: 'first', icon: 'village', label: '第一' },
  { id: 'second', icon: 'village', label: '第二' },
]
const CIVILIZATION_PLAYER_COLORS = ['#4a6fa5', '#a54a4a', '#4aa56a', '#a59a4a']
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

function createId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function normalizeCivilizationBoard(value) {
  if (!value || !Array.isArray(value.players)) {
    return INITIAL_CIVILIZATION_BOARD
  }

  const players = value.players.flatMap((player) => {
    if (!player || typeof player.id !== 'string' || typeof player.name !== 'string' || !player.name.trim()) {
      return []
    }

    return [normalizeCivilizationPlayer(player)]
  })

  return { players }
}

function nonNegativeValue(value, fallback = 0) {
  return Number.isSafeInteger(value) ? Math.max(0, value) : fallback
}

function valueAtLeastTwo(value) {
  return Number.isSafeInteger(value) ? Math.max(2, value) : 2
}

function createOutskirtsCity() {
  return {
    culture: 0,
    trade: 0,
    production: 0,
    caravan: false,
    buildingPlan: false,
  }
}

function createCivilizationPlayer(name = 'Player') {
  return {
    id: createId(),
    name,
    civ: CIVILIZATION_CIVS[0],
    turnBonus: {
      culture: 0,
      trade: 0,
    },
    commonProduction: 0,
    outskirts: {
      capital: createOutskirtsCity(),
      first: createOutskirtsCity(),
      second: createOutskirtsCity(),
    },
    settlers: [
      { trade: 0, production: 0, culture: 0 },
      { trade: 0, production: 0, culture: 0 },
    ],
    travelSpeed: 2,
    stackingLimit: 2,
    combatBonus: 0,
  }
}

function legacyItemValue(player, sectionNames, itemNames) {
  if (!Array.isArray(player.sections)) {
    return undefined
  }

  for (const sectionName of sectionNames) {
    const section = player.sections.find((item) => item.name === sectionName)
    const item = section?.items?.find((current) => itemNames.includes(current.name))

    if (Number.isSafeInteger(item?.value)) {
      return item.value
    }
  }

  return undefined
}

function normalizeOutskirtsCity(city, legacyProduction) {
  return {
    culture: nonNegativeValue(city?.culture),
    trade: nonNegativeValue(city?.trade),
    production: nonNegativeValue(city?.production, nonNegativeValue(legacyProduction)),
    caravan: city?.caravan === true,
    buildingPlan: city?.buildingPlan === true,
  }
}

function normalizeSettler(settler) {
  return {
    trade: nonNegativeValue(settler?.trade),
    production: nonNegativeValue(settler?.production),
    culture: nonNegativeValue(settler?.culture),
  }
}

function normalizeCivilizationPlayer(player) {
  const normalized = createCivilizationPlayer(player.name)
  const savedSettlers = Array.isArray(player.settlers) ? player.settlers : []

  return {
    ...normalized,
    id: player.id,
    civ: CIVILIZATION_CIVS.includes(player.civ) ? player.civ : normalized.civ,
    turnBonus: {
      culture: nonNegativeValue(player.turnBonus?.culture),
      trade: nonNegativeValue(
        player.turnBonus?.trade,
        nonNegativeValue(legacyItemValue(player, ['交易', '商業'], ['交易点', '商業点'])),
      ),
    },
    commonProduction: nonNegativeValue(player.commonProduction),
    outskirts: {
      capital: normalizeOutskirtsCity(
        player.outskirts?.capital,
        legacyItemValue(player, ['生産', '生産点'], ['首都']),
      ),
      first: normalizeOutskirtsCity(
        player.outskirts?.first,
        legacyItemValue(player, ['生産', '生産点'], ['第一都市']),
      ),
      second: normalizeOutskirtsCity(
        player.outskirts?.second,
        legacyItemValue(player, ['生産', '生産点'], ['第二都市']),
      ),
    },
    settlers: [normalizeSettler(savedSettlers[0]), normalizeSettler(savedSettlers[1])],
    travelSpeed: valueAtLeastTwo(
      player.travelSpeed ?? legacyItemValue(player, ['移動', '軍隊・開拓'], ['移動速度', '移動力']),
    ),
    stackingLimit: valueAtLeastTwo(
      player.stackingLimit ?? legacyItemValue(player, ['移動', '軍隊・開拓'], ['スタック上限', 'スタック']),
    ),
    combatBonus: nonNegativeValue(player.combatBonus),
  }
}

function updatePlayer(board, playerId, transform) {
  let changed = false
  const players = board.players.map((player) => {
    if (player.id !== playerId) {
      return player
    }

    const nextPlayer = transform(player)
    changed = nextPlayer !== player
    return nextPlayer
  })

  return changed ? { ...board, players } : board
}

function EditableName({ ariaLabel, value, onCommit }) {
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  function commitName() {
    const nextName = draft.trim()

    if (!nextName) {
      setDraft(value)
      return
    }

    if (nextName !== value && onCommit(nextName) === false) {
      setDraft(value)
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter') {
      event.currentTarget.blur()
    }

    if (event.key === 'Escape') {
      setDraft(value)
      event.currentTarget.blur()
    }
  }

  return (
    <input
      aria-label={ariaLabel}
      className="name-input"
      onBlur={commitName}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={handleKeyDown}
      value={draft}
    />
  )
}

function HistoryActions({ canRedo, canUndo, disableReset, onRedo, onReset, onUndo }) {
  return (
    <div className="history-actions" aria-label="履歴操作">
      <button disabled={!canUndo} onClick={onUndo} type="button">
        戻す
      </button>
      <button disabled={!canRedo} onClick={onRedo} type="button">
        進む
      </button>
      <button className="secondary-button" disabled={disableReset} onClick={onReset} type="button">
        値をリセット
      </button>
    </div>
  )
}

function CivilizationAdjustButtons({ disableDecrease = false, label, onAdjust, step = 1 }) {
  return (
    <div className="civilization-buttons">
      <button aria-label={`${label}を${step}増やす`} onClick={() => onAdjust(1)} type="button">
        +
      </button>
      <button
        aria-label={`${label}を${step}減らす`}
        disabled={disableDecrease}
        onClick={() => onAdjust(-1)}
        type="button"
      >
        -
      </button>
    </div>
  )
}

function CivilizationIcon({ icon }) {
  return <img alt="" aria-hidden="true" className="civilization-icon" src={CIVILIZATION_ICON_PATHS[icon]} />
}

function CivilizationLabel({ children, icon }) {
  return (
    <span className="civilization-label">
      {icon && <CivilizationIcon icon={icon} />}
      {children}
    </span>
  )
}

function CivilizationGroupTitle({ children, icon }) {
  return (
    <h3 className="civilization-group-title">
      <CivilizationIcon icon={icon} />
      {children}
    </h3>
  )
}

function CivilizationMetric({ className = '', icon, label, minimum = 0, onAdjust, step = 1, value }) {
  return (
    <div className={`civilization-metric ${className}`.trim()}>
      <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
      <div className="civilization-value">{value}</div>
      <CivilizationAdjustButtons
        disableDecrease={value <= minimum}
        label={label}
        onAdjust={onAdjust}
        step={step}
      />
    </div>
  )
}

function CivilizationPlayerCard({
  color,
  onAdjustCommonProduction,
  onAdjustMilitary,
  onAdjustOutskirts,
  onAdjustSettler,
  onAdjustTurnBonus,
  onChangeCivilization,
  onDeletePlayer,
  onRenamePlayer,
  onToggleOutskirts,
  player,
}) {
  const [isCollapsed, setIsCollapsed] = useState(false)
  const detailsId = `civilization-details-${player.id}`
  const totalTrade =
    CIVILIZATION_CITY_KEYS.reduce((sum, city) => sum + player.outskirts[city.id].trade, 0) +
    player.settlers.reduce((sum, settler) => sum + settler.trade, 0)

  function productionTotal(city) {
    const outskirts = player.outskirts[city.id]
    return outskirts.production * (outskirts.buildingPlan ? 2 : 1) + (outskirts.caravan ? 2 : 0) + player.commonProduction
  }

  return (
    <article
      className={isCollapsed ? 'civilization-card is-collapsed' : 'civilization-card'}
      style={{ '--player-accent': color }}
    >
      <header className="civilization-player-header">
        <EditableName
          ariaLabel={`${player.name}の名前`}
          onCommit={(name) => onRenamePlayer(player.id, name)}
          value={player.name}
        />
        <select
          aria-label={`${player.name}の文明`}
          className="civilization-select"
          onChange={(event) => onChangeCivilization(player.id, event.target.value)}
          value={player.civ}
        >
          {CIVILIZATION_CIVS.map((civilization) => (
            <option key={civilization} value={civilization}>
              {civilization}
            </option>
          ))}
        </select>
        <div className="player-actions">
          <button
            aria-label={`${player.name}の詳細を${isCollapsed ? '開く' : '折りたたむ'}`}
            aria-controls={detailsId}
            aria-expanded={!isCollapsed}
            className="secondary-button collapse-button"
            onClick={() => setIsCollapsed((current) => !current)}
            type="button"
          >
            {isCollapsed ? '開く' : '折りたたむ'}
          </button>
          <button
            aria-label={`${player.name}を削除`}
            className="danger-button"
            onClick={() => onDeletePlayer(player)}
            type="button"
          >
            削除
          </button>
        </div>
      </header>
      <div className="civilization-details" hidden={isCollapsed} id={detailsId}>
        <section className="civilization-group">
          <CivilizationGroupTitle icon="culture">ターン開始ボーナス</CivilizationGroupTitle>
          <div className="civilization-two-column">
            <CivilizationMetric
              icon="culture"
              label="文化点"
              onAdjust={(delta) => onAdjustTurnBonus(player.id, 'culture', delta)}
              value={player.turnBonus.culture}
            />
            <CivilizationMetric
              icon="trade"
              label="商業点"
              onAdjust={(delta) => onAdjustTurnBonus(player.id, 'trade', delta)}
              value={player.turnBonus.trade}
            />
          </div>
        </section>

        <section className="civilization-group">
          <CivilizationGroupTitle icon="production">共通生産ボーナス</CivilizationGroupTitle>
          <div className="civilization-horizontal-counter">
            <button
              aria-label={`${player.name}の共通生産ボーナスを1増やす`}
              onClick={() => onAdjustCommonProduction(player.id, 1)}
              type="button"
            >
              +
            </button>
            <span className="civilization-value">{player.commonProduction}</span>
            <button
              aria-label={`${player.name}の共通生産ボーナスを1減らす`}
              disabled={player.commonProduction <= 0}
              onClick={() => onAdjustCommonProduction(player.id, -1)}
              type="button"
            >
              -
            </button>
          </div>
        </section>

        <section className="civilization-group">
          <CivilizationGroupTitle icon="transport">輸送</CivilizationGroupTitle>
          <div className="civilization-grid civilization-grid--settlers">
            <span />
            <CivilizationLabel icon="transport">開拓隊1</CivilizationLabel>
            <CivilizationLabel icon="transport">開拓隊2</CivilizationLabel>
            {[
              ['trade', '商業点', 'trade'],
              ['production', '生産点', 'production'],
              ['culture', '文化点', 'culture'],
            ].map(([field, label, icon]) => (
              <div className="civilization-grid-row" key={field}>
                <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
                {player.settlers.map((settler, index) => (
                  <CivilizationMetric
                    className="civilization-metric--compact"
                    key={`${field}-${index}`}
                    label={`開拓隊${index + 1}の${label}`}
                    onAdjust={(delta) => onAdjustSettler(player.id, index, field, delta)}
                    value={settler[field]}
                  />
                ))}
              </div>
            ))}
          </div>
        </section>

        <section className="civilization-group">
          <CivilizationGroupTitle icon="village">郊外産出</CivilizationGroupTitle>
          <div className="civilization-grid civilization-grid--outskirts">
            <span />
            {CIVILIZATION_CITY_KEYS.map((city) => (
              <CivilizationLabel icon={city.icon} key={city.id}>{city.label}</CivilizationLabel>
            ))}
            {[
              ['culture', '文化点', 'culture'],
              ['trade', '商業力', 'trade'],
              ['production', '基礎生産力', 'production'],
            ].map(([field, label, icon]) => (
              <div className="civilization-grid-row" key={field}>
                <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
                {CIVILIZATION_CITY_KEYS.map((city) => (
                  <CivilizationMetric
                    className="civilization-metric--compact"
                    key={city.id}
                    label={`${city.label}の${label}`}
                    onAdjust={(delta) => onAdjustOutskirts(player.id, city.id, field, delta)}
                    value={player.outskirts[city.id][field]}
                  />
                ))}
              </div>
            ))}
            {[
              ['caravan', '隊商', 'trade'],
              ['buildingPlan', '建設計画', 'building'],
            ].map(([field, label, icon]) => (
              <div className="civilization-grid-row civilization-grid-row--toggle" key={field}>
                <CivilizationLabel icon={icon}>{label}</CivilizationLabel>
                {CIVILIZATION_CITY_KEYS.map((city) => (
                  <label className="civilization-check" key={city.id}>
                    <input
                      checked={player.outskirts[city.id][field]}
                      onChange={() => onToggleOutskirts(player.id, city.id, field)}
                      type="checkbox"
                    />
                    <span className="sr-only">{`${city.label}の${label}`}</span>
                  </label>
                ))}
              </div>
            ))}
            <div className="civilization-grid-row civilization-results">
              <CivilizationLabel icon="production">生産点</CivilizationLabel>
              {CIVILIZATION_CITY_KEYS.map((city) => (
                <span className="civilization-value civilization-result" key={city.id}>
                  {productionTotal(city)}
                </span>
              ))}
            </div>
            <div className="civilization-grid-row civilization-results">
              <CivilizationLabel icon="trade">商業点</CivilizationLabel>
              <span />
              <span className="civilization-value civilization-result">{totalTrade}</span>
              <span />
            </div>
          </div>
        </section>

        <section className="civilization-group">
          <CivilizationGroupTitle icon="combat">軍隊 &amp; 開拓隊</CivilizationGroupTitle>
          <div className="civilization-three-column">
            <CivilizationMetric
              icon="movement"
              label="移動力"
              minimum={2}
              onAdjust={(delta) => onAdjustMilitary(player.id, 'travelSpeed', delta)}
              value={player.travelSpeed}
            />
            <CivilizationMetric
              icon="stacking"
              label="スタック"
              minimum={2}
              onAdjust={(delta) => onAdjustMilitary(player.id, 'stackingLimit', delta)}
              value={player.stackingLimit}
            />
            <CivilizationMetric
              icon="combat"
              label="戦闘ボーナス"
              onAdjust={(delta) => onAdjustMilitary(player.id, 'combatBonus', delta)}
              step={2}
              value={player.combatBonus}
            />
          </div>
        </section>
      </div>
    </article>
  )
}

function CivilizationBoard({ history }) {
  const { board, canRedo, canUndo, commit, redo, storageError, undo } = history
  const [playerCount, setPlayerCount] = useState('2')

  function handleStart(event) {
    event.preventDefault()
    const count = Number(playerCount)

    if (board.players.length > 0 && !window.confirm('現在の Civilization データを破棄して新しいゲームを開始しますか？')) {
      return
    }

    commit(() => ({
      players: Array.from({ length: count }, (_, index) => createCivilizationPlayer(`Player ${index + 1}`)),
    }))
  }

  function handleRenamePlayer(playerId, name) {
    commit((current) => updatePlayer(current, playerId, (player) => ({ ...player, name })))
    return true
  }

  function handleChangeCivilization(playerId, civ) {
    if (!CIVILIZATION_CIVS.includes(civ)) {
      return
    }

    commit((current) => updatePlayer(current, playerId, (player) => ({ ...player, civ })))
  }

  function handleDeletePlayer(player) {
    if (!window.confirm(`「${player.name}」を削除しますか？`)) {
      return
    }

    commit((current) => ({
      ...current,
      players: current.players.filter((item) => item.id !== player.id),
    }))
  }

  function handleAdjustTurnBonus(playerId, field, delta) {
    commit((current) =>
      updatePlayer(current, playerId, (player) => ({
        ...player,
        turnBonus: {
          ...player.turnBonus,
          [field]: nonNegativeValue(player.turnBonus[field] + delta),
        },
      })),
    )
  }

  function handleAdjustCommonProduction(playerId, delta) {
    commit((current) =>
      updatePlayer(current, playerId, (player) => ({
        ...player,
        commonProduction: nonNegativeValue(player.commonProduction + delta),
      })),
    )
  }

  function handleAdjustSettler(playerId, index, field, delta) {
    commit((current) =>
      updatePlayer(current, playerId, (player) => ({
        ...player,
        settlers: player.settlers.map((settler, currentIndex) =>
          currentIndex === index ? { ...settler, [field]: nonNegativeValue(settler[field] + delta) } : settler,
        ),
      })),
    )
  }

  function handleAdjustOutskirts(playerId, city, field, delta) {
    commit((current) =>
      updatePlayer(current, playerId, (player) => ({
        ...player,
        outskirts: {
          ...player.outskirts,
          [city]: {
            ...player.outskirts[city],
            [field]: nonNegativeValue(player.outskirts[city][field] + delta),
          },
        },
      })),
    )
  }

  function handleToggleOutskirts(playerId, city, field) {
    commit((current) =>
      updatePlayer(current, playerId, (player) => ({
        ...player,
        outskirts: {
          ...player.outskirts,
          [city]: {
            ...player.outskirts[city],
            [field]: !player.outskirts[city][field],
          },
        },
      })),
    )
  }

  function handleAdjustMilitary(playerId, field, delta) {
    commit((current) =>
      updatePlayer(current, playerId, (player) => ({
        ...player,
        [field]:
          field === 'combatBonus'
            ? nonNegativeValue(player[field] + delta * 2)
            : valueAtLeastTwo(player[field] + delta),
      })),
    )
  }

  const hasChangedValue = board.players.some((player) =>
    player.turnBonus.culture !== 0 ||
    player.turnBonus.trade !== 0 ||
    player.commonProduction !== 0 ||
    player.settlers.some((settler) => settler.trade !== 0 || settler.production !== 0 || settler.culture !== 0) ||
    CIVILIZATION_CITY_KEYS.some((city) => {
      const outskirts = player.outskirts[city.id]
      return outskirts.culture !== 0 || outskirts.trade !== 0 || outskirts.production !== 0 || outskirts.caravan || outskirts.buildingPlan
    }) ||
    player.travelSpeed !== 2 ||
    player.stackingLimit !== 2 ||
    player.combatBonus !== 0,
  )

  function handleReset() {
    if (!hasChangedValue || !window.confirm(RESET_CONFIRM_MESSAGE)) {
      return
    }

    commit((current) => ({
      ...current,
      players: current.players.map((player) => ({
        ...player,
        turnBonus: { culture: 0, trade: 0 },
        commonProduction: 0,
        outskirts: {
          capital: createOutskirtsCity(),
          first: createOutskirtsCity(),
          second: createOutskirtsCity(),
        },
        settlers: [
          { trade: 0, production: 0, culture: 0 },
          { trade: 0, production: 0, culture: 0 },
        ],
        travelSpeed: 2,
        stackingLimit: 2,
        combatBonus: 0,
      })),
    }))
  }

  return (
    <section className="civilization-screen">
      <header className="civilization-banner">
        <h2>Sid Meier&apos;s Civilization</h2>
      </header>

      <div className="civilization-toolbar">
        <form className="civilization-setup" onSubmit={handleStart}>
          <label htmlFor="civilization-player-count">プレイヤー数:</label>
          <select
            id="civilization-player-count"
            onChange={(event) => setPlayerCount(event.target.value)}
            value={playerCount}
          >
            {[1, 2, 3, 4].map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
          <button type="submit">開始</button>
        </form>
        <HistoryActions
          canRedo={canRedo}
          canUndo={canUndo}
          disableReset={!hasChangedValue}
          onRedo={redo}
          onReset={handleReset}
          onUndo={undo}
        />
      </div>

      {storageError && <StorageError />}

      {board.players.length === 0 ? (
        <EmptyState text="プレイヤー数を選択して開始してください。" />
      ) : (
        <section className="civilization-players" aria-label="Civilization カウント表">
          {board.players.map((player, index) => (
            <CivilizationPlayerCard
              key={player.id}
              color={CIVILIZATION_PLAYER_COLORS[index % CIVILIZATION_PLAYER_COLORS.length]}
              onAdjustCommonProduction={handleAdjustCommonProduction}
              onAdjustMilitary={handleAdjustMilitary}
              onAdjustOutskirts={handleAdjustOutskirts}
              onAdjustSettler={handleAdjustSettler}
              onAdjustTurnBonus={handleAdjustTurnBonus}
              onChangeCivilization={handleChangeCivilization}
              onDeletePlayer={handleDeletePlayer}
              onRenamePlayer={handleRenamePlayer}
              onToggleOutskirts={handleToggleOutskirts}
              player={player}
            />
          ))}
        </section>
      )}
    </section>
  )
}

function StorageError() {
  return (
    <p className="storage-error" role="alert">
      保存に失敗しました。ブラウザの保存領域を確認してください。
    </p>
  )
}

function EmptyState({ text }) {
  return (
    <section className="empty-state">
      <h2>プレイヤーが未登録です</h2>
      <p>{text}</p>
    </section>
  )
}

function App() {
  const civilizationHistory = usePersistentHistory(
    CIVILIZATION_STORAGE_KEY,
    INITIAL_CIVILIZATION_BOARD,
    normalizeCivilizationBoard,
  )

  return (
    <main className="app app--civilization">
      <CivilizationBoard history={civilizationHistory} />
    </main>
  )
}

export default App
