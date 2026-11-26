import { create } from 'zustand'

/** Unit for the count below the progress bar. Omit to show the current step alone. */
export type DataProgressUnit = 'image' | 'file' | 'byte'

export interface DataProgress {
  mode: 'export' | 'import'
  stage: string
  done: number
  /** Zero total means indeterminate progress. */
  total: number
  unit?: DataProgressUnit
  /** Allow cancellation before database writes begin so an import cannot leave partial data. */
  cancelable: boolean
}

// Keep progress in a separate store so exporting or importing does not rerender Settings.
export const useDataProgress = create<{ progress: DataProgress | null }>(() => ({ progress: null }))

// Track the whole Settings operation, including picking a destination, so Privacy mode can keep the transfer open.
export const useSettingsDataTransfer = create<{ mode: DataProgress['mode'] | null }>(() => ({ mode: null }))

// Write counts at most every 100 ms within a step to avoid rendering for each image.
const THROTTLE_MS = 100

let controller: AbortController | null = null
let lastEmitAt = 0

/** Start an export or import and return its cancellation signal. */
export function startDataProgress(mode: DataProgress['mode'], cancelable: boolean) {
  controller = new AbortController()
  lastEmitAt = Date.now()
  useDataProgress.setState({ progress: { mode, stage: 'Preparing', done: 0, total: 0, cancelable } })
  return controller.signal
}

/** Report stage and count. Update immediately on stage or unit changes or completion. Throttle the rest with THROTTLE_MS. */
export function updateDataProgress(stage: string, done = 0, total = 0, unit?: DataProgressUnit) {
  const prev = useDataProgress.getState().progress
  if (!prev) return
  const now = Date.now()
  const changed = prev.stage !== stage || prev.unit !== unit || prev.total !== total
  if (!changed && done < total && now - lastEmitAt < THROTTLE_MS) return
  lastEmitAt = now
  useDataProgress.setState({ progress: { ...prev, stage, done, total, unit } })
}

export function setDataProgressCancelable(cancelable: boolean) {
  const prev = useDataProgress.getState().progress
  if (prev && prev.cancelable !== cancelable) useDataProgress.setState({ progress: { ...prev, cancelable } })
}

/** Cancel only when the active step allows it. */
export function cancelDataProgress() {
  if (!useDataProgress.getState().progress?.cancelable) return
  controller?.abort()
}

export function endDataProgress() {
  controller = null
  useDataProgress.setState({ progress: null })
}
