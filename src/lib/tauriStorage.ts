import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { StateStorage } from 'zustand/middleware'
import { call } from './dbTauri'

// Persist runs on every settings change. Debounce database writes until changes settle.
const FLUSH_DELAY_MS = 300
// Cap the wait before window close or update installation so a stalled write cannot prevent exit.
const EXIT_FLUSH_TIMEOUT_MS = 3000

const cache = new Map<string, string>()
const dirty = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
let writing = Promise.resolve()
let loadError: (Error & { code?: string }) | null = null

/** Load all SQLite key-value entries before creating the store so persist can hydrate synchronously. */
export async function loadTauriStorage() {
  try {
    const all = await call<Record<string, string>>('kv_get_all')
    for (const [key, value] of Object.entries(all)) cache.set(key, value)
  } catch (err) {
    // Disable writeback after a failed initial read to protect saved settings from default values.
    loadError = err as Error & { code?: string }
    console.error('Could not read local settings:', err)
  }
}

/** The startup read error, or null on success. A startup read error disables writes. */
export function getTauriStorageLoadError() {
  return loadError
}

/** Flush pending keys now. Serialize writes so updates to the same key arrive in order. */
export function flushTauriStorage() {
  clearTimeout(timer)
  timer = undefined
  if (loadError) dirty.clear()
  const keys = [...dirty]
  dirty.clear()
  if (!keys.length) return writing
  writing = writing.then(async () => {
    for (const key of keys) {
      // Read the latest value at write time. If it changes during the write, the only cost is a duplicate write.
      const value = cache.get(key)
      try {
        if (value === undefined) await call('kv_remove', { key })
        else await call('kv_set', { key, value })
      } catch (err) {
        console.error(`Could not save local settings (${key}):`, err)
        // Retry on the next write or window close. Avoid scheduling a timer that would keep retrying a persistent failure.
        dirty.add(key)
      }
    }
  })
  return writing
}

/** Flush settings with a deadline before closing or installing an update. */
export function flushTauriStorageBeforeExit() {
  let limit: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    limit = setTimeout(() => {
      console.warn('Saving local settings timed out. Continuing shutdown')
      resolve()
    }, EXIT_FLUSH_TIMEOUT_MS)
  })
  return Promise.race([flushTauriStorage(), timeout]).finally(() => clearTimeout(limit))
}

function markDirty(key: string) {
  dirty.add(key)
  clearTimeout(timer)
  timer = setTimeout(() => void flushTauriStorage(), FLUSH_DELAY_MS)
}

export const tauriStorage: StateStorage = {
  getItem: (key) => cache.get(key) ?? null,
  setItem: (key, value) => {
    // Persist calls setItem on every set. Skip identical content to avoid redundant writes and keep streaming updates from resetting the debounce.
    if (cache.get(key) === value) return
    cache.set(key, value)
    markDirty(key)
  },
  removeItem: (key) => {
    cache.delete(key)
    markDirty(key)
  },
}

let closeGuard: (() => boolean | Promise<boolean>) | undefined

/** App installs this confirmation after the store loads. Returning false keeps the window open. */
export function setTauriCloseGuard(guard: () => boolean | Promise<boolean>) {
  closeGuard = guard
}

/** Flush before closing. Debounced writes and onCloseRequested protect settings from being lost. */
export async function installTauriStorageFlush() {
  // The extra hooks rarely fire on Windows because minimizing leaves the page visible and occlusion backgrounding is disabled.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushTauriStorage()
  })
  window.addEventListener('pagehide', () => void flushTauriStorage())
  // Tauri destroys the window when any close listener returns, so confirmation and flushing share a listener.
  // Keep the window open during confirmation. Prevent closing if canceled and otherwise flush settings first.
  // Acknowledge the request immediately. Rust assumes the page is unresponsive and forces it closed after about eight seconds without a reply.
  await getCurrentWindow().onCloseRequested(async (event) => {
    invoke('close_ack').catch((err) => console.warn('Could not acknowledge the close request:', err))
    if (closeGuard && !(await closeGuard())) return event.preventDefault()
    await flushTauriStorageBeforeExit()
  })
}
