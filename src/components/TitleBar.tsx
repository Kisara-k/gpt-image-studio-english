import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { TITLEBAR_HEIGHT } from '../lib/platform'

const BUTTON = 'flex h-full w-[46px] items-center justify-center text-gray-500 transition-colors dark:text-gray-400'

/**
 * The frameless desktop window uses a drag area and three controls in its custom title bar.
 * Reserve its height with --safe-area-top and TITLEBAR_HEIGHT so the page header background extends under the title bar.
 * Tauri handles double-click maximize. Close emits the usual request, including confirmation and saving.
 */
export default function TitleBar() {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const win = getCurrentWindow()
    const sync = () => win.isMaximized().then(setMaximized).catch((err) => console.warn('Could not read the window state:', err))
    void sync()
    // Check window state no more than once per animation frame during resizing.
    let frame = 0
    const unlisten = win.onResized(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => void sync())
    })
    return () => {
      cancelAnimationFrame(frame)
      void unlisten.then((fn) => fn())
    }
  }, [])

  const run = (action: string, fn: () => Promise<void>) => fn().catch((err) => console.error(`${action} failed:`, err))

  return (
    <div data-no-drag-select className="fixed inset-x-0 top-0 z-[130] flex select-none" style={{ height: TITLEBAR_HEIGHT }}>
      <div data-tauri-drag-region className="flex-1" />
      <button type="button" aria-label="Minimize" className={`${BUTTON} hover:bg-black/[0.06] dark:hover:bg-white/[0.08]`} onClick={() => run('Minimize window', () => getCurrentWindow().minimize())}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" /></svg>
      </button>
      <button type="button" aria-label={maximized ? 'Restore' : 'Maximize'} className={`${BUTTON} hover:bg-black/[0.06] dark:hover:bg-white/[0.08]`} onClick={() => run('Toggle maximize', () => getCurrentWindow().toggleMaximize())}>
        {maximized
          ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true"><path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" /></svg>
          : <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true"><path d="M.5.5h9v9h-9z" /></svg>}
      </button>
      <button type="button" aria-label="Close" className={`${BUTTON} hover:bg-[#c42b1c] hover:text-white dark:hover:text-white`} onClick={() => run('Close window', () => getCurrentWindow().close())}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
      </button>
    </div>
  )
}
