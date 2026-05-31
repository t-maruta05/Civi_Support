export const CIVILIZATION_CITY_KEYS = [
  { id: 'capital', icon: 'capitol', label: '首都' },
  { id: 'first', icon: 'village', label: '第一' },
  { id: 'second', icon: 'village', label: '第二' },
]

export const CIVILIZATION_PLAYER_COLORS = [
  '#4a6fa5',
  '#a54a4a',
  '#4aa56a',
  '#a59a4a',
]

export const CIVILIZATION_CIVS = [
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

export function boardPlayers(stateJson) {
  return Array.isArray(stateJson?.players) ? stateJson.players : []
}

export function visibleSettlers(player) {
  return player.civ === 'ローマ' ? player.settlers.slice(0, 3) : player.settlers.slice(0, 2)
}

export function cityProductionTotal(player, cityId) {
  const city = player.outskirts[cityId]

  return (
    city.production * (city.buildingPlan ? 2 : 1) +
    (city.caravan ? 2 : 0) +
    player.commonProduction
  )
}

export function cityCultureTotal(player, cityId) {
  return player.outskirts[cityId].culture + 1
}

export function totalTrade(player) {
  const cityTrade = CIVILIZATION_CITY_KEYS.reduce(
    (sum, city) => sum + player.outskirts[city.id].trade,
    0,
  )
  const settlerTrade = visibleSettlers(player).reduce(
    (sum, settler) => sum + settler.trade,
    0,
  )

  return cityTrade + settlerTrade
}
