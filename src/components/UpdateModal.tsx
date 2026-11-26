import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { refreshClientUpdate, requestClientUpdateInstall, startClientUpdateDownload, useClientUpdate } from '../hooks/useClientUpdate'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { usePreventBackgroundScroll } from '../hooks/usePreventBackgroundScroll'
import { PULL_THRESHOLD, usePullUpToLoad } from '../hooks/usePullUpToLoad'
import { checkForUpdates, ignoreReleaseVersion, loadOlderReleases, setUpdateModalOpen, updateModalScrollRef, useReleaseUpdates } from '../hooks/useReleaseUpdates'
import { formatUpdateProgress } from '../lib/clientUpdate'
import { isTauri, openExternal } from '../lib/platform'
import { compareVersions, MANUAL_CHECK_MIN_INTERVAL_MS, RELEASES_PAGE_URL, shouldShowUpdate, stripReleaseHeading } from '../lib/releaseUpdates'
import { useStore } from '../store'
import MarkdownRenderer from './MarkdownRenderer'
import { CloseIcon, ExternalLinkIcon } from './icons'

function formatReleaseDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

const CLIENT_UPDATE_LABELS = {
  idle: 'Download',
  downloading: 'Downloading…',
  ready: 'Install',
  installing: 'Installing…',
}

// Subscribe to progress in the button so frequent updates do not rerender the whole dialog.
function ClientUpdateButton({ version }: { version: string }) {
  const status = useClientUpdate((s) => s.status)
  const progress = useClientUpdate((s) => s.progress)

  // Check for a local installer again when the latest version changes.
  useEffect(() => {
    void refreshClientUpdate()
  }, [version])

  const handleClick = () => {
    if (status !== 'ready') return void startClientUpdateDownload(version)
    requestClientUpdateInstall(version)
  }

  const label = status === 'downloading' && progress ? `Downloading ${formatUpdateProgress(progress)}` : CLIENT_UPDATE_LABELS[status]
  return (
    <button
      type="button"
      disabled={status === 'downloading' || status === 'installing'}
      onClick={handleClick}
      className="whitespace-nowrap rounded-xl bg-blue-500 px-3 py-2 text-sm font-medium text-white tabular-nums sm:px-4 transition hover:bg-blue-600 disabled:cursor-default disabled:opacity-70 disabled:hover:bg-blue-500"
    >
      {label}
    </button>
  )
}

