import { useEffect, useRef, type RefObject } from 'react'
import { dismissAllTooltips } from '../lib/tooltipDismiss'

/**
 * Close when Escape is pressed or the user clicks outside both the popup and its trigger.
 * The opening click happens before the popup mounts, so it cannot hit this listener.
 */
export function usePopoverDismiss(
  open: boolean,
  refs: Array<RefObject<HTMLElement | null>>,
  onClose: () => void,
) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return

    const close = () => {
      // Dismiss hints when closing the popup.
      dismissAllTooltips()
      closeRef.current()
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (refs.some((ref) => ref.current?.contains(target))) return
      close()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])
}
