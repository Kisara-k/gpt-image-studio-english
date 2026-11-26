import { invoke } from '@tauri-apps/api/core'
import { isTauri } from './platform'
import { throwIfAborted } from './serverSentEvents'

/** Cancellation and byte progress callbacks apply to chunked desktop writes. */
export interface SaveOptions {
  signal?: AbortSignal
  onProgress?: (written: number, total: number) => void
}

/** The directory token is issued by Rust for the chosen folder and grants the frontend access to that folder only. */
export interface SaveDir {
  token: number
  path: string
}

// In Default Folder mode, save directly to the folder that App syncs from Settings.
let saveToDefaultDir = false

export function setSaveToDefaultDir(enabled: boolean) {
  saveToDefaultDir = enabled
}

// App registers the first-save prompt on desktop. False means the user canceled this save.
let beforeSave: (() => Promise<boolean>) | null = null

export function setBeforeSave(fn: (() => Promise<boolean>) | null) {
  beforeSave = fn
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Send chunks to avoid WebView2 using 3–5 GB of browser process memory when sending a 260 MB part in one IPC request.
const CHUNK_SIZE = 8 * 1024 * 1024

/**
 * Write chunks to a temporary file in the destination directory. Rename it when all chunks arrive and return the full saved path.
 * Discard the temporary file on failure or cancellation to prevent partial saves.
 */
async function writeInChunks(id: number, data: Blob | Uint8Array, opts?: SaveOptions) {
  try {
    const size = data instanceof Blob ? data.size : data.byteLength
    for (let offset = 0; offset < size; offset += CHUNK_SIZE) {
      throwIfAborted(opts?.signal)
      const chunk = data instanceof Blob
        ? new Uint8Array(await data.slice(offset, offset + CHUNK_SIZE).arrayBuffer())
        : data.subarray(offset, offset + CHUNK_SIZE)
      await invoke('save_write', chunk, { headers: { 'x-id': String(id) } })
      opts?.onProgress?.(Math.min(offset + CHUNK_SIZE, size), size)
    }
    // Skip the commit after cancellation so cleanup below can discard the temporary file.
    throwIfAborted(opts?.signal)
    return await invoke<string>('save_commit', { id })
  } catch (err) {
    await invoke('save_abort', { id }).catch((abortErr) => console.warn('Could not discard the temporary file', abortErr))
    throw err
  }
}

/**
 * The web app starts a browser download. On desktop, Rust saves to the path picked in the system dialog
 * or directly to the default folder. Add a numeric suffix when a filename is already in use.
 * Return the saved path or web download filename. Return null on cancellation.
 */
export async function saveFile(data: Blob | Uint8Array, fileName: string, opts?: SaveOptions): Promise<string | null> {
  if (!isTauri) {
    triggerDownload(data instanceof Blob ? data : new Blob([data as BlobPart]), fileName)
    return fileName
  }
  if (beforeSave && !(await beforeSave())) return null
  if (saveToDefaultDir) return await saveFileToDir(await invoke<SaveDir>('download_dir_use'), data, fileName, opts)
  const id = await invoke<number | null>('save_file', { name: fileName })
  if (id === null) return null
  return await writeInChunks(id, data, opts)
}

/**
 * Open the desktop folder picker for saving multiple files at once. Return null on cancellation.
 * In Default Folder mode, use the saved path directly. Report the error from Rust if the path is unavailable.
 */
export async function pickSaveDir() {
  if (beforeSave && !(await beforeSave())) return null
  return await invoke<SaveDir | null>(saveToDefaultDir ? 'download_dir_use' : 'save_dir_pick')
}

/** Save to the desktop folder chosen by pickSaveDir and return the full path. Add a suffix for duplicate names. */
export async function saveFileToDir(dir: SaveDir, data: Blob | Uint8Array, fileName: string, opts?: SaveOptions) {
  return await writeInChunks(await invoke<number>('save_dir_begin', { token: dir.token, name: fileName }), data, opts)
}

/** Desktop default folder path displayed in Settings. */
export function getDefaultSaveDir() {
  return invoke<string>('download_dir_get')
}

/** Return the previous default folder only if it contains files or cannot be migrated. */
export interface PreviousSaveDir {
  path: string
  files: number
  bytes: number
  /** Reasons migration may be unavailable include nested paths, the app data folder, a drive root, and the user's home directory. */
  blocked: string | null
  /** Keep known system folders such as Downloads and Pictures after moving their contents. */
  keepSource: boolean
}

/** Open the desktop folder picker and return the new path plus information about the previous folder. Return null if canceled. */
export function changeDefaultSaveDir() {
  return invoke<{ path: string, previous: PreviousSaveDir | null } | null>('download_dir_pick')
}

/** Full original path and reason for each entry that was only partially moved. */
export interface MoveIssue {
  path: string
  error: string
}

export interface MoveReport {
  moved: number
  renamed: number
  /** Entries that could not be moved, with reasons. They remain at the original location. */
  failed: MoveIssue[]
  /** Entries copied to the new path that could not be removed from the original, with reasons. */
  notRemoved: MoveIssue[]
  sourceRemoved: boolean
}

/** Move everything from the previous default save folder to the current one on desktop. */
export function migrateDefaultSaveDir() {
  return invoke<MoveReport>('download_dir_migrate')
}

/** Open the desktop default save folder in File Explorer. */
export function openDefaultSaveDir() {
  return invoke<void>('download_dir_open')
}
