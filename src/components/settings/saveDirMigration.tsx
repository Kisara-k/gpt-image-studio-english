import type { ReactNode } from 'react'
import { trackDataTransfer } from '../../lib/dataOperations'
import { formatBytes } from '../../lib/formatBytes'
import { copyTextToClipboard, getClipboardFailureMessage } from '../../lib/clipboard'
import { changeDefaultSaveDir, migrateDefaultSaveDir, type MoveIssue, type MoveReport } from '../../lib/saveFile'
import { useStore } from '../../store'
import { CopyIcon } from '../icons'

// 与首次保存询问弹窗中的地址框一致；更改数据目录的确认框也使用
export function PathBox({ rows }: { rows: Array<[string, string]> }) {
  return (
    <div data-selectable-text className="space-y-1.5 rounded-xl bg-black/[0.03] px-3 py-2.5 text-xs leading-relaxed dark:bg-white/[0.04]">
      {rows.map(([label, path]) => (
        <div key={label} className="flex gap-3">
          <span className="shrink-0 text-gray-400 dark:text-gray-500">{label}</span>
          <span className="min-w-0 break-all text-gray-600 dark:text-gray-300">{path}</span>
        </div>
      ))}
    </div>
  )
}

// 条目多时限高滚动；右上角按钮复制全部路径，每行一条
function IssueList({ title, items }: { title: string, items: MoveIssue[] }) {
  const copy = async () => {
    try {
      await copyTextToClipboard(items.map((item) => item.path).join('\n'))
      useStore.getState().showToast('All paths copied', 'success')
    } catch (err) {
      useStore.getState().showToast(getClipboardFailureMessage('Could not copy', err), 'error')
    }
  }
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-gray-600 dark:text-gray-300">{title}</div>
      <div className="relative overflow-hidden rounded-xl bg-black/[0.03] dark:bg-white/[0.04]">
        <ul data-selectable-text className="custom-scrollbar ios-rounded-scroll-fix max-h-48 rounded-xl space-y-2 overflow-y-auto overscroll-contain py-2.5 pl-3 pr-10 text-xs leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>
              <div className="break-all text-gray-600 dark:text-gray-300">{item.path}</div>
              <div className="break-all text-gray-400 dark:text-gray-500">{item.error}</div>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => void copy()}
          title="Copy all paths"
          aria-label="Copy all paths"
          className="absolute right-1.5 top-1.5 rounded-lg p-1.5 text-gray-400 transition hover:bg-black/[0.05] hover:text-gray-600 dark:text-gray-500 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
        >
          <CopyIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

function showResult(report: MoveReport) {
  const store = useStore.getState()
  if (!report.failed.length && !report.notRemoved.length) {
    store.showToast(`Moved ${report.moved} items${report.renamed ? `, with ${report.renamed} renamed to avoid conflicts` : ''}`, 'success')
    return
  }
  const content: ReactNode = (
    <div className="space-y-3">
      {report.failed.length > 0 && <IssueList title={`Items not moved (${report.failed.length})`} items={report.failed} />}
      {report.notRemoved.length > 0 && <IssueList title={`Copied with originals kept (${report.notRemoved.length})`} items={report.notRemoved} />}
    </div>
  )
  store.setConfirmDialog({
    title: 'Some files were not moved',
    message: `Moved ${report.moved} items. The files below may be in use. Close any programs using them, then move the files manually.`,
    content,
    confirmText: 'Got it',
    showCancel: false,
    tone: 'warning',
  })
}

/** 仅客户端：弹出目录选择框更改默认保存地址；原地址中有文件时询问是否迁移。返回新地址，取消时返回 null */
export async function changeSaveDirWithMigration() {
  const change = await changeDefaultSaveDir()
  if (!change?.previous) return change?.path ?? null
  const prev = change.previous
  const store = useStore.getState()
  if (prev.blocked) {
    store.setConfirmDialog({
      title: 'Original files kept',
      message: `The default save folder has changed. Files in the old folder were kept.\n${prev.blocked}`,
      content: <PathBox rows={[['Previous folder', prev.path], ['New folder', change.path]]} />,
      confirmText: 'Got it',
      showCancel: false,
    })
    return change.path
  }
  store.setConfirmDialog({
    title: 'Move existing files',
    message: `The previous folder has **${prev.files}** files (${formatBytes(prev.bytes)}). Move them to the new folder?`,
    content: (
      <div className="space-y-3">
        <PathBox rows={[['Previous folder', prev.path], ['New folder', change.path]]} />
        <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
          <span className="font-medium text-amber-600 dark:text-amber-400">Everything in the folder will move</span>
          , including files from other apps. Duplicate names get a numbered suffix. {prev.keepSource ? 'The previous folder will be kept.' : 'The previous folder will be removed once it is empty.'}
        </p>
      </div>
    ),
    confirmText: 'Move',
    cancelText: 'Keep files in place',
    busyText: 'Moving…',
    awaitAction: true,
    action: async () => {
      try {
        const report = await trackDataTransfer(() => migrateDefaultSaveDir())
        showResult(report)
        // 已换成结果对话框时不再关闭
        return !report.failed.length && !report.notRemoved.length
      } catch (err) {
        console.error('Could not move existing files:', err)
        useStore.getState().showToast(typeof err === 'string' ? err : 'Could not move existing files', 'error')
        return true
      }
    },
  })
  return change.path
}
