import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { AppMode } from '../types'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { usePreventBackgroundScroll } from '../hooks/usePreventBackgroundScroll'
import { isTauri } from '../lib/platform'
import { LinkIcon } from './icons'

interface HelpModalProps {
  appMode: AppMode
  isFavoriteCollectionOverview?: boolean
  onClose: () => void
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 640)
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 640)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return isMobile
}

export default function HelpModal({ appMode, isFavoriteCollectionOverview = false, onClose }: HelpModalProps) {
  const isMobile = useIsMobile()
  const modalRef = useRef<HTMLDivElement>(null)
  const isAgentMode = appMode === 'agent'
  useCloseOnEscape(true, onClose)
  usePreventBackgroundScroll(true, modalRef)

  return createPortal(
    <div
      data-no-drag-select
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm animate-overlay-in" />
      <div
        ref={modalRef}
        className="relative z-10 w-full max-w-md rounded-3xl border border-white/50 bg-white/95 p-5 shadow-2xl ring-1 ring-black/5 animate-modal-in dark:border-white/[0.08] dark:bg-gray-900/95 dark:ring-white/10 flex flex-col max-h-[85vh] custom-scrollbar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between gap-4">
          <h3 className="text-base font-semibold text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <svg className="w-5 h-5 text-blue-500" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
              <path d="M12 17h.01" />
            </svg>
            Help
          </h3>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
              aria-label="Close"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain mb-6 text-sm text-gray-600 dark:text-gray-300 space-y-6 custom-scrollbar pr-2 [scrollbar-gutter:stable]">
          <section>
            <h4 className="mb-3 text-sm font-medium text-gray-800 dark:text-gray-200">Reference images</h4>
            <p>The number of reference images depends on the model and provider. Extra images are kept and dimmed. Hover or press and hold for details. Remove extra images or switch models before submitting.</p>
            <p className="mt-2">Scroll the reference area to see more images. On mobile, drag horizontally to reorder them.</p>
            <p className="mt-2">For models and formats that do not support masks, Edit image opens the sketch board. If you already have a mask, the masked image is dimmed. Hover or press and hold to see why. Choose Remove mask in the preview to restore Edit image, or switch to a model and format that supports masks.</p>
          </section>
          {isAgentMode ? (
            <>
              <section>
                <div className="space-y-4">
                  <ul className="list-disc pl-4 space-y-2">
                    <li>Requires a Responses API profile.</li>
                    <li>To let Agent search the web or open URLs, go to <strong className="font-semibold">Settings → Agent</strong> and turn on Web search.</li>
                    <li>Type  <strong className="text-blue-500 dark:text-blue-400 font-medium">@</strong>  to reference an input image or an image from an earlier turn. Agent can also use images from the conversation automatically.</li>
                    <li>Editing and resending a message or regenerating a reply creates a branch you can switch to.</li>
                    <li>Generated images appear in Gallery. By default, deleting a conversation preserves its Gallery tasks.</li>
                  </ul>
                </div>
              </section>
            </>
          ) : isFavoriteCollectionOverview ? (
            <>
              <section>
                <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
                  </svg>
                  Select multiple collections
                </h4>
                <div className="space-y-4">
                  {isMobile ? (
                    <p><strong className="text-blue-500 dark:text-blue-400 font-medium">Swipe left or right</strong> on a collection card to select or deselect it.</p>
                  ) : (
                    <ul className="list-disc pl-4 space-y-2">
                      <li>Click an empty area and <strong className="text-blue-500 dark:text-blue-400 font-medium">drag a selection box</strong> around the cards.</li>
                      <li>Hold  <kbd className="px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs font-sans">Ctrl</kbd>  or  <kbd className="px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs font-sans">⌘</kbd>  and click a card to select or deselect it.</li>
                      <li>Drawing a selection box around a selected card deselects it.</li>
                      <li>Click an empty area to clear the selection.</li>
                    </ul>
                  )}
                </div>
              </section>
              <section>
                <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Bulk actions
                </h4>
                <div className="space-y-4">
                  <p>Select one or more collections to show these actions at the bottom of the page: <strong className="text-gray-500 dark:text-gray-400 font-medium">Clear selection</strong>, <strong className="text-blue-500 dark:text-blue-400 font-medium">Select all collections</strong>, <strong className="text-purple-500 dark:text-purple-400 font-medium">Invert collection selection</strong>, <strong className="text-green-500 dark:text-green-400 font-medium">Download selected</strong>, and <strong className="text-red-500 dark:text-red-400 font-medium">Delete selected</strong>.</p>
                </div>
              </section>
            </>
          ) : isMobile ? (
            <>
              <section>
                <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
                  </svg>
                  Select multiple tasks
                </h4>
                <div className="space-y-4">
                  <p><strong className="text-blue-500 dark:text-blue-400 font-medium">Swipe left or right</strong> on a collection card to select or deselect it.</p>
                </div>
              </section>
              <section>
                <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Bulk actions
                </h4>
                <div className="space-y-4">
                  <p>Select one or more tasks to show these actions at the bottom of the page: <strong className="text-gray-500 dark:text-gray-400 font-medium">Clear selection</strong>, <strong className="text-blue-500 dark:text-blue-400 font-medium">Select all tasks</strong>, <strong className="text-purple-500 dark:text-purple-400 font-medium">Invert task selection</strong>, <strong className="text-yellow-500 dark:text-yellow-400 font-medium">Edit collections</strong>, <strong className="text-green-500 dark:text-green-400 font-medium">Download selected</strong>, and <strong className="text-red-500 dark:text-red-400 font-medium">Delete selected</strong>.</p>
                </div>
              </section>
            </>
          ) : (
            <>
              <section>
                <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
                  </svg>
                  Select multiple tasks
                </h4>
                <div className="space-y-4">
                  <ul className="list-disc pl-4 space-y-2">
                    <li>Click an empty area and <strong className="text-blue-500 dark:text-blue-400 font-medium">drag a selection box</strong>.</li>
                    <li>Hold  <kbd className="px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs font-sans">Ctrl</kbd>  or  <kbd className="px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs font-sans">⌘</kbd>  and click a card to select or deselect it.</li>
                    <li>Drawing a selection box around a selected card deselects it.</li>
                    <li>Click an empty area to clear the selection.</li>
                  </ul>
                </div>
              </section>
              <section>
                <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Bulk actions
                </h4>
                <div className="space-y-4">
                  <p>Select one or more tasks to show these actions at the bottom of the page: <strong className="text-gray-500 dark:text-gray-400 font-medium">Clear selection</strong>, <strong className="text-blue-500 dark:text-blue-400 font-medium">Select all tasks</strong>, <strong className="text-purple-500 dark:text-purple-400 font-medium">Invert task selection</strong>, <strong className="text-yellow-500 dark:text-yellow-400 font-medium">Edit collections</strong>, <strong className="text-green-500 dark:text-green-400 font-medium">Download selected</strong>, and <strong className="text-red-500 dark:text-red-400 font-medium">Delete selected</strong>.</p>
                </div>
              </section>
            </>
          )}
          {isTauri && (
            <section>
              <h4 className="mb-4 text-sm font-medium text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                <LinkIcon className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                Import links
              </h4>
              <ul className="list-disc pl-4 space-y-2">
                <li><strong className="text-blue-500 dark:text-blue-400 font-medium">Copy an import link</strong> from your browser or another app and return to the desktop app. Confirm when prompted to import the profile.</li>
                <li>Open a  <code className="rounded bg-gray-100 px-1 py-0.5 text-[0.85em] text-gray-700 dark:bg-white/[0.06] dark:text-gray-200">gpt-image-studio://</code>  link to launch the desktop app and review the import.</li>
              </ul>
            </section>
          )}
        </div>

      </div>
    </div>,
    document.body
  )
}
