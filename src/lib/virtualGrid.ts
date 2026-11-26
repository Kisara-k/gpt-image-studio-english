/** Fixed-row grid layout measurements in pixels, taken from the rendered grid. */
export interface GridMetrics {
  columns: number
  rowHeight: number
  rowGap: number
  columnGap: number
  width: number
}

/**
 * Take the viewport top and bottom relative to the grid and render overscan pixels beyond each.
 * Render at least one row so the spacers and rendered rows add up to the full grid height, or row count × pitch minus the final gap.
 */
export function getVisibleRange(count: number, m: GridMetrics, viewTop: number, viewBottom: number, overscan: number) {
  const rows = Math.ceil(count / m.columns)
  if (!rows) return { startIndex: 0, endIndex: 0, paddingTop: 0, paddingBottom: 0 }
  const stride = m.rowHeight + m.rowGap
  const startRow = Math.min(rows - 1, Math.max(0, Math.floor((viewTop - overscan) / stride)))
  const endRow = Math.min(rows, Math.max(startRow + 1, Math.ceil((viewBottom + overscan) / stride)))
  return {
    startIndex: startRow * m.columns,
    endIndex: Math.min(count, endRow * m.columns),
    paddingTop: startRow * stride,
    paddingBottom: (rows - endRow) * stride,
  }
}

/** Return the indices of cards intersecting the grid-relative rectangle. Exclude gaps from the card bounds. */
export function getIndexesInRect(count: number, m: GridMetrics, rect: { left: number; top: number; right: number; bottom: number }) {
  const stride = m.rowHeight + m.rowGap
  const colWidth = (m.width - (m.columns - 1) * m.columnGap) / m.columns
  const colStride = colWidth + m.columnGap
  const rows = Math.ceil(count / m.columns)
  const firstRow = Math.max(0, Math.floor(rect.top / stride))
  const lastRow = Math.min(rows - 1, Math.floor(rect.bottom / stride))
  const result: number[] = []
  for (let row = firstRow; row <= lastRow; row++) {
    const top = row * stride
    if (!(rect.top < top + m.rowHeight && rect.bottom > top)) continue
    for (let col = 0; col < m.columns; col++) {
      const idx = row * m.columns + col
      if (idx >= count) break
      const left = col * colStride
      if (rect.left < left + colWidth && rect.right > left) result.push(idx)
    }
  }
  return result
}
