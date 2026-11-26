import type { InputImage } from '../types'
import { composeMarkupDataUrl, toApiInputImageDataUrl } from './canvasImage'
import { storeImage } from './db'
import { cacheImage, ensureImageCached } from './imageCache'

/**
 * Save references as they will be sent, usually with annotations flattened.
 * Only the first image supports a separate markup layer. Keep that layer when keepFirstMarkup is set.
 */
export async function persistTaskInputImages(images: InputImage[], keepFirstMarkup: boolean): Promise<InputImage[]> {
  const result: InputImage[] = []
  for (const [idx, img] of images.entries()) {
    if (!img.markupImageId || (keepFirstMarkup && idx === 0)) {
      await storeImage(img.dataUrl)
      result.push(img)
      continue
    }
    const markupDataUrl = await ensureImageCached(img.markupImageId)
    if (!markupDataUrl) throw new Error(`Annotations for image ${idx + 1} are missing. Draw them again`)
    const dataUrl = await composeMarkupDataUrl(img.dataUrl, markupDataUrl)
    const id = await storeImage(dataUrl)
    cacheImage(id, dataUrl)
    result.push({ id, dataUrl })
  }
  return result
}

/** Convert saved SVG and GIF outputs to PNG when adding them as reference images. Use the first GIF frame. */
export async function toReferenceImage(id: string, dataUrl: string): Promise<InputImage> {
  const converted = await toApiInputImageDataUrl(dataUrl)
  if (converted === dataUrl) return { id, dataUrl }
  const convertedId = await storeImage(converted, 'upload')
  cacheImage(convertedId, converted)
  return { id: convertedId, dataUrl: converted }
}
