import type { StoredImage, StoredImageThumbnail } from '../types'
import { CURRENT_THUMBNAIL_VERSION, getImage, getImageThumbnail } from './db'
import { getImageFile, getImageStats, getThumbnailFile } from './dbTauri'
import { getExportFileEstimatedBytes, type ExportImageFile, type ExportImageSize, type ExportThumbnailFile } from './exportZip'
import { getDataUrlDecodedByteSize } from './imageApiShared'
import { fromImageRecord, getStoredImageRecord, getStoredThumbnailRecord } from './imageBlob'
import { cacheThumbnail } from './imageCache'
import { isTauri } from './platform'

// dataUrlToBytes gets the extension only from Base64 data URLs with a simple image subtype. Otherwise use the PNG fallback and the data URL decoder.
// Use direct file or Blob bytes only for supported MIME types so ZIP output matches the data URL path.
const SIMPLE_IMAGE_MIME = /^image\/(\w+)$/

/** Estimate backup size from file lengths, excluding thumbnails that need rebuilding. */
export async function getExportImageSizes(imageIds: string[], onProgress?: (done: number) => void): Promise<ExportImageSize[]> {
  if (isTauri) {
    const ids = new Set(imageIds)
    return (await getImageStats())
      .filter((stat) => ids.has(stat.id))
      .map((stat) => ({
        id: stat.id,
        bytes: getExportFileEstimatedBytes(stat.bytes, stat.thumbnailVersion === CURRENT_THUMBNAIL_VERSION ? stat.thumbnailBytes ?? undefined : undefined),
      }))
  }

  const sizes: ExportImageSize[] = []
  for (const [idx, id] of imageIds.entries()) {
    onProgress?.(idx)
    const image = await getStoredImageRecord(id)
    if (!image) continue
    const thumbnail = await getStoredThumbnailRecord(id)
    const thumbnailBytes = thumbnail?.thumbnailVersion !== CURRENT_THUMBNAIL_VERSION
      ? undefined
      : thumbnail.blob?.size ?? (thumbnail.thumbnailDataUrl ? getDataUrlDecodedByteSize(thumbnail.thumbnailDataUrl) : undefined)
    sizes.push({ id, bytes: getExportFileEstimatedBytes(image.blob?.size ?? getDataUrlDecodedByteSize(image.dataUrl ?? ''), thumbnailBytes) })
  }
  return sizes
}

/**
 * Read originals and thumbnails in the requested order. Desktop reads raw bytes in concurrent groups of eight.
 * Read web images one at a time. Regenerate missing or outdated thumbnails sequentially because they require decoding originals.
 * onProgress receives the count after each group finishes.
 */
export async function readExportImages(ids: string[], onProgress?: (done: number) => void) {
  const images: Array<StoredImage | ExportImageFile> = []
  const thumbnailsByImageId = new Map<string, StoredImageThumbnail | ExportThumbnailFile>()
  const batchSize = isTauri ? 8 : 1
  for (let start = 0; start < ids.length; start += batchSize) {
    const entries = await Promise.all(ids.slice(start, start + batchSize).map((id) => readExportImage(id)))
    for (const entry of entries) {
      if (!entry) continue
      images.push(entry.image)
      if (entry.thumbnail) {
        thumbnailsByImageId.set(entry.image.id, entry.thumbnail)
        continue
      }
      const thumbnail = await getImageThumbnail(entry.image.id)
      if (!thumbnail?.thumbnailDataUrl) continue
      thumbnailsByImageId.set(entry.image.id, thumbnail)
      cacheThumbnail(entry.image.id, {
        src: thumbnail.thumbnailDataUrl,
        width: thumbnail.width,
        height: thumbnail.height,
        thumbnailVersion: thumbnail.thumbnailVersion,
      })
    }
    onProgress?.(Math.min(start + batchSize, ids.length))
  }
  return { images, thumbnailsByImageId }
}

/** Return the original and any reusable thumbnail bytes. A missing thumbnail calls for getImageThumbnail. */
async function readExportImage(id: string): Promise<{ image: StoredImage | ExportImageFile; thumbnail?: ExportThumbnailFile } | undefined> {
  if (!isTauri) return readWebExportImage(id)

  const file = await getImageFile(id)
  if (!file) return undefined
  const ext = SIMPLE_IMAGE_MIME.exec(file.meta.mime)?.[1]
  const image = ext
    ? {
      id,
      ext,
      bytes: file.bytes,
      createdAt: file.meta.createdAt ?? undefined,
      source: file.meta.source ?? undefined,
      width: file.meta.width ?? undefined,
      height: file.meta.height ?? undefined,
    }
    : await getImage(id)
  if (!image) return undefined

  const thumbnailFile = await getThumbnailFile(id)
  const thumbnailExt = thumbnailFile && SIMPLE_IMAGE_MIME.exec(thumbnailFile.meta.mime)?.[1]
  if (!thumbnailFile || !thumbnailExt || thumbnailFile.meta.thumbnailVersion !== CURRENT_THUMBNAIL_VERSION) return { image }
  return {
    image,
    thumbnail: {
      id,
      ext: thumbnailExt,
      bytes: thumbnailFile.bytes,
      width: thumbnailFile.meta.width ?? undefined,
      height: thumbnailFile.meta.height ?? undefined,
      thumbnailVersion: thumbnailFile.meta.thumbnailVersion,
    },
  }
}

/** Read web Blobs directly to avoid a Base64 round trip. Use data URLs for legacy strings. */
async function readWebExportImage(id: string): Promise<{ image: StoredImage | ExportImageFile; thumbnail?: ExportThumbnailFile } | undefined> {
  const rec = await getStoredImageRecord(id)
  if (!rec) return undefined
  const ext = rec.blob && SIMPLE_IMAGE_MIME.exec(rec.blob.type)?.[1]
  const { blob, dataUrl, ...meta } = rec
  const image = ext && blob
    ? { ...meta, ext, bytes: new Uint8Array(await blob.arrayBuffer()) }
    : await fromImageRecord(rec)
  if (!image) return undefined

  const thumbnail = await getStoredThumbnailRecord(id)
  const thumbnailExt = thumbnail?.blob && SIMPLE_IMAGE_MIME.exec(thumbnail.blob.type)?.[1]
  if (!thumbnail?.blob || !thumbnailExt || thumbnail.thumbnailVersion !== CURRENT_THUMBNAIL_VERSION) return { image }
  return {
    image,
    thumbnail: {
      id,
      ext: thumbnailExt,
      bytes: new Uint8Array(await thumbnail.blob.arrayBuffer()),
      width: thumbnail.width,
      height: thumbnail.height,
      thumbnailVersion: thumbnail.thumbnailVersion,
    },
  }
}
