import { useEffect, useState, type RefObject } from 'react'

// Share one observer and preload cards up to one screen beyond each viewport edge.
let observer: IntersectionObserver | null = null
const callbacks = new WeakMap<Element, () => void>()

function getObserver() {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      callbacks.get(entry.target)?.()
    }
  }, { rootMargin: '100% 0px' })
  return observer
}

/** Keep the result true after the first intersection with the buffered viewport. Return true if IntersectionObserver is unavailable. */
export function useNearViewport(ref: RefObject<Element | null>) {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    const el = ref.current
    if (near || !el) return
    const io = getObserver()
    callbacks.set(el, () => setNear(true))
    io.observe(el)
    return () => {
      io.unobserve(el)
      callbacks.delete(el)
    }
  }, [near, ref])

  return near
}
