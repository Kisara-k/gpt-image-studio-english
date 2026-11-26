import { useStore } from '../store'
import { renderMessage } from './ConfirmDialog'
import { PathBox } from './settings/saveDirMigration'

/** Each notice has a title, a short summary, and optional paths and detail paragraphs. */
export interface NoticeSection {
  title: string
  message: string
  paths?: Array<[string, string]>
  details?: string[]
}

// Match the save folder migration dialog. Put paths in their own boxes and details in smaller paragraphs.
function SectionBody({ paths = [], details = [] }: Pick<NoticeSection, 'paths' | 'details'>) {
  return (
    <>
      {paths.length > 0 && <PathBox rows={paths} />}
      {details.map((text, idx) => (
        <p key={idx} data-selectable-text className="break-all text-xs leading-relaxed text-gray-500 dark:text-gray-400">
          {renderMessage(text)}
        </p>
      ))}
    </>
  )
}

/** Combine desktop startup notices into one dialog. The first provides the title and lead, and later notices use dividers and subheadings. */
export function showStartupNotices(sections: NoticeSection[]) {
  if (!sections.length) return
  const [first, ...rest] = sections
  const hasBody = Boolean(first.paths?.length || first.details?.length || rest.length)
  useStore.getState().setConfirmDialog({
    title: first.title,
    message: first.message,
    content: hasBody
      ? (
        <div className="space-y-3">
          <SectionBody paths={first.paths} details={first.details} />
          {rest.map((section, idx) => (
            <div key={idx} className="space-y-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
              <div className="text-sm font-medium text-gray-700 dark:text-gray-200">{section.title}</div>
              <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">{section.message}</p>
              <SectionBody paths={section.paths} details={section.details} />
            </div>
          ))}
        </div>
      )
      : undefined,
    confirmText: 'Got it',
    showCancel: false,
    tone: 'warning',
  })
}
