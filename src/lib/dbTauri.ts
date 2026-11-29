import { invoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core'
import type { AgentConversation, TaskRecord, StoredImage, StoredImageThumbnail } from '../types'
import { base64ToBytes, bytesToBase64 } from './dataUrl'

// Match RAW_DATA_URL_MIME in src-tauri/src/storage/images.rs.
export const RAW_DATA_URL_MIME = 'text/x-data-url'

type FileMeta = {
  mime: string
  width: number | null
  height: number | null
  source: StoredImage['source'] | null
  createdAt: number | null
  thumbnailVersion: number | null
}

/** Wrap the Rust code and message in an Error with code so callers use their usual error handling. */
export async function call<T>(cmd: string, args?: InvokeArgs, opts?: InvokeOptions): Promise<T> {
  try {
    return await invoke<T>(cmd, args, opts)
  } catch (err) {
    const info = err as { code?: string; message?: string } | string | null
    if (typeof info === 'object' && info?.message) throw Object.assign(new Error(info.message), { code: info.code })
    throw new Error(String(err))
  }
}

const toDocs = (items: Array<{ id: string }>) => items.map((item) => ({ id: item.id, data: JSON.stringify(item) }))

/**
 * Decode canonical Base64 data URLs into bytes and re-encode them on read.
 * The original string determines the image hash, so store any noncanonical form verbatim.
 */
export function dataUrlToPayload(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const raw = { mime: RAW_DATA_URL_MIME, bytes: new TextEncoder().encode(dataUrl) }
  const comma = dataUrl.indexOf(',')
  const head = comma > 0 ? dataUrl.slice(0, comma) : ''
  if (!head.startsWith('data:') || !head.endsWith(';base64')) return raw
  const mime = head.slice(5, -7)
  // Use printable ASCII MIME types without edge whitespace because request headers trim them.
  if (!/^[!-~]([ -~]*[!-~])?$/.test(mime) || mime === RAW_DATA_URL_MIME) return raw
  const base64 = dataUrl.slice(comma + 1)
  if (base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return raw
  const bytes = base64ToBytes(base64)
  // With valid alphabet and length, re-encode the last group to check for nonzero unused bits.
  const tailLen = 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)
  if (base64 && bytesToBase64(bytes.subarray(bytes.length - tailLen)) !== base64.slice(-4)) return raw
  return { mime, bytes }
}

export function payloadToDataUrl(mime: string, bytes: Uint8Array): string {
  if (mime === RAW_DATA_URL_MIME) return new TextDecoder().decode(bytes)
  return `data:${mime};base64,${bytesToBase64(bytes)}`
}

/** Read the four-byte little-endian JSON length, metadata, and image bytes. An empty reply means no image. */
function decodeFile(res: ArrayBuffer): { meta: FileMeta; bytes: Uint8Array } | undefined {
  const buf = new Uint8Array(res)
  if (!buf.length) return undefined
  const len = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0, true)
  const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + len))) as FileMeta
  return { meta, bytes: buf.subarray(4 + len) }
}

/** Ignore nonfinite metadata and unrecognized source values from backups. Encode IDs before setting a header. */
function putFile(cmd: string, id: string, dataUrl: string, meta: Record<string, unknown>) {
  const payload = dataUrlToPayload(dataUrl)
  const headers: Record<string, string> = { 'x-id': encodeURIComponent(id), 'x-mime': payload.mime }
  for (const [key, value] of Object.entries(meta)) {
    if (Number.isFinite(value)) headers[`x-${key}`] = String(value)
  }
  if (meta.source === 'upload' || meta.source === 'generated' || meta.source === 'mask') headers['x-source'] = meta.source
  return call<null>(cmd, payload.bytes, { headers })
}

// ===== Tasks =====

// Serialize updates for each task. Conversation replacements and deletions that affect conversations share a write queue.
const taskWrites = new Map<string, Promise<void>>()
let tasksCleared = Promise.resolve()
let conversationWrites = Promise.resolve()

