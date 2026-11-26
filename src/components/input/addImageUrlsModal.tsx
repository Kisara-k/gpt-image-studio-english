import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getInputImageLimit, getInputImageProfile } from '../../lib/inputImageLimits'
import { addImageFromUrl, useStore } from '../../store'
import { isTauri } from '../../lib/platform'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import { usePreventBackgroundScroll } from '../../hooks/usePreventBackgroundScroll'
import { LinkIcon } from '../icons'

/** Download one reference image per URL in order and keep the original URLs. */
export default function AddImageUrlsModal({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  const [errorLines, setErrorLines] = useState<Set<number>>(() => new Set())
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const inputImageLimit = useStore((s) => getInputImageLimit(getInputImageProfile(s)))
  const panelRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLDivElement>(null)

  const handleClose = () => {
    if (!progress) onClose()
  }

  useCloseOnEscape(true, handleClose)
  usePreventBackgroundScroll(true, panelRef)

  const handleSubmit = async () => {
    if (progress) return
    const showToast = useStore.getState().showToast
    const lines = text.split('\n').map((line) => line.trim())
    if (!lines.some(Boolean)) {
      showToast('Enter an image URL', 'error')
      return
    }

    const invalidLines = lines.flatMap((line, idx) => {
      if (!line) return []
      if (/\s/.test(line)) return [idx]
      try {
        return /^https?:$/.test(new URL(line).protocol) ? [] : [idx]
      } catch {
        return [idx]
      }
    })
    if (invalidLines.length) {
      setErrorLines(new Set(invalidLines))
      showToast(`${invalidLines.length < lines.filter(Boolean).length ? 'Some' : ''} invalid HTTP or HTTPS URLs`, 'error')
      return
    }

    const urls = [...new Set(lines.filter(Boolean))]

    setErrorLines(new Set())
    setProgress({ done: 0, total: urls.length })
    // Cancel additions if switching Privacy mode unmounts the dialog so results cannot reach the new input.
    const epoch = useStore.getState().privacyModeEpoch
    const countBefore = useStore.getState().inputImages.length
    const failures: Array<{ url: string; reason: string }> = []
    for (const url of urls) {
      if (useStore.getState().privacyModeEpoch !== epoch) return
      try {
        await addImageFromUrl(url)
      } catch (err) {
        console.warn('addImageFromUrl failed', url, err)
        failures.push({
          url,
          // A failed fetch can expose only a TypeError and no details.
          reason: err instanceof TypeError
            ? isTauri ? 'The URL may be invalid or the network may be unavailable' : 'The URL may be invalid, unreachable, or blocked by CORS'
            : err instanceof Error ? err.message : String(err),
        })
      }
      setProgress((current) => current && { ...current, done: current.done + 1 })
    }
    if (useStore.getState().privacyModeEpoch !== epoch) return

    setProgress(null)
    const added = useStore.getState().inputImages.length - countBefore
    const duplicated = urls.length - failures.length - added
    const summary = [added > 0 && `Reference images added: ${added}`, duplicated > 0 && `Duplicates skipped: ${duplicated}`].filter(Boolean).join('. ')
    if (!failures.length) {
      showToast(summary, 'success')
      onClose()
      return
    }

    // Keep and highlight failed URLs. Successful URLs were already added.
    setText(failures.map((item) => item.url).join('\n'))
    setErrorLines(new Set(failures.map((_, idx) => idx)))
    if (failures.length === 1) {
      const failureText = `Could not add image URLs: ${failures[0].reason}`
      showToast(summary ? `${summary}. ${failureText}` : failureText, 'error')
      return
    }

    // List each failed URL and its own reason.
    useStore.getState().setConfirmDialog({
      title: 'Some images could not be added',
      message: `${summary ? `${summary}. ` : ''}These URLs could not be added and remain in the input:`,
      content: (
        <div className="space-y-2">
          {failures.map((item) => (
            <div key={item.url} className="overflow-hidden rounded-lg text-xs leading-relaxed">
              <div className="break-all bg-red-50 px-2 py-1 font-mono text-red-600 dark:bg-red-500/10 dark:text-red-400">{item.url}</div>
              <div className="bg-black/[0.03] px-2 py-1 text-gray-500 dark:bg-white/[0.04] dark:text-gray-400">{item.reason}</div>
            </div>
          ))}
        </div>
      ),
      confirmText: 'Got it',
      showCancel: false,
    })
  }

  return createPortal(
    <div
      data-no-drag-select
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      onClick={handleClose}
    >
      <div className="absolute inset-0 bg-black/20 dark:bg-black/40 backdrop-blur-md animate-overlay-in" />
      <div
        ref={panelRef}
        className="relative z-10 flex max-h-full w-full max-w-md flex-col rounded-3xl border border-white/50 bg-white/90 p-6 shadow-[0_8px_40px_rgb(0,0,0,0.12)] ring-1 ring-black/5 backdrop-blur-xl animate-confirm-in dark:border-white/[0.08] dark:bg-gray-900/90 dark:shadow-[0_8px_40px_rgb(0,0,0,0.4)] dark:ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-2 flex shrink-0 items-center gap-2 text-base font-bold text-gray-800 dark:text-gray-100">
          <LinkIcon className="h-5 w-5 shrink-0 text-blue-500" />
          Add image URLs
        </h3>
        {/* On short windows, scroll instructions and input while leaving the title and actions visible. */}
        <div className="custom-scrollbar -mx-2 min-h-0 overflow-y-auto overscroll-contain px-2">
          <p className="mb-3 text-sm leading-relaxed text-gray-500 dark:text-gray-400 text-pretty">
            Enter one image URL per line. The current model uses up to {inputImageLimit}  reference images. Extra images stay in the list and are dimmed. The original URLs are kept for providers that require them.
          </p>
          {/* Use transparent input text and an identically laid-out overlay to highlight invalid lines without wrapping.
              The overlay has no scrollbar and a different scroll range, so translate its content to match the editor's scroll position. */}
          <div className="relative h-40">
            <div
              aria-hidden
              className={`absolute inset-0 overflow-hidden whitespace-pre rounded-xl border border-transparent bg-black/[0.04] font-mono text-xs leading-relaxed text-gray-700 dark:bg-white/[0.06] dark:text-gray-200 ${progress ? 'opacity-60' : ''}`}
            >
              <div ref={highlightRef} className="px-3 py-2">
                {text.split('\n').map((line, idx) => (
                  <div key={idx} className={errorLines.has(idx) ? 'text-red-500 dark:text-red-400' : undefined}>
                    {line || ' '}
                  </div>
                ))}
              </div>
            </div>
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setErrorLines(new Set())
              }}
              onScroll={(e) => {
                if (!highlightRef.current) return
                highlightRef.current.style.transform = `translate(${-e.currentTarget.scrollLeft}px, ${-e.currentTarget.scrollTop}px)`
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  void handleSubmit()
                }
              }}
              disabled={Boolean(progress)}
              autoFocus
              wrap="off"
              spellCheck={false}
              placeholder={'https://example.com/a.png\nhttps://example.com/b.jpg'}
              className="custom-scrollbar absolute inset-0 h-full w-full resize-none rounded-xl border border-transparent bg-transparent px-3 py-2 font-mono text-xs leading-relaxed text-transparent caret-gray-700 outline-none transition placeholder:text-gray-400 focus:border-blue-300 dark:caret-gray-200 dark:placeholder:text-gray-500 dark:focus:border-blue-500/50"
            />
          </div>
        </div>
        <div className="mt-4 flex shrink-0 gap-2">
          <button
            onClick={handleClose}
            disabled={Boolean(progress)}
            className="flex-1 py-2 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] text-sm text-gray-600 dark:text-gray-400 hover:bg-black/[0.07] dark:hover:bg-white/[0.1] transition disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            onClick={() => void handleSubmit()}
            disabled={Boolean(progress)}
            className="flex-1 py-2 rounded-xl bg-blue-500 text-sm font-medium text-white hover:bg-blue-600 transition disabled:cursor-not-allowed disabled:opacity-60"
          >
            {progress ? `Adding ${progress.done}/${progress.total}` : 'Add'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
