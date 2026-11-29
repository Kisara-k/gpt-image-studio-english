import { zipSync } from 'fflate'
import type { TaskRecord } from '../types'
import { trackDataTransfer } from './dataOperations'
import { getNumberedFileNameBase, sanitizeFileNamePart } from './exportFileName'
import { ensureImageCached } from './imageCache'
import { apiFetch, isTauri } from './platform'
import { pickSaveDir, saveFile, saveFileToDir, type SaveDir } from './saveFile'

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
}

export interface DownloadImagesResult {
  successCount: number
  failCount: number
  /** On desktop, return quietly if the user cancels the save dialog. */
  canceled?: boolean
  /** On desktop, the save location can be a folder for many files or a file path for one. */
  location?: string
  /** Most recent native write error, such as an unavailable default folder. */
  error?: string
}

export interface DownloadImageZipEntry {
  imageId: string
  fileNameBase?: string
}

type TaskOutputZipTask = Pick<TaskRecord, 'id' | 'createdAt' | 'outputImages'>

export { formatExportFileTime } from './exportFileName'

/** Include the desktop save path in the success message so the file is easy to find. */
export function withSaveLocation(msg: string, location?: string) {
  return location ? `${msg}. Saved to ${location}` : msg
}

/** Show native error strings with the download failure. Use a generic message for other errors. */
export function getDownloadErrorMessage(err: unknown) {
  return typeof err === 'string' ? `Download failed: ${err}` : 'Download failed'
}

/** On desktop, reuse dir if provided. Otherwise pick one folder for multiple files or a filename for one, unless using the default folder. */
export async function downloadImageIds(imageIds: string[], fileNameBase = 'images', dir?: SaveDir | null): Promise<DownloadImagesResult> {
  if (imageIds.length === 0) return { successCount: 0, failCount: 0 }

  let successCount = 0
  let failCount = 0
  let location: string | undefined
  let error: string | undefined
  const multiple = imageIds.length > 1
  const targetDir = dir ?? (isTauri && multiple ? await pickSaveDir() : null)
  if (isTauri && multiple && !targetDir) return { successCount, failCount, canceled: true }

  // Track multi-file writes so closing the desktop app can prompt before interrupting them.
  return trackDataTransfer(async () => {
    for (let index = 0; index < imageIds.length; index++) {
      try {
        const blob = await getImageBlob(imageIds[index])
        const order = String(index + 1).padStart(2, '0')
        const fileName = multiple
          ? `${fileNameBase}-${order}.${getBlobExtension(blob)}`
          : `${fileNameBase}.${getBlobExtension(blob)}`
        // Sanitize names on desktop because the browser never processes them and collection names may contain invalid characters.
        const name = isTauri ? sanitizeFileNamePart(fileName) || `image-${order}.${getBlobExtension(blob)}` : fileName
        const saved = targetDir ? await saveFileToDir(targetDir, blob, name) : await saveFile(blob, name)
        if (!saved) return { successCount, failCount, canceled: true }
        if (isTauri) location = targetDir?.path ?? saved
        successCount++
        if (multiple && !targetDir) await delay(100)
      } catch (err) {
        console.error(err)
        if (typeof err === 'string') error = err
        failCount++
      }
    }

    return { successCount, failCount, location, error }
  })
}

/** dir is the selected desktop folder. Without it, open the save dialog. */
export async function downloadImageEntriesAsZip(entries: DownloadImageZipEntry[], zipFileNameBase = 'images', dir?: SaveDir | null): Promise<DownloadImagesResult> {
  if (entries.length === 0) return { successCount: 0, failCount: 0 }
  // Track ZIP creation as an active operation so closing the app requests confirmation.
  return trackDataTransfer(async () => {
    let successCount = 0
    let failCount = 0
    let location: string | undefined
    const zipFiles: Record<string, Uint8Array | [Uint8Array, { mtime: Date }]> = {}
    const usedNames = new Set<string>()

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      try {
        const blob = await getImageBlob(entry.imageId)
        const order = String(index + 1).padStart(2, '0')
        const base = sanitizeFileNamePart(entry.fileNameBase || `image-${order}`) || `image-${order}`
        const ext = getBlobExtension(blob)
        let fileName = `${base}.${ext}`
        let duplicateIndex = 2
        while (usedNames.has(fileName)) {
          fileName = `${base}-${String(duplicateIndex).padStart(2, '0')}.${ext}`
          duplicateIndex++
        }
        usedNames.add(fileName)
        zipFiles[fileName] = [new Uint8Array(await blob.arrayBuffer()), { mtime: new Date() }]
        successCount++
      } catch (err) {
        console.error(err)
        failCount++
      }
    }

    if (successCount > 0) {
      const zipped = zipSync(zipFiles, { level: 6 })
      const fileName = `${sanitizeFileNamePart(zipFileNameBase) || 'images'}.zip`
      if (dir) {
        await saveFileToDir(dir, zipped, fileName)
        location = dir.path
      } else if (isTauri) {
        const saved = await saveFile(zipped, fileName)
        if (!saved) return { successCount: 0, failCount, canceled: true }
        location = saved
      } else {
        const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer
        await saveFile(new Blob([buffer], { type: 'application/zip' }), fileName)
      }
    }

    return { successCount, failCount, location }
  })
}

export function getTaskOutputImageZipEntries(tasks: TaskOutputZipTask[]): DownloadImageZipEntry[] {
  return [...tasks]
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((task) => getImageZipEntries(task.outputImages || [], `task-${task.id}`))
}

export function getImageZipEntries(imageIds: string[], fileNameBase = 'image'): DownloadImageZipEntry[] {
  return imageIds.map((imageId, index) => ({
    imageId,
    fileNameBase: getNumberedFileNameBase(fileNameBase, index, imageIds.length),
  }))
}

async function getImageBlob(imageIdOrUrl: string): Promise<Blob> {
  let src = imageIdOrUrl
  if (!imageIdOrUrl.startsWith('data:') && !imageIdOrUrl.startsWith('http://') && !imageIdOrUrl.startsWith('https://')) {
    src = await ensureImageCached(imageIdOrUrl) ?? imageIdOrUrl
  }

  const res = await apiFetch(src)
  if (!res.ok && !src.startsWith('data:')) throw new Error(`Could not read image: ${imageIdOrUrl}`)
  return await res.blob()
}

function getBlobExtension(blob: Blob): string {
  return MIME_EXTENSIONS[blob.type.toLowerCase()] ?? blob.type.split('/')[1] ?? 'png'
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}
