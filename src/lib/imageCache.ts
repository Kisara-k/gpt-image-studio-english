import {
  CURRENT_THUMBNAIL_VERSION,
  getImage,
  getImageDimensions,
  getImageMeta,
  getImageThumbnail,
} from './db'
import { getImageStats, getThumbnailFile, payloadToDataUrl, RAW_DATA_URL_MIME } from './dbTauri'
import { getFreshThumbnailIds, getThumbnailSource } from './imageBlob'
import { isTauri } from './platform'
import { hasImageDimensions } from './size'

/** Storage returns object URLs for Blobs and data URLs for older strings. Generated and imported cache entries use data URLs. */
type ImageThumbnail = {
  src: string
  width?: number
  height?: number
  thumbnailVersion?: number
}

type ImageDimensions = { width: number; height: number }

const imageCache = new Map<string, string>()
const thumbnailCache = new Map<string, ImageThumbnail>()
const thumbnailBackfillIds = new Map<string, 'visible' | 'background'>()
const thumbnailBackfillRunningIds = new Map<string, { cancelled: boolean }>()
const thumbnailSubscribers = new Map<string, Set<(thumbnail: ImageThumbnail) => void>>()
const dimensionsWaiters = new Map<string, Array<(size: ImageDimensions | undefined) => void>>()
// Count subscriptions per image. Protect active entries from eviction and defer revoking replaced or removed object URLs until unused.
// This keeps images already on screen visible.
const thumbnailUsers = new Map<string, number>()
const pendingRevokeSrcs = new Map<string, string[]>()
let thumbnailBackfillScheduled = false
let thumbnailBackfillProcessing = false

const MAX_IMAGE_CACHE_ENTRIES = 8
const MAX_THUMBNAIL_CACHE_ENTRIES = 200
const MAX_THUMBNAIL_BACKFILL_CONCURRENT = 4

function releaseThumbnailSrc(id: string, src: string) {
  if (!src.startsWith('blob:')) return
  if (!thumbnailUsers.has(id)) {
    URL.revokeObjectURL(src)
    return
  }
  const pending = pendingRevokeSrcs.get(id)
  if (pending) pending.push(src)
  else pendingRevokeSrcs.set(id, [src])
}

function deleteCachedThumbnail(id: string) {
  const thumbnail = thumbnailCache.get(id)
  if (!thumbnail) return
  thumbnailCache.delete(id)
  releaseThumbnailSrc(id, thumbnail.src)
}

/** Evict least-recently-used items while skipping active entries. The cache can briefly exceed its target size. */
function trimThumbnailCache() {
  for (const id of thumbnailCache.keys()) {
    if (thumbnailCache.size <= MAX_THUMBNAIL_CACHE_ENTRIES) return
    if (!thumbnailUsers.has(id)) deleteCachedThumbnail(id)
  }
}

export function getCachedImage(id: string): string | undefined {
  const dataUrl = imageCache.get(id)
  if (dataUrl) {
    imageCache.delete(id)
    imageCache.set(id, dataUrl)
  }
  return dataUrl
}

export function cacheImage(id: string, dataUrl: string) {
  imageCache.delete(id)
  imageCache.set(id, dataUrl)
  while (imageCache.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldestKey = imageCache.keys().next().value
    if (oldestKey == null) break
    imageCache.delete(oldestKey)
  }
}

export function deleteCachedImage(id: string) {
  imageCache.delete(id)
}

function getCachedThumbnail(id: string) {
  const thumbnail = thumbnailCache.get(id)
  if (thumbnail?.thumbnailVersion === CURRENT_THUMBNAIL_VERSION) {
    thumbnailCache.delete(id)
    thumbnailCache.set(id, thumbnail)
    return thumbnail
  }
  if (thumbnail) deleteCachedThumbnail(id)
  return undefined
}

export function cacheThumbnail(id: string, thumbnail: ImageThumbnail) {
  if (thumbnail.thumbnailVersion !== CURRENT_THUMBNAIL_VERSION) return
  const old = thumbnailCache.get(id)
  thumbnailCache.delete(id)
  thumbnailCache.set(id, thumbnail)
  if (old && old.src !== thumbnail.src) releaseThumbnailSrc(id, old.src)
  trimThumbnailCache()
}

export function deleteImageCacheEntry(id: string) {
  imageCache.delete(id)
  deleteCachedThumbnail(id)
  thumbnailBackfillIds.delete(id)
  const running = thumbnailBackfillRunningIds.get(id)
  if (running) running.cancelled = true
  thumbnailSubscribers.delete(id)
  dimensionsWaiters.get(id)?.forEach((resolve) => resolve(undefined))
  dimensionsWaiters.delete(id)
}

