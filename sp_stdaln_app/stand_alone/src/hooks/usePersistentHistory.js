import { useCallback, useEffect, useReducer, useState } from 'react'

function loadBoard(storageKey, initialBoard, normalizeBoard) {
  try {
    const savedValue = window.localStorage.getItem(storageKey)
    return savedValue ? normalizeBoard(JSON.parse(savedValue)) : initialBoard
  } catch (error) {
    console.warn('Could not read saved board state.', error)
    return initialBoard
  }
}

function historyReducer(history, action) {
  if (action.type === 'commit') {
    const nextBoard = action.transform(history.present)

    if (nextBoard === history.present) {
      return history
    }

    return {
      past: [...history.past, history.present],
      present: nextBoard,
      future: [],
    }
  }

  if (action.type === 'undo' && history.past.length > 0) {
    const previous = history.past[history.past.length - 1]

    return {
      past: history.past.slice(0, -1),
      present: previous,
      future: [history.present, ...history.future],
    }
  }

  if (action.type === 'redo' && history.future.length > 0) {
    const next = history.future[0]

    return {
      past: [...history.past, history.present],
      present: next,
      future: history.future.slice(1),
    }
  }

  return history
}

export function usePersistentHistory(storageKey, initialBoard, normalizeBoard) {
  const [storageError, setStorageError] = useState(false)
  const [history, dispatch] = useReducer(historyReducer, null, () => ({
    past: [],
    present: loadBoard(storageKey, initialBoard, normalizeBoard),
    future: [],
  }))

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(history.present))
      setStorageError(false)
    } catch (error) {
      console.error('Could not save board state.', error)
      setStorageError(true)
    }
  }, [history.present, storageKey])

  const commit = useCallback((transform) => {
    dispatch({ type: 'commit', transform })
  }, [])

  const undo = useCallback(() => {
    dispatch({ type: 'undo' })
  }, [])

  const redo = useCallback(() => {
    dispatch({ type: 'redo' })
  }, [])

  return {
    board: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    commit,
    redo,
    storageError,
    undo,
  }
}
