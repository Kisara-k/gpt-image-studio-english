import type { StoredImage, StoredImageThumbnail } from '../types'
import { blobToDataUrl } from './dataUrl'
import { dataUrlToPayload, RAW_DATA_URL_MIME } from './dbTauri'
import { dbTransaction, openDB, STORE_IMAGES, STORE_THUMBNAILS, THUMBNAIL_VERSION_INDEX } from './idb'

/**
 * Web IndexedDB stores originals and thumbnails as Blobs, about three-quarters the size of Base64 strings.
 * Read older strings and data URLs that cannot be round-tripped losslessly.
 */
export type StoredImageRecord = Omit<StoredImage, 'dataUrl'> & { dataUrl?: string; blob?: Blob }
export type StoredThumbnailRecord = Omit<StoredImageThumbnail, 'thumbnailDataUrl'> & { thumbnailDataUrl?: string; blob?: Blob }

const MIGRATED_KEY = 'gpt-image-playground:image-blob-migrated'
const DISABLED_KEY = 'gpt-image-playground:image-blob-disabled'

// Fall back to strings if writing a Blob fails. Persist the fallback flag if read-back shows Blob storage is unreliable.
let blobStorageEnabled = true
try {
  blobStorageEnabled = !localStorage.getItem(DISABLED_KEY)
} catch {
  // Assume Blob support when localStorage is unavailable, such as in tests.
}

export function disableBlobStorage(reason: unknown, persist = false) {
  if (persist) {
    try {
      localStorage.setItem(DISABLED_KEY, '1')
    } catch {
      // If the flag cannot be saved, disable Blobs for the current session only.
    }
  }
  if (!blobStorageEnabled) return
  blobStorageEnabled = false
  console.warn('This browser cannot reliably save Blobs in IndexedDB. Saving data URLs instead', reason)
}

/**
 * The image ID hashes the exact data URL, so a Blob conversion must produce the same string on read.
 * Accept canonical Base64 and a MIME type unchanged by Blob normalization. Otherwise return undefined.
 */
export function dataUrlToLosslessBlob(dataUrl: string): Blob | undefined {
  const payload = dataUrlToPayload(dataUrl)
  if (payload.mime === RAW_DATA_URL_MIME) return undefined
  const blob = new Blob([payload.bytes as BlobPart], { type: payload.mime })
  return blob.type === payload.mime ? blob : undefined
}

export function toImageRecord(image: StoredImage): StoredImageRecord {
  const blob = blobStorageEnabled ? dataUrlToLosslessBlob(image.dataUrl) : undefined
  if (!blob) return image
  const { dataUrl, ...rest } = image
  return { ...rest, blob }
}

export function toThumbnailRecord(thumbnail: StoredImageThumbnail): StoredThumbnailRecord {
  const blob = blobStorageEnabled ? dataUrlToLosslessBlob(thumbnail.thumbnailDataUrl) : undefined
  if (!blob) return thumbnail
  const { thumbnailDataUrl, ...rest } = thumbnail
  return { ...rest, blob }
}

/** Prefer FileReader for fast Base64 encoding. Use the manual fallback when it is missing or returns an unexpected form. */
async function readBlobAsDataUrl(blob: Blob) {
  if (typeof FileReader === 'undefined') return blobToDataUrl(blob)
  const result = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  return result.startsWith(`data:${blob.type};base64,`) ? result : blobToDataUrl(blob)
}

/** Treat an unreadable Blob as missing so one corrupt image cannot block startup. */
export async function fromImageRecord(rec: StoredImageRecord | undefined): Promise<StoredImage | undefined> {
  if (!rec?.blob) return rec as StoredImage | undefined
  const { blob, ...rest } = rec
  try {
    return { ...rest, dataUrl: await readBlobAsDataUrl(blob) }
  } catch (err) {
    console.warn('Could not read image', rec.id, err)
    return undefined
  }
}

export async function fromThumbnailRecord(rec: StoredThumbnailRecord | undefined): Promise<StoredImageThumbnail | undefined> {
  if (!rec?.blob) return rec as StoredImageThumbnail | undefined
  const { blob, ...rest } = rec
  try {
    return { ...rest, thumbnailDataUrl: await readBlobAsDataUrl(blob) }
  } catch (err) {
    console.warn('Could not read thumbnail', rec.id, err)
    return undefined
  }
}

/** Return the raw record for consumers such as thumbnail display or export that can use binary data. */
export function getStoredImageRecord(id: string) {
  return dbTransaction<StoredImageRecord | undefined>(STORE_IMAGES, 'readonly', (s) => s.get(id))
}

export function getStoredThumbnailRecord(id: string) {
  return dbTransaction<StoredThumbnailRecord | undefined>(STORE_THUMBNAILS, 'readonly', (s) => s.get(id))
}

/** Query the index for IDs with the requested thumbnail version without reading image data. */
export async function getFreshThumbnailIds(version: number): Promise<string[]> {
  const keys = await dbTransaction(STORE_THUMBNAILS, 'readonly', (s) => s.index(THUMBNAIL_VERSION_INDEX).getAllKeys(version))
  return keys.map(String)
}

