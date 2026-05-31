export const HOST_SESSION_STORAGE_KEY = 'civilization-shared.host-session.v1'

function normalizeHostSession(value) {
  if (
    !value ||
    typeof value.sessionId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.sessionId,
    ) ||
    typeof value.joinCode !== 'string' ||
    !/^\d{4}$/.test(value.joinCode)
  ) {
    return null
  }

  return {
    sessionId: value.sessionId,
    joinCode: value.joinCode,
  }
}

export function loadStoredHostSession(storage = globalThis.localStorage) {
  try {
    const rawValue = storage?.getItem(HOST_SESSION_STORAGE_KEY)

    if (!rawValue) {
      return null
    }

    const savedSession = normalizeHostSession(JSON.parse(rawValue))

    if (!savedSession) {
      storage.removeItem(HOST_SESSION_STORAGE_KEY)
    }

    return savedSession
  } catch {
    return null
  }
}

export function saveStoredHostSession(session, storage = globalThis.localStorage) {
  const savedSession = normalizeHostSession(session)

  if (!savedSession) {
    return false
  }

  try {
    storage?.setItem(HOST_SESSION_STORAGE_KEY, JSON.stringify(savedSession))
    return true
  } catch {
    return false
  }
}

export function clearStoredHostSession(storage = globalThis.localStorage) {
  try {
    storage?.removeItem(HOST_SESSION_STORAGE_KEY)
  } catch {
    return
  }
}