export function clearImageCaches() {
  imageCache.clear()
  for (const id of [...thumbnailCache.keys()]) deleteCachedThumbnail(id)
  thumbnailBackfillIds.clear()
  for (const running of thumbnailBackfillRunningIds.values()) running.cancelled = true
  for (const waiters of dimensionsWaiters.values()) waiters.forEach((resolve) => resolve(undefined))
  dimensionsWaiters.clear()
}

export async function ensureImageCached(id: string): Promise<string | undefined> {
  const cached = getCachedImage(id)
  if (cached) return cached
  const rec = await getImage(id)
  if (rec) {
    cacheImage(id, rec.dataUrl)
    return rec.dataUrl
  }
  return undefined
}

export async function ensureImageThumbnailCached(id: string): Promise<ImageThumbnail | undefined> {
  const cached = getCachedThumbnail(id)
  if (cached) {
    if (!hasImageDimensions(cached)) scheduleThumbnailBackfill([id], 'visible')
    return cached
  }

  const thumbnail = isTauri ? await readTauriThumbnail(id) : await getThumbnailSource(id, CURRENT_THUMBNAIL_VERSION)
  if (!thumbnail) {
    scheduleThumbnailBackfill([id], 'visible')
    return undefined
  }

  // The first concurrent load populates the cache. Revoke any duplicate object URL before returning the cached value.
  const raced = getCachedThumbnail(id)
  if (raced) {
    if (raced.src !== thumbnail.src && thumbnail.src.startsWith('blob:')) URL.revokeObjectURL(thumbnail.src)
    return raced
  }
  cacheThumbnail(id, thumbnail)
  if (!hasImageDimensions(thumbnail)) scheduleThumbnailBackfill([id], 'visible')
  return thumbnail
}

/** Fetch metadata directly. Decoding originals and regenerating thumbnails share a work queue. */
export async function ensureImageDimensionsCached(id: string): Promise<ImageDimensions | undefined> {
  try {
    const cached = getCachedThumbnail(id)
    if (hasImageDimensions(cached)) return { width: cached.width, height: cached.height }
    const meta = await getImageMeta(id)
    if (!meta) return undefined
    if (hasImageDimensions(meta)) return { width: meta.width, height: meta.height }
    await ensureImageThumbnailCached(id)
    const thumbnail = getCachedThumbnail(id)
    if (hasImageDimensions(thumbnail)) return { width: thumbnail.width, height: thumbnail.height }
    return new Promise((resolve) => {
      const waiters = dimensionsWaiters.get(id)
      if (waiters) waiters.push(resolve)
      else dimensionsWaiters.set(id, [resolve])
      scheduleThumbnailBackfill([id], 'visible')
    })
  } catch (err) {
    console.warn('Could not read image dimensions', id, err)
    return undefined
  }
}

/** Build object URLs from desktop bytes to skip Base64 and large strings. */
async function readTauriThumbnail(id: string): Promise<ImageThumbnail | undefined> {
  const file = await getThumbnailFile(id)
  if (!file || file.meta.thumbnailVersion !== CURRENT_THUMBNAIL_VERSION) return undefined
  return {
    src: file.meta.mime === RAW_DATA_URL_MIME
      ? payloadToDataUrl(file.meta.mime, file.bytes)
      : URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.meta.mime })),
    width: file.meta.width ?? undefined,
    height: file.meta.height ?? undefined,
    thumbnailVersion: file.meta.thumbnailVersion,
  }
}

/** Treat a subscribed thumbnail as visible and preserve its cached entry and object URL. */
export function subscribeImageThumbnail(id: string, callback: (thumbnail: ImageThumbnail) => void) {
  let subscribers = thumbnailSubscribers.get(id)
  if (!subscribers) {
    subscribers = new Set()
    thumbnailSubscribers.set(id, subscribers)
  }
  subscribers.add(callback)
  thumbnailUsers.set(id, (thumbnailUsers.get(id) ?? 0) + 1)
  let active = true
  return () => {
    if (!active) return
    active = false
    subscribers?.delete(callback)
    if (subscribers?.size === 0 && thumbnailSubscribers.get(id) === subscribers) thumbnailSubscribers.delete(id)
    const users = (thumbnailUsers.get(id) ?? 1) - 1
    if (users > 0) {
      thumbnailUsers.set(id, users)
      return
    }
    thumbnailUsers.delete(id)
    for (const src of pendingRevokeSrcs.get(id) ?? []) URL.revokeObjectURL(src)
    pendingRevokeSrcs.delete(id)
    trimThumbnailCache()
  }
}

export function scheduleThumbnailBackfill(ids: Iterable<string>, priority: 'visible' | 'background' = 'background') {
  for (const id of ids) {
    const cached = getCachedThumbnail(id)
    if (hasImageDimensions(cached) || thumbnailBackfillRunningIds.has(id)) continue
    const currentPriority = thumbnailBackfillIds.get(id)
    if (!currentPriority || priority === 'visible') thumbnailBackfillIds.set(id, priority)
  }
  scheduleThumbnailBackfillTick()
}