function queueDocumentMutation(ids: string[], run: () => Promise<unknown>, writesConversations = false): Promise<void> {
  const result = Promise.all([
    ids.length ? tasksCleared : undefined,
    writesConversations ? conversationWrites : undefined,
    ...ids.map((id) => taskWrites.get(id)),
  ]).then(run).then(() => undefined)
  const settled = result.catch(() => undefined)
  if (writesConversations) conversationWrites = settled
  for (const id of ids) taskWrites.set(id, settled)
  void settled.then(() => {
    for (const id of ids) {
      if (taskWrites.get(id) === settled) taskWrites.delete(id)
    }
  })
  return result
}

export async function getAllTasks(): Promise<TaskRecord[]> {
  await Promise.all([tasksCleared, ...taskWrites.values()])
  return call('tasks_get_all')
}

export async function putTask(task: TaskRecord): Promise<IDBValidKey> {
  const args = { id: task.id, data: JSON.stringify(task) }
  await queueDocumentMutation([task.id], () => call('task_put', args))
  return task.id
}

export async function deleteTask(id: string): Promise<undefined> {
  await queueDocumentMutation([id], () => call('task_delete', { id }))
  return undefined
}

export async function commitTaskDeletion(deletedTaskIds: string[], updatedTasks: TaskRecord[], updatedConversations: AgentConversation[]): Promise<undefined> {
  const args = { deletedIds: [...deletedTaskIds], tasks: toDocs(updatedTasks), conversations: toDocs(updatedConversations) }
  const ids = [...new Set([...deletedTaskIds, ...updatedTasks.map((task) => task.id)])]
  await queueDocumentMutation(ids, () => call('tasks_commit_deletion', args), updatedConversations.length > 0)
  return undefined
}

export async function clearTasks(): Promise<undefined> {
  const result = Promise.all([tasksCleared, ...taskWrites.values()]).then(() => call('tasks_clear'))
  tasksCleared = result.then(() => undefined, () => undefined)
  await result
  return undefined
}

// ===== Agent conversations =====

export async function getAllAgentConversations(): Promise<AgentConversation[]> {
  await conversationWrites
  return call('conversations_get_all')
}

export async function putAgentConversation(conversation: AgentConversation): Promise<IDBValidKey> {
  const args = { id: conversation.id, data: JSON.stringify(conversation) }
  await queueDocumentMutation([], () => call('conversation_put', args), true)
  return conversation.id
}

export async function clearAgentConversations(): Promise<undefined> {
  await queueDocumentMutation([], () => call('conversations_clear'), true)
  return undefined
}

export async function replaceAgentConversations(conversations: AgentConversation[]): Promise<undefined> {
  const args = { conversations: toDocs(conversations) }
  await queueDocumentMutation([], () => call('conversations_replace', args), true)
  return undefined
}

// ===== Images =====

/** Return original image bytes and metadata without Base64 for exports and other binary consumers. */
export async function getImageFile(id: string) {
  return decodeFile(await call<ArrayBuffer>('image_get', { id }))
}

/** Return thumbnail bytes and metadata without Base64 for display and export. */
export async function getThumbnailFile(id: string) {
  return decodeFile(await call<ArrayBuffer>('thumbnail_get', { id }))
}

/** Match the Rust ImageStat structure. Query rows and file sizes without reading image content. */
export type ImageStat = {
  id: string
  bytes: number
  width: number | null
  height: number | null
  thumbnailBytes: number | null
  thumbnailVersion: number | null
}

export function getImageStats(): Promise<ImageStat[]> {
  return call('image_stats')
}

export async function getImage(id: string): Promise<StoredImage | undefined> {
  const file = await getImageFile(id)
  if (!file) return undefined
  return {
    id,
    dataUrl: payloadToDataUrl(file.meta.mime, file.bytes),
    createdAt: file.meta.createdAt ?? undefined,
    source: file.meta.source ?? undefined,
    width: file.meta.width ?? undefined,
    height: file.meta.height ?? undefined,
  }
}

