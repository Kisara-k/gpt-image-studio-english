import { invoke } from '@tauri-apps/api/core'

/** Desktop proxy settings stay in the local database and are excluded from backups. */
export type ProxyMode = 'system' | 'none' | 'custom'

export interface ProxySetting {
  mode: ProxyMode
  url: string
}

// Prefetch on startup so the proxy section renders the active mode and address field immediately.
let cached: ProxySetting | null = null
let loading: Promise<ProxySetting> | null = null

export function getCachedProxySetting() {
  return cached
}

/** Cache successful reads and retry on the next call if a read fails. */
export function getProxySetting() {
  loading ??= invoke<ProxySetting>('proxy_get')
    .then((setting) => (cached = setting))
    .catch((err) => {
      loading = null
      throw err
    })
  return loading
}

/** Reject invalid addresses before saving or applying them. Return the normalized settings on success. */
export async function setProxySetting(setting: ProxySetting) {
  const next = await invoke<ProxySetting>('proxy_set', { mode: setting.mode, url: setting.url })
  cached = next
  loading = Promise.resolve(next)
  return next
}