function UpdateModalContent() {
  const releases = useReleaseUpdates((s) => s.releases)
  const hasMore = useReleaseUpdates((s) => s.hasMore)
  const ignoredVersion = useReleaseUpdates((s) => s.ignoredVersion)
  const checkError = useReleaseUpdates((s) => s.checkError)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // First index to scroll to after appending a page. Use -1 to stay put.
  const scrollToRef = useRef(-1)
  const close = () => setUpdateModalOpen(false)
  useCloseOnEscape(true, close)
  usePreventBackgroundScroll(true, updateModalScrollRef)

  const latest = releases[0]

  const run = async (task: () => Promise<unknown>) => {
    setLoading(true)
    setError('')
    try {
      await task()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const loadMore = () => {
    if (loading || !hasMore) return
    scrollToRef.current = releases.length
    void run(() => loadOlderReleases())
  }

  const { pull, dragging, armed } = usePullUpToLoad(updateModalScrollRef, loadMore)

  useEffect(() => {
    // Load versions when opening the dialog before data is available, such as after a failed startup check.
    if (!useReleaseUpdates.getState().releases.length) void run(() => checkForUpdates())
  }, [])

  useEffect(() => {
    // Scroll to the first new result so the loaded page is visible.
    const idx = scrollToRef.current
    if (idx < 0 || idx >= releases.length) return
    scrollToRef.current = -1
    const el = updateModalScrollRef.current
    const item = el?.querySelector<HTMLElement>(`[data-release-index="${idx}"]`)
    if (el && item) el.scrollTo({ top: item.offsetTop - 12, behavior: 'smooth' })
  }, [releases.length])

  const hasUpdate = Boolean(latest && compareVersions(latest.version, __APP_VERSION__) > 0)
  const showClientUpdate = isTauri && hasUpdate
  // The body already shows loading or failure details when empty. Keep the header status brief.
  const status = !releases.length
    ? !loading && (error || checkError)
      ? { label: 'Update check failed', text: 'text-red-600 dark:text-red-400', dot: 'bg-red-500 ring-red-500/20' }
      : { label: 'Current version', text: 'text-gray-500 dark:text-gray-400', dot: 'bg-gray-300 ring-gray-300/25 dark:bg-gray-600 dark:ring-gray-600/30' }
    : hasUpdate
      ? { label: 'Update available', text: 'font-medium text-blue-600 dark:text-blue-400', dot: 'bg-blue-500 ring-blue-500/20' }
      : checkError
        ? { label: `Check failed: ${checkError}`, text: 'text-red-600 dark:text-red-400', dot: 'bg-red-500 ring-red-500/20' }
        : { label: 'You’re up to date', text: 'text-gray-500 dark:text-gray-400', dot: 'bg-emerald-500 ring-emerald-500/20' }
  const pullText = loading
    ? 'Loading…'
    : !hasMore
      ? 'No earlier versions'
      : armed
        ? 'Release to load earlier versions'
        : 'Keep scrolling to load earlier versions'
  const progress = loading ? 0 : Math.min(pull / PULL_THRESHOLD, 1)

  return createPortal(
    <div
      data-no-drag-select
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      onClick={close}
    >
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm animate-overlay-in" />
      <div
        className="relative z-10 flex h-[85vh] max-h-[720px] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/50 bg-white/95 shadow-2xl ring-1 ring-black/5 animate-modal-in dark:border-white/[0.08] dark:bg-gray-900/95 dark:ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start gap-3 border-b border-gray-100 px-5 py-4 dark:border-white/[0.08]">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <h3 className="text-base font-bold text-gray-800 dark:text-gray-100">Updates</h3>
              {isTauri && (
                <button
                  type="button"
                  onClick={() => void openExternal(latest?.url ?? RELEASES_PAGE_URL)}
                  className="flex items-center gap-1 text-xs text-gray-400 transition-colors hover:text-blue-500 dark:text-gray-500 dark:hover:text-blue-400"
                >
                  <ExternalLinkIcon className="h-3.5 w-3.5" />
                  Open on GitHub
                </button>
              )}
            </div>
            {/* Cached results may be stale after a failed check. Show a known update first and avoid claiming the app is current. */}
            <div className={`mt-1.5 flex min-w-0 items-center gap-2 text-xs ${status.text}`}>
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ring-[3px] ${status.dot}`} />
              <span title={status.label} className="min-w-0 truncate">{status.label}</span>
              <span data-selectable-text className="shrink-0 font-mono text-gray-400 dark:text-gray-500">
                {hasUpdate ? `v${__APP_VERSION__} → ${latest?.tag}` : `v${__APP_VERSION__}`}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            className="-mr-1 shrink-0 rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
            aria-label="Close"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="relative min-h-0 flex-1 overflow-hidden">
          <div
            ref={updateModalScrollRef}
            className={`custom-scrollbar relative h-full overflow-y-auto overscroll-contain px-5 py-4 ${dragging ? '' : 'transition-transform duration-200 ease-out'}`}
            style={{ transform: pull ? `translateY(${-pull}px)` : undefined }}
          >
            {releases.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-gray-500 dark:text-gray-400">
                {loading ? 'Loading release information…' : error ? (
                  <>
                    <span>Could not load releases: {error}</span>
                    <button type="button" onClick={() => void run(() => checkForUpdates(MANUAL_CHECK_MIN_INTERVAL_MS))} className="text-blue-500 hover:underline">Retry</button>
                  </>
                ) : 'No release information available'}
              </div>
            ) : (
              <div className="space-y-4">
                {releases.map((release, idx) => {
                  const cmp = compareVersions(release.version, __APP_VERSION__)
                  return (
                    <section
                      key={release.tag}
                      data-release-index={idx}
                      className={`rounded-2xl p-4 ${cmp > 0 ? 'bg-blue-50/80 ring-1 ring-blue-100 dark:bg-blue-500/[0.08] dark:ring-blue-400/15' : 'bg-black/[0.03] dark:bg-white/[0.04]'}`}
                    >
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <h4 className="text-[15px] font-bold text-gray-800 dark:text-gray-100">{release.tag}</h4>
                        {idx === 0 && cmp > 0 && <span className="text-xs font-medium text-blue-500 dark:text-blue-400">Latest</span>}
                        {cmp === 0 && <span className="text-xs text-gray-400 dark:text-gray-500">Current version</span>}
                        <span className="ml-auto text-xs text-gray-400 dark:text-gray-500">{formatReleaseDate(release.publishedAt)}</span>
                      </div>
                      <div data-selectable-text className="text-sm leading-relaxed text-gray-700 dark:text-gray-200">
                        <MarkdownRenderer content={stripReleaseHeading(release.body, release.version).trim() || 'No release notes available.'} />
                      </div>
                    </section>
                  )
                })}
                {/* Move the footer with the pulled list and return both together on release. */}
                <div className={`flex items-center justify-center gap-2 pb-2 text-xs transition-colors ${armed && hasMore && !loading ? 'text-blue-500 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500'}`}>
                  {error && !loading ? (
                    <>
                      <span>Could not load: {error}</span>
                      <button type="button" onClick={loadMore} className="text-blue-500 hover:underline">Retry</button>
                    </>
                  ) : (
                    <>
                      {(loading || hasMore) && (
                        <span
                          className={`inline-flex ${dragging ? '' : 'transition-transform duration-200 ease-out'}`}
                          style={{ transform: `rotate(${progress * 360}deg)` }}
                        >
                          <svg className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" />
                            <circle
                              cx="12"
                              cy="12"
                              r="9"
                              stroke="currentColor"
                              strokeWidth="3"
                              strokeLinecap="round"
                              pathLength={100}
                              strokeDasharray={`${loading ? 25 : 10 + progress * 65} 100`}
                              transform="rotate(-90 12 12)"
                            />
                          </svg>
                        </span>
                      )}
                      <span>{pullText}</span>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-gray-100 p-3 dark:border-white/[0.08] sm:p-4">
          {latest && shouldShowUpdate(latest, __APP_VERSION__, ignoredVersion) && (
            <button
              type="button"
              onClick={() => {
                ignoreReleaseVersion(latest.version)
                close()
              }}
              className="whitespace-nowrap rounded-xl px-2 py-2 text-xs text-gray-500 transition sm:px-3 sm:text-sm hover:bg-black/[0.05] hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
            >
              Skip this version
            </button>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={close}
              className="whitespace-nowrap rounded-xl border border-transparent bg-black/[0.04] px-3 py-2 text-sm text-gray-600 sm:px-4 transition hover:bg-black/[0.07] dark:bg-white/[0.06] dark:text-gray-400 dark:hover:bg-white/[0.1]"
            >
              Close
            </button>
            {!isTauri && (
              <button
                type="button"
                onClick={() => void openExternal(latest?.url ?? RELEASES_PAGE_URL)}
                className="whitespace-nowrap rounded-xl bg-blue-500 px-3 py-2 text-sm font-medium text-white sm:px-4 transition hover:bg-blue-600"
              >
                View on GitHub
              </button>
            )}
            {showClientUpdate && latest && <ClientUpdateButton version={latest.version} />}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default function UpdateModal() {
  const modalOpen = useReleaseUpdates((s) => s.modalOpen)
  if (!modalOpen) return null
  return <UpdateModalContent />
}