/** Read database metadata without opening image files. */
export async function getImageMeta(id: string): Promise<Omit<StoredImage, 'dataUrl'> | undefined> {
  const meta = await call<FileMeta | null>('image_meta', { id })
  if (!meta) return undefined
  return {
    id,
    createdAt: meta.createdAt ?? undefined,
    source: meta.source ?? undefined,
    width: meta.width ?? undefined,
    height: meta.height ?? undefined,
  }
}

export function updateImageDimensions(id: string, width: number, height: number): Promise<boolean> {
  return call('image_dimensions_update', { id, width, height })
}

export async function getStoredImageThumbnail(id: string): Promise<StoredImageThumbnail | undefined> {
  const file = await getThumbnailFile(id)
  if (!file) return undefined
  return {
    id,
    thumbnailDataUrl: payloadToDataUrl(file.meta.mime, file.bytes),
    width: file.meta.width ?? undefined,
    height: file.meta.height ?? undefined,
    thumbnailVersion: file.meta.thumbnailVersion ?? undefined,
  }
}

export async function putImageThumbnail(thumbnail: StoredImageThumbnail): Promise<IDBValidKey> {
  await putFile('thumbnail_put', thumbnail.id, thumbnail.thumbnailDataUrl, {
    width: thumbnail.width,
    height: thumbnail.height,
    'thumbnail-version': thumbnail.thumbnailVersion,
  })
  return thumbnail.id
}

/** Read originals by ID so the app never has to load every original in one call. */
export async function getAllImages(): Promise<StoredImage[]> {
  const images: StoredImage[] = []
  for (const id of await getAllImageIds()) {
    const image = await getImage(id)
    if (image) images.push(image)
  }
  return images
}

export function getAllImageIds(opts?: { includeThumbnails?: boolean }): Promise<string[]> {
  return call('image_ids', opts?.includeThumbnails ? { includeThumbnails: true } : undefined)
}

export async function putImage(image: StoredImage): Promise<IDBValidKey> {
  await putFile('image_put', image.id, image.dataUrl, {
    width: image.width,
    height: image.height,
    source: image.source,
    'created-at': image.createdAt,
  })
  return image.id
}

export async function deleteImage(id: string): Promise<undefined> {
  await call('image_delete', { id })
  return undefined
}

export async function clearImages(): Promise<undefined> {
  await call('images_clear')
  return undefined
}

/** Match Rust StorageInfo used in Settings → Data Management. */
export type StorageInfo = {
  dataDir: string
  dbBytes: number
  imageBytes: number
  imageCount: number
  thumbnailBytes: number
}

export function getStorageInfo(): Promise<StorageInfo> {
  return call('storage_info')
}

export async function openStorageDir(): Promise<void> {
  await call('storage_open_dir')
}

/** Selected destination, current directory, and source file count and size. */
export type DataDirChange = {
  from: string
  to: string
  files: number
  bytes: number
  /** Reason the selected directory cannot be used. */
  blocked: string | null
}

/** Choose a data folder. blocked explains an invalid selection, and null means canceled. */
export function pickDataDir(): Promise<DataDirChange | null> {
  return call('data_dir_pick')
}

/** Confirm the destination and restart to migrate before normal startup. */
export async function changeDataDir(): Promise<void> {
  await call('data_dir_change')
}

/** Startup notice with title, summary, label/path pairs, and detail text. */
export interface DataDirNotice {
  kind: 'success' | 'warning'
  title: string
  message: string
  paths: Array<[string, string]>
  details: string[]
}

/** Read the startup notice once. custom means the app uses a non-default data folder. */
export function takeDataDirNotice(): Promise<{ notices: DataDirNotice[], custom: boolean }> {
  return call('data_dir_notice')
}