/**
 * Rebuild missing thumbnails on startup or after imports. Identify missing current versions first so originals are opened only when needed.
 * Query database records on desktop and the version index on web. Fall back to rebuilding all if the query fails.
 */
export async function scheduleMissingThumbnailBackfill(ids: string[]) {
  try {
    const fresh = new Set(isTauri
      ? (await getImageStats()).filter((stat) => stat.thumbnailVersion === CURRENT_THUMBNAIL_VERSION).map((stat) => stat.id)
      : await getFreshThumbnailIds(CURRENT_THUMBNAIL_VERSION))
    scheduleThumbnailBackfill(ids.filter((id) => !fresh.has(id)))
  } catch (err) {
    console.warn('Image metadata query failed. Filling in thumbnails for all images', err)
    scheduleThumbnailBackfill(ids)
  }
}

function scheduleThumbnailBackfillTick() {
  if (thumbnailBackfillScheduled || thumbnailBackfillIds.size === 0) return
  thumbnailBackfillScheduled = true

  const run = () => {
    thumbnailBackfillScheduled = false
    void processNextThumbnailBackfill()
  }

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 2_000 })
  } else {
    globalThis.setTimeout(run, 250)
  }
}

async function processNextThumbnailBackfill() {
  if (thumbnailBackfillProcessing || thumbnailBackfillRunningIds.size > 0) return
  thumbnailBackfillProcessing = true
  try {
    const ids = await getNextThumbnailBackfillBatch()
    for (const id of ids) void startThumbnailBackfill(id)
  } finally {
    thumbnailBackfillProcessing = false
    if (thumbnailBackfillRunningIds.size === 0) scheduleThumbnailBackfillTick()
  }
}

async function getNextThumbnailBackfillBatch() {
  const candidates = getOrderedThumbnailBackfillIds().slice(0, MAX_THUMBNAIL_BACKFILL_CONCURRENT)
  if (candidates.length === 0) return []

  // Read candidate metadata only. Process unknown dimensions one at a time.
  const sizes = await Promise.all(candidates.map(async (id) => {
    const meta = await getImageMeta(id).catch(() => undefined)
    return { width: meta?.width ?? undefined, height: meta?.height ?? undefined }
  }))
  const concurrency = getThumbnailConcurrencyForBatch(sizes)
  const selected = candidates.slice(0, concurrency).filter((id) => thumbnailBackfillIds.has(id))
  for (const id of selected) thumbnailBackfillIds.delete(id)
  return selected
}

function getOrderedThumbnailBackfillIds() {
  const visible: string[] = []
  const background: string[] = []
  for (const [id, priority] of thumbnailBackfillIds) {
    if (priority === 'visible') visible.push(id)
    else background.push(id)
  }
  return [...visible, ...background]
}

function getThumbnailConcurrencyForBatch(sizes: Array<{ width?: number; height?: number }>) {
  let maxMegapixels = 0
  for (const size of sizes) {
    if (!hasImageDimensions(size)) return 1
    maxMegapixels = Math.max(maxMegapixels, (size.width * size.height) / 1_000_000)
  }
  if (maxMegapixels >= 8) return 1
  if (maxMegapixels >= 4) return 2
  if (maxMegapixels >= 2) return 3
  return 4
}

async function startThumbnailBackfill(id: string) {
  const running = { cancelled: false }
  thumbnailBackfillRunningIds.set(id, running)

  try {
    const cached = getCachedThumbnail(id)
    if (hasImageDimensions(cached)) return
    if (cached) {
      const size = await getImageDimensions(id)
      if (!size || running.cancelled) return
      const thumbnail = { ...cached, ...size }
      cacheThumbnail(id, thumbnail)
      thumbnailSubscribers.get(id)?.forEach((callback) => callback(thumbnail))
      return
    }

    const stored = await getImageThumbnail(id)
    if (!stored?.thumbnailDataUrl || running.cancelled) return
    const thumbnail = {
      src: stored.thumbnailDataUrl,
      width: stored.width,
      height: stored.height,
      thumbnailVersion: stored.thumbnailVersion,
    }
    cacheThumbnail(id, thumbnail)
    thumbnailSubscribers.get(id)?.forEach((callback) => callback(thumbnail))
  } catch (err) {
    console.warn('Could not update image metadata', id, err)
  } finally {
    const thumbnail = getCachedThumbnail(id)
    const size = hasImageDimensions(thumbnail) ? { width: thumbnail.width, height: thumbnail.height } : undefined
    dimensionsWaiters.get(id)?.forEach((resolve) => resolve(size))
    dimensionsWaiters.delete(id)
    thumbnailBackfillRunningIds.delete(id)
    scheduleThumbnailBackfillTick()
  }
}
