import { useEffect, useRef, useState, type RefObject } from 'react'

// Damped pull limit and trigger threshold in pixels. The threshold takes about 92 px of actual movement.
const PULL_MAX = 160
export const PULL_THRESHOLD = 58
// A wheel gap beyond this interval ends the gesture. Allow time between ordinary wheel notches.
export const WHEEL_IDLE_MS = 450
// Clamp each wheel event so two notches cross the threshold in Chrome and Firefox while one does not.
const WHEEL_STEP_MAX = 60

/** Resistance increases as the pull approaches PULL_MAX. */
function damp(raw: number) {
  return raw / (1 + raw / PULL_MAX)
}

/**
 * Past the bottom, continued touch, wheel, or trackpad movement pulls the content with resistance.
 * Trigger at the threshold on touch release or as wheel movement accumulates.
 * Count a wheel gesture only if it starts at the bottom so scrolling there or inertia cannot trigger loading.
 */
export function usePullUpToLoad(ref: RefObject<HTMLElement | null>, onTrigger: () => void) {
  const [pull, setPull] = useState(0)
  const [dragging, setDragging] = useState(false)
  const triggerRef = useRef(onTrigger)
  triggerRef.current = onTrigger

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let raw = 0
    let lastY = 0
    let wheelActive = false
    let wheelFromBottom = false
    let wheelTimer: ReturnType<typeof setTimeout> | undefined

    const atBottom = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 1
    const move = (delta: number) => {
      raw = Math.max(0, raw + delta)
      setPull(damp(raw))
      setDragging(raw > 0)
    }
    const release = (fire: boolean) => {
      const triggered = fire && damp(raw) >= PULL_THRESHOLD
      raw = 0
      setPull(0)
      setDragging(false)
      if (triggered) triggerRef.current()
    }

    const onWheel = (e: WheelEvent) => {
      const dy = Math.min(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, WHEEL_STEP_MAX)
      if (!wheelActive) wheelFromBottom = atBottom()
      wheelActive = true
      clearTimeout(wheelTimer)
      wheelTimer = setTimeout(() => {
        wheelActive = false
        if (raw > 0) release(false)
      }, WHEEL_IDLE_MS)
      if (!wheelFromBottom || (raw === 0 && (dy <= 0 || !atBottom()))) return
      e.preventDefault()
      move(dy)
      if (damp(raw) < PULL_THRESHOLD) return
      // Ignore the rest of the current gesture, including momentum.
      wheelFromBottom = false
      release(true)
    }

    const onTouchStart = (e: TouchEvent) => {
      lastY = e.touches[0]?.clientY ?? 0
    }

    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0]
      if (!touch) return
      const dy = lastY - touch.clientY
      lastY = touch.clientY
      if (raw === 0 && (dy <= 0 || !atBottom())) return
      if (e.cancelable) e.preventDefault()
      move(dy)
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (raw > 0) release(e.type === 'touchend')
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
    return () => {
      clearTimeout(wheelTimer)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [ref])

  return { pull, dragging, armed: pull >= PULL_THRESHOLD }
}