/** Use an object URL for thumbnail Blobs and return the data URL for legacy strings. */
export async function getThumbnailSource(id: string, version: number) {
  const rec = await getStoredThumbnailRecord(id)
  if (!rec || rec.thumbnailVersion !== version) return undefined
  const src = rec.blob ? URL.createObjectURL(rec.blob) : rec.thumbnailDataUrl
  if (!src) return undefined
  return { src, width: rec.width, height: rec.height, thumbnailVersion: rec.thumbnailVersion }
}

type WrittenRecord = { original: string; size: number; thumbnailVersion?: unknown }
type MigrationOutcome = { result: 'converted' | 'skipped' | 'kept'; written?: WrittenRecord }

/** A concurrent thumbnail refresh can replace the record. Restore a string only if the migration's record is still current. */
function isWrittenRecord(rec: Record<string, unknown> | undefined, written: WrittenRecord): rec is Record<string, unknown> & { blob: Blob } {
  return rec?.blob instanceof Blob && rec.blob.size === written.size && rec.thumbnailVersion === written.thumbnailVersion
}

/**
 * Read, convert, and write one record in a single read-write transaction with no asynchronous gap during conversion.
 * IndexedDB serializes these writes with user changes. Return the original string and a fingerprint for verification.
 */
function convertRecord(storeName: string, field: 'dataUrl' | 'thumbnailDataUrl', id: IDBValidKey) {
  return openDB().then((db) => new Promise<MigrationOutcome>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    const store = tx.objectStore(storeName)
    let outcome: MigrationOutcome = { result: 'skipped' }
    const req = store.get(id)
    req.onsuccess = () => {
      const rec = req.result as Record<string, unknown> | undefined
      const original = rec?.[field]
      if (!rec || typeof original !== 'string') return
      const blob = dataUrlToLosslessBlob(original)
      if (!blob) {
        outcome = { result: 'kept' }
        return
      }
      const { [field]: _, ...rest } = rec
      store.put({ ...rest, blob })
      outcome = { result: 'converted', written: { original, size: blob.size, thumbnailVersion: rec.thumbnailVersion } }
    }
    tx.oncomplete = () => resolve(outcome)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  }))
}

/**
 * Read the Blob back and compare its data URL with the original. Restore only the unchanged migration record on a mismatch or read failure.
 * Consider it complete if another write has already replaced the migration record.
 */
async function verifyRecord(storeName: string, field: 'dataUrl' | 'thumbnailDataUrl', id: IDBValidKey, written: WrittenRecord) {
  const rec = await dbTransaction<Record<string, unknown> | undefined>(storeName, 'readonly', (s) => s.get(id))
  if (!isWrittenRecord(rec, written)) return true
  try {
    if (await readBlobAsDataUrl(rec.blob) === written.original) return true
  } catch (err) {
    console.warn('Could not read the converted image', id, err)
  }
  await openDB().then((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    const store = tx.objectStore(storeName)
    const req = store.get(id)
    req.onsuccess = () => {
      const cur = req.result as Record<string, unknown> | undefined
      if (!isWrittenRecord(cur, written)) return
      const { blob, ...rest } = cur
      store.put({ ...rest, [field]: written.original })
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  }))
  return false
}

let migrationRunning = false

/**
 * Convert old image strings one record at a time with independent transactions and read-back checks so interruption is safe.
 * Skip already converted records on restart. Save the completion flag after processing all records.
 */
export async function migrateImagesToBlob() {
  if (migrationRunning || !blobStorageEnabled) return
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return
  } catch {
    // If localStorage is unavailable, scan on each startup and quickly skip converted records.
  }
  migrationRunning = true
  let converted = 0
  let kept = 0
  try {
    for (const [storeName, field] of [[STORE_IMAGES, 'dataUrl'], [STORE_THUMBNAILS, 'thumbnailDataUrl']] as const) {
      const ids = await dbTransaction(storeName, 'readonly', (s) => s.getAllKeys())
      for (const id of ids) {
        if (!blobStorageEnabled) return
        try {
          const outcome = await convertRecord(storeName, field, id)
          if (outcome.result === 'kept') {
            kept++
            console.warn('Image could not be converted to a Blob losslessly. Kept the original format', id)
          }
          if (outcome.result === 'converted') {
            if (!await verifyRecord(storeName, field, id, outcome.written!)) {
              disableBlobStorage(`Saved Blob differs from the original image: ${String(id)}`, true)
              return
            }
            converted++
          }
        } catch (err) {
          // Leave individual write failures unchanged, such as quota errors, for another attempt on startup.
          console.warn('Could not convert the image to a Blob. Kept the original format', id, err)
          return
        }
        // Yield to the main thread so the migration does not delay rendering or other storage.
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    try {
      localStorage.setItem(MIGRATED_KEY, '1')
    } catch {
      // A missing completion flag only causes another scan on startup.
    }
  } catch (err) {
    console.warn('Image storage migration paused and will resume at startup', err)
  } finally {
    migrationRunning = false
    if (converted || kept) console.info(`Image storage migration: converted ${converted}, kept ${kept}`)
  }
}
