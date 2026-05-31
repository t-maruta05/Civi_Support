import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const STORAGE_KEY = 'board-counter.civilization.v1'

let App
let RESET_CONFIRM_MESSAGE
let vite

function createStoredBoard(playerOverrides = {}) {
  return {
    players: [
      {
        id: 'player-1',
        name: 'Player 1',
        civ: 'アメリカ',
        ...playerOverrides,
      },
    ],
  }
}

function renderBoard(board) {
  globalThis.window.localStorage = {
    getItem(key) {
      return key === STORAGE_KEY ? JSON.stringify(board) : null
    },
    setItem() {},
  }

  return renderToStaticMarkup(createElement(App))
}

before(async () => {
  globalThis.window = { localStorage: null }
  vite = await createServer({
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
  })

  const appModule = await vite.ssrLoadModule('/src/App.jsx')
  App = appModule.default
  RESET_CONFIRM_MESSAGE = appModule.RESET_CONFIRM_MESSAGE
})

after(async () => {
  await vite.close()
  delete globalThis.window
})

test('initial lower-bound counters disable their decrease buttons', () => {
  const html = renderBoard(createStoredBoard())

  assert.match(html, /aria-label="文化点を1減らす" disabled=""/)
  assert.match(html, /aria-label="Player 1の共通生産ボーナスを1減らす" disabled=""/)
  assert.match(html, /aria-label="移動力を1減らす" disabled=""/)
  assert.match(html, /aria-label="スタックを1減らす" disabled=""/)
  assert.match(html, /aria-label="戦闘ボーナスを2減らす" disabled=""/)
})

test('counters above their lower bound allow decreasing', () => {
  const html = renderBoard(
    createStoredBoard({
      turnBonus: { culture: 1, trade: 0 },
      commonProduction: 1,
      travelSpeed: 3,
      stackingLimit: 3,
      combatBonus: 2,
    }),
  )

  assert.doesNotMatch(html, /aria-label="文化点を1減らす" disabled=""/)
  assert.doesNotMatch(html, /aria-label="Player 1の共通生産ボーナスを1減らす" disabled=""/)
  assert.doesNotMatch(html, /aria-label="移動力を1減らす" disabled=""/)
  assert.doesNotMatch(html, /aria-label="スタックを1減らす" disabled=""/)
  assert.doesNotMatch(html, /aria-label="戦闘ボーナスを2減らす" disabled=""/)
})

test('player actions expose player-specific accessible labels', () => {
  const html = renderBoard(createStoredBoard())

  assert.match(html, /aria-label="Player 1の詳細を折りたたむ"/)
  assert.match(html, /aria-label="Player 1を削除"/)
})

test('reset confirmation message describes returning to initial values', () => {
  assert.equal(RESET_CONFIRM_MESSAGE, 'すべての値とチェックを初期状態に戻しますか？')
})
