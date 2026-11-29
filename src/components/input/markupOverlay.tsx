import { useEffect, useState } from 'react'
import { ensureImageCached, getCachedImage } from '../../lib/imageCache'

/** Overlay annotations on the reference image using its clipping and border radius. */
export default function MarkupOverlay({ imageId, className = 'object-cover' }: { imageId: string, className?: string }) {
  const [src, setSrc] = useState(() => getCachedImage(imageId))

  useEffect(() => {
    let cancelled = false
    setSrc(getCachedImage(imageId))
    void ensureImageCached(imageId).then((dataUrl) => {
      if (!cancelled) setSrc(dataUrl)
    })
    return () => {
      cancelled = true
    }
  }, [imageId])

  if (!src) return null
  return <img src={src} alt="" className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} />
}
