import { useEffect, useState } from 'react'
import { changeDataDir, getStorageInfo, openStorageDir, pickDataDir, type StorageInfo } from '../../lib/dbTauri'
import { formatBytes } from '../../lib/formatBytes'
import { flushTauriStorage } from '../../lib/tauriStorage'
import { useStore } from '../../store'
import { ExternalLinkIcon } from '../icons'
import { PathBox } from './saveDirMigration'

/** Desktop storage totals and controls for changing the data folder. */
export default function StorageInfoSection() {
  const showToast = useStore((s) => s.showToast)
  const setConfirmDialog = useStore((s) => s.setConfirmDialog)
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getStorageInfo()
      .then(setInfo)
      .catch((err) => {
        console.error('Could not read storage information:', err)
        setError(err instanceof Error ? err.message : String(err))
      })
  }, [])

  const handleOpen = async () => {
    try {
      await openStorageDir()
    } catch (err) {
      console.error('Could not open the data folder:', err)
      showToast(err instanceof Error ? err.message : 'Could not open the data folder', 'error')
    }
  }

  const handleChange = async () => {
    const change = await pickDataDir().catch((err) => {
      console.error('Could not select the data folder:', err)
      setConfirmDialog({
        title: 'This folder cannot be used',
        message: err instanceof Error ? err.message : String(err),
        confirmText: 'Got it',
        showCancel: false,
      })
      return null
    })
    if (!change) return
    if (change.blocked) {
      setConfirmDialog({
        title: 'This folder cannot be used',
        message: change.blocked,
        content: <PathBox rows={[['Current folder', change.from], ['Selected folder', change.to]]} />,
        confirmText: 'Got it',
        showCancel: false,
      })
      return
    }
    setConfirmDialog({
      title: 'Change data folder',
      message: `Copy **${change.files}** files (${formatBytes(change.bytes)}) to the new folder and restart the app.`,
      content: (
        <div className="space-y-3">
          <PathBox rows={[['Previous folder', change.from], ['New folder', change.to]]} />
          <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            The old folder will be removed after the move. Active tasks will be interrupted.
          </p>
        </div>
      ),
      confirmText: 'Change and restart',
      busyText: 'Restarting…',
      awaitAction: true,
      action: async () => {
        try {
          // Save outstanding settings before restart.
          await flushTauriStorage()
          await changeDataDir()
          return false
        } catch (err) {
          console.error('Could not change the data folder:', err)
          showToast(err instanceof Error ? err.message : 'Could not change the data folder', 'error')
          return true
        }
      },
    })
  }

  const rows = info
    ? [
        ['Database', formatBytes(info.dbBytes)],
        ['Originals', `${formatBytes(info.imageBytes)} (${info.imageCount} images)`],
        ['Thumbnails', formatBytes(info.thumbnailBytes)],
      ]
    : []

  return (
    <div className="rounded-2xl border border-transparent bg-black/[0.04] p-4 dark:bg-white/[0.06] space-y-4">
      <div className="flex items-center gap-2 mb-1">
        <svg className="w-4 h-4 text-gray-700 dark:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" />
        </svg>
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Local storage</h4>
      </div>
      {error ? (
        <p className="text-xs text-red-500 dark:text-red-400 break-all">{error}</p>
      ) : (
        <div className="space-y-2 text-xs text-gray-500 dark:text-gray-400">
          <div className="break-all">
            <span className="text-gray-600 dark:text-gray-300">Data folder:</span>
            <span className="select-text">{info?.dataDir ?? 'Reading…'}</span>
            {info && (
              // Match the inline path text and emphasize the control only on hover.
              <button
                type="button"
                onClick={handleOpen}
                title="Open data folder"
                aria-label="Open data folder"
                className="ml-1 inline-flex align-[-2px] text-gray-400 transition hover:text-blue-500 dark:text-gray-500 dark:hover:text-blue-400"
              >
                <ExternalLinkIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {/* Reserve a row while calculating so the result cannot shift content or clamp a restored scroll position. */}
          {rows.length > 0 ? (
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              {rows.map(([label, value]) => (
                <span key={label}>
                  <span className="text-gray-600 dark:text-gray-300">{label}:</span>
                  {value}
                </span>
              ))}
            </div>
          ) : (
            <div>Calculating storage use…</div>
          )}
        </div>
      )}
      <button
        onClick={handleChange}
        className="w-full rounded-xl bg-gray-100/80 px-4 py-2.5 text-sm font-medium text-gray-700 transition-all hover:bg-gray-200 hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white flex items-center justify-center gap-2"
      >
        Change data folder
      </button>
    </div>
  )
}
