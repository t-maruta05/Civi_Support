import assert from 'node:assert/strict'
import test from 'node:test'
import {
  boardPlayers,
  cityCultureTotal,
  cityProductionTotal,
  totalTrade,
  visibleSettlers,
} from '../src/civilizationBoard.js'

const player = {
  commonProduction: 1,
  outskirts: {
    capital: { trade: 2, production: 3, caravan: true, buildingPlan: true },
    first: { trade: 1, production: 0, caravan: false, buildingPlan: false },
    second: { trade: 0, production: 0, caravan: false, buildingPlan: false },
  },
  settlers: [{ trade: 2 }, { trade: 1 }, { trade: 4 }],
}

test('board players are read from session state only when present', () => {
  assert.deepEqual(boardPlayers({ players: [player] }), [player])
  assert.deepEqual(boardPlayers({}), [])
})

test('city production includes building plan, caravan and common bonus', () => {
  assert.equal(cityProductionTotal(player, 'capital'), 9)
})

test('total trade combines city output and settlers', () => {
  assert.equal(totalTrade(player), 6)
})

test('Rome uses its third settler in transport totals', () => {
  const romanPlayer = { ...player, civ: 'ローマ' }

  assert.equal(visibleSettlers(romanPlayer).length, 3)
  assert.equal(totalTrade(romanPlayer), 10)
})

test('city culture output includes the base point', () => {
  const culturePlayer = {
    ...player,
    outskirts: {
      ...player.outskirts,
      capital: { ...player.outskirts.capital, culture: 2 },
    },
  }

  assert.equal(cityCultureTotal(culturePlayer, 'capital'), 3)
})
