import { Channel, invoke } from '@tauri-apps/api/core'

export interface UpdateProgress {
  downloaded: number
  /** Null means the server did not provide a size. */
  total: number | null
}

/** Desktop only. Return the newer local installer version after SHA-256 verification, or null if none. Remove invalid files. */
export function getReadyUpdate() {
  return invoke<string | null>('update_ready')
}

/** Download and verify an installer, replacing any previous package. Fail if the manifest has not caught up to version. */
export function downloadUpdate(version: string, onProgress: (progress: UpdateProgress) => void) {
  const channel = new Channel<UpdateProgress>()
  channel.onmessage = onProgress
  return invoke<void>('update_download', { version, onProgress: channel })
}

/** Install the downloaded desktop package and restart even when a newer remote version exists. */
export function installUpdate() {
  return invoke<void>('update_install')
}

/** Show downloaded megabytes when the total size is unknown. */
export function formatUpdateProgress(progress: UpdateProgress) {
  if (progress.total) return `${Math.min(100, Math.floor((progress.downloaded / progress.total) * 100))}%`
  return `${(progress.downloaded / 1024 / 1024).toFixed(1)} MB`
}
