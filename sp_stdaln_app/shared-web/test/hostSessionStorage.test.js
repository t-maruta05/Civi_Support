import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HOST_SESSION_STORAGE_KEY,
  clearStoredHostSession,
  loadStoredHostSession,
  saveStoredHostSession,
} from '../src/hostSessionStorage.js'

function createStorage() {
  const values = new Map()

  return {
    getItem(key) {
      return values.get(key) ?? null
    },
    removeItem(key) {
      values.delete(key)
    },
    setItem(key, value) {
      values.set(key, value)
    },
  }
}

const storedSession = {
  sessionId: '123e4567-e89b-12d3-a456-426614174000',
  joinCode: '0123',
}

test('host resume data stores only session id and join code', () => {
  const storage = createStorage()

  assert.equal(saveStoredHostSession(storedSession, storage), true)
  assert.deepEqual(loadStoredHostSession(storage), storedSession)
})

test('invalid host resume data is ignored and cleared', () => {
  const storage = createStorage()
  storage.setItem(HOST_SESSION_STORAGE_KEY, '{"joinCode":"1234"}')

  assert.equal(loadStoredHostSession(storage), null)
  assert.equal(storage.getItem(HOST_SESSION_STORAGE_KEY), null)
})

test('host resume data can be removed after session end', () => {
  const storage = createStorage()
  saveStoredHostSession(storedSession, storage)

  clearStoredHostSession(storage)

  assert.equal(loadStoredHostSession(storage), null)
})
