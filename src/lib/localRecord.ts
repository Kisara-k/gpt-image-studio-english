import { isTauri } from './platform'
import { tauriStorage } from './tauriStorage'

// Store device-local records such as update checks and announcements in localStorage or desktop SQLite kv. Omit them from settings backups.
export function readLocal(key: string) {
  try {
    return (isTauri ? tauriStorage.getItem(key) : localStorage.getItem(key)) as string | null
  } catch {
    return null
  }
}

export function writeLocal(key: string, value: string) {
  try {
    if (isTauri) tauriStorage.setItem(key, value)
    else localStorage.setItem(key, value)
  } catch (err) {
    console.warn(`Could not save the local record (${key}):`, err)
  }
}
