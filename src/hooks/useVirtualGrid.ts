import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { getPageScroller } from '../lib/pageScroll'
import { getVisibleRange, type GridMetrics } from '../lib/virtualGrid'

// Estimate one column at the default card height until layout is measured before the first paint.
const INITIAL_METRICS: GridMetrics = { columns: 1, rowHeight: 162, rowGap: 16, columnGap: 16, width: 0 }

/**
 * Render fixed-height rows in the viewport plus one screen above and below. Pad the grid where rows are omitted.
 * Read columns, height, and spacing from the rendered grid. CSS owns the responsive breakpoints.
 */
export function useVirtualGrid(gridRef: RefObject<HTMLElement | null>, count: number) {
  const metricsRef = useRef(INITIAL_METRICS)
  // Store the top row's first index and viewport offset to restore the reading position after a layout change.
  const anchorRef = useRef<{ index: number; offset: number } | null>(null)
  const countRef = useRef(count)
  countRef.current = count
  const [range, setRange] = useState(() => getVisibleRange(count, INITIAL_METRICS, 0, window.innerHeight, window.innerHeight))

  const update = useCallback(() => {
    const grid = gridRef.current
    if (!grid) return
    const m = metricsRef.current
    const vh = window.innerHeight
    const viewTop = -grid.getBoundingClientRect().top
    const stride = m.rowHeight + m.rowGap
    const row = Math.floor(viewTop / stride)
    anchorRef.current = viewTop > 0 ? { index: row * m.columns, offset: viewTop - row * stride } : null
    const next = getVisibleRange(countRef.current, m, viewTop, viewTop + vh, vh)
    setRange((prev) => prev.startIndex === next.startIndex && prev.endIndex === next.endIndex
      && prev.paddingTop === next.paddingTop && prev.paddingBottom === next.paddingBottom ? prev : next)
  }, [gridRef])

  const measure = useCallback(() => {
    const grid = gridRef.current
    if (!grid) return
    const style = getComputedStyle(grid)
    const prev = metricsRef.current
    const next = {
      columns: style.gridTemplateColumns.split(' ').length,
      rowHeight: grid.firstElementChild?.getBoundingClientRect().height || prev.rowHeight,
      rowGap: parseFloat(style.rowGap) || 0,
      columnGap: parseFloat(style.columnGap) || 0,
      width: grid.clientWidth,
    }
    metricsRef.current = next
    const anchor = anchorRef.current
    if (anchor && (next.columns !== prev.columns || next.rowHeight !== prev.rowHeight || next.rowGap !== prev.rowGap)) {
      // Keep the old top row near the viewport top after relayout.
      const target = Math.floor(anchor.index / next.columns) * (next.rowHeight + next.rowGap) + anchor.offset
      getPageScroller().scrollBy(0, target + grid.getBoundingClientRect().top)
    }
    update()
  }, [gridRef, update])

  const hasItems = count > 0
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!hasItems || !grid) return
    measure()
    // Remeasure when grid width or card height changes. Use resize for window-height-only changes.
    const ro = new ResizeObserver(measure)
    ro.observe(grid)
    const scroller = getPageScroller()
    scroller.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      // Discard the old scroll anchor when the list empties because the layout may change.
      anchorRef.current = null
      scroller.removeEventListener('scroll', update)
      window.removeEventListener('resize', measure)
    }
  }, [gridRef, hasItems, measure, update])

  useLayoutEffect(() => update(), [count, update])

  return { ...range, metricsRef }
}
