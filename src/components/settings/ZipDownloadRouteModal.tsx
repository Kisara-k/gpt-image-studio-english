import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ZipDownloadRoute } from '../../types'
import { Checkbox } from '../Checkbox'
import { CloseIcon } from '../icons'

export const ZIP_DOWNLOAD_ROUTE_OPTIONS: Array<{ route: ZipDownloadRoute; label: string; description: string }> = [
  { route: 'task-selection', label: 'Tasks → Multiple selection', description: 'Download selected tasks from Gallery or a collection. Select them with a drag box, Ctrl/⌘-click, or a swipe on mobile.' },
  { route: 'favorite-collection-selection', label: 'Collections → Multiple selection', description: 'Download selected collections from the collection overview.' },
  { route: 'image-context-menu-all', label: 'Image context menu → Download all', description: 'Download all outputs in the image’s group from its context menu.' },
  { route: 'task-detail-all', label: 'Task details → Download all', description: 'Download all output images for the task.' },
  { route: 'task-detail-partial', label: 'Task details → Download preview images', description: 'Download the previews saved during streaming generation.' },
  { route: 'agent-round-all', label: 'Agent turn → Download all images', description: 'Download every image associated with an Agent reply.' },
]

interface ZipDownloadRouteModalProps {
  routes: ZipDownloadRoute[]
  scrollBoundaryRef: RefObject<HTMLDivElement | null>
  onSetEnabled: (route: ZipDownloadRoute, enabled: boolean) => void
  onClose: () => void
}

export default function ZipDownloadRouteModal({
  routes,
  scrollBoundaryRef,
  onSetEnabled,
  onClose,
}: ZipDownloadRouteModalProps) {
  return createPortal(
    <div
      data-no-drag-select
      className="fixed inset-0 z-[110] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/20 dark:bg-black/40 backdrop-blur-md animate-overlay-in" />
      <div
        className="relative z-10 w-full max-w-md rounded-3xl bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl border border-white/50 dark:border-white/[0.08] shadow-[0_8px_40px_rgb(0,0,0,0.12)] dark:shadow-[0_8px_40px_rgb(0,0,0,0.4)] ring-1 ring-black/5 dark:ring-white/10 animate-confirm-in flex flex-col max-h-[85vh] sm:max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 p-6 pb-2">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h3 className="text-base font-bold text-gray-800 dark:text-gray-100">Download batches as ZIP files</h3>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
              aria-label="Close"
            >
              <CloseIcon className="h-5 w-5" />
            </button>
          </div>

          <div data-selectable-text className="text-sm leading-relaxed text-gray-500 dark:text-gray-400">
            Choose which bulk download actions bundle images into one ZIP archive.
          </div>
        </div>

        <div ref={scrollBoundaryRef} className="flex-1 overflow-y-auto px-6 space-y-3 custom-scrollbar min-h-0 py-2">
          {ZIP_DOWNLOAD_ROUTE_OPTIONS.map((option) => {
            const isChecked = routes.includes(option.route)
            return (
              <div
                key={option.route}
                role="checkbox"
                aria-checked={isChecked}
                tabIndex={0}
                onClick={() => onSetEnabled(option.route, !isChecked)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  onSetEnabled(option.route, !isChecked)
                }}
                className={`cursor-pointer rounded-2xl border p-3.5 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${isChecked ? 'border-transparent bg-blue-50 dark:bg-blue-500/[0.1]' : 'border-transparent bg-black/[0.04] hover:bg-black/[0.07] dark:bg-white/[0.06] dark:hover:bg-white/[0.08]'}`}
              >
                <div onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    checked={isChecked}
                    onChange={(checked) => onSetEnabled(option.route, checked)}
                    label={<span className="text-sm font-medium text-gray-700 dark:text-gray-200">{option.label}</span>}
                  />
                </div>
                <div data-selectable-text className="mt-1.5 pl-6 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                  {option.description}
                </div>
              </div>
            )
          })}
        </div>

        <div className="shrink-0 p-6 pt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl bg-blue-500 py-2 text-sm font-medium text-white transition hover:bg-blue-600"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
