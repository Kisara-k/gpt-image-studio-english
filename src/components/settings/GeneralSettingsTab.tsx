import { useEffect, useState } from 'react'
import type { AppSettings } from '../../types'
import { markSaveLocationAsked } from '../../hooks/useSaveLocationPrompt'
import { DEFAULT_PRIVACY_MODE_SHORTCUT } from '../../lib/keyboardShortcut'
import { isTauri } from '../../lib/platform'
import { getDefaultSaveDir, openDefaultSaveDir } from '../../lib/saveFile'
import { openTauriLogDir } from '../../lib/tauriLog'
import { useStore } from '../../store'
import Select from '../Select'
import ProxySettingsSection from './ProxySettingsSection'
import ShortcutRecorder from './ShortcutRecorder'
import { changeSaveDirWithMigration } from './saveDirMigration'

interface GeneralSettingsTabProps {
  draft: AppSettings
  zipDownloadRouteSummary: string
  commitSettings: (nextDraft: AppSettings) => void
  onOpenZipDownloadRouteManager: () => void
  toggleTaskCompletionNotification: () => Promise<void>
}

export default function GeneralSettingsTab({
  draft,
  zipDownloadRouteSummary,
  commitSettings,
  onOpenZipDownloadRouteManager,
  toggleTaskCompletionNotification,
}: GeneralSettingsTabProps) {
  const showToast = useStore((s) => s.showToast)
  const [defaultSaveDir, setDefaultSaveDir] = useState('')

  useEffect(() => {
    if (!isTauri) return
    getDefaultSaveDir().then(setDefaultSaveDir).catch((err) => {
      console.error('Could not read the default save folder:', err)
      setDefaultSaveDir(typeof err === 'string' ? err : 'Could not read')
    })
  }, [])

  const handleChangeDefaultSaveDir = async () => {
    try {
      const dir = await changeSaveDirWithMigration()
      if (dir) setDefaultSaveDir(dir)
    } catch (err) {
      console.error('Could not change the default save folder:', err)
      showToast(typeof err === 'string' ? err : 'Could not change the default save folder', 'error')
    }
  }

  const handleOpenDefaultSaveDir = async () => {
    try {
      await openDefaultSaveDir()
    } catch (err) {
      console.error('Could not open the default save folder:', err)
      showToast(typeof err === 'string' ? err : 'Could not open the default save folder', 'error')
    }
  }

  const handleOpenLogDir = async () => {
    try {
      await openTauriLogDir()
    } catch (err) {
      console.error('Could not open the log folder:', err)
      showToast(typeof err === 'string' ? err : 'Could not open the log folder', 'error')
    }
  }

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Type </h4>
        <div className="hidden sm:block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Submission shortcut</span>
            <div className="w-28 shrink-0">
              <Select
                value={draft.enterSubmit ? 'enter' : 'ctrl-enter'}
                onChange={(val) => commitSettings({ ...draft, enterSubmit: val === 'enter' })}
                options={[
                  { label: navigator.userAgent.includes('Mac') ? '⌘ + Enter' : 'Ctrl + Enter', value: 'ctrl-enter' },
                  { label: 'Enter', value: 'enter' }
                ]}
                className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
              />
            </div>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            With {navigator.userAgent.includes('Mac') ? '⌘ + Enter' : 'Ctrl + Enter'} , press Enter for a new line. With Enter selected, press Shift + Enter for a new line.
          </div>
        </div>
        <div className="sm:hidden">
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Submission shortcut</span>
            <div className="w-28 shrink-0">
              <Select
                value={draft.enterSubmit ? 'enter' : 'button'}
                onChange={(val) => commitSettings({ ...draft, enterSubmit: val === 'enter' })}
                options={[
                  { label: 'Send button', value: 'button' },
                  { label: 'Enter or send button', value: 'enter' }
                ]}
                className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
              />
            </div>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Choose whether Enter also submits, or only the send button submits.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Submit multiple prompts</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, showBatchPrompt: !draft.showBatchPrompt })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.showBatchPrompt ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.showBatchPrompt}
              aria-label="Submit multiple prompts"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.showBatchPrompt ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Shows a Batch option in the parameter bar. Separate prompts with two blank lines to queue them or run them in parallel.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Clear input after submitting</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, clearInputAfterSubmit: !draft.clearInputAfterSubmit })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.clearInputAfterSubmit ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.clearInputAfterSubmit}
              aria-label="Clear input after submitting"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.clearInputAfterSubmit ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Clears the prompt and reference images after a task is submitted successfully.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Restore input on startup</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, persistInputOnRestart: !draft.persistInputOnRestart })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.persistInputOnRestart ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.persistInputOnRestart}
              aria-label="Restore input on startup"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.persistInputOnRestart ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Turn this off to start with an empty prompt and reference list after restarting.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Reference image editor</span>
            <div className="w-28 shrink-0">
              <Select
                value={draft.referenceImageEditAction}
                onChange={(val) => commitSettings({ ...draft, referenceImageEditAction: val as AppSettings['referenceImageEditAction'] })}
                options={[
                  { label: 'Ask each time', value: 'ask' },
                  { label: 'Sketch board', value: 'sketch' },
                  { label: 'Mask', value: 'mask' },
                ]}
                className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
              />
            </div>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Choose what Edit image opens from the reference preview. You can pick the sketch board, the mask editor, or a prompt to choose each time.
          </div>
        </div>
      </section>
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Tasks and downloads</h4>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Reuse the task’s API profile with its settings</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, reuseTaskApiProfileTemporarily: !draft.reuseTaskApiProfileTemporarily })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.reuseTaskApiProfileTemporarily ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.reuseTaskApiProfileTemporarily}
              aria-label="Reuse the task’s API profile with its settings"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.reuseTaskApiProfileTemporarily ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Uses the previous task’s API profile when reusing its settings, if available. If it is missing, you’ll see a prompt when submitting. With this off, the current profile stays active.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Add new tasks to the current collection</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, saveTasksToActiveFavoriteCollection: !draft.saveTasksToActiveFavoriteCollection })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.saveTasksToActiveFavoriteCollection ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.saveTasksToActiveFavoriteCollection}
              aria-label="Add new tasks to the current collection"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.saveTasksToActiveFavoriteCollection ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            New tasks submitted or retried inside a collection are added to it. Retried tasks also keep their original collections. Tasks submitted from the collection overview or All use the default collection.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Show Retry on successful tasks</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, alwaysShowRetryButton: !draft.alwaysShowRetryButton })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.alwaysShowRetryButton ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.alwaysShowRetryButton}
              aria-label="Show Retry on successful tasks"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.alwaysShowRetryButton ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Shows the Retry button on task cards even when generation succeeded.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Retry behavior</span>
            <div className="w-32 shrink-0">
              <Select
                value={draft.retryMode}
                onChange={(val) => commitSettings({ ...draft, retryMode: val as AppSettings['retryMode'] })}
                options={[
                  { label: 'Create new task', value: 'new' },
                  { label: 'Replace failed tasks', value: 'overwriteFailed' },
                  ...(draft.alwaysShowRetryButton ? [{ label: 'Replace all tasks', value: 'overwriteAll' }] : []),
                ]}
                className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
              />
            </div>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Replacing a task keeps its creation time and collections, then regenerates after clearing results and elapsed time. Retrying an image in Agent always creates a new task.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Add image generation instructions</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, imagePromptHints: !draft.imagePromptHints })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.imagePromptHints ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.imagePromptHints}
              aria-label="Add image generation instructions"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.imagePromptHints ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Adds a generation prefix to Google image requests, plus search instructions when Google Search or Image Search is enabled. The search tools remain available when this is off.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Allow the model to revise prompts</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, allowPromptRewrite: !draft.allowPromptRewrite })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.allowPromptRewrite ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.allowPromptRewrite}
              aria-label="Allow the model to revise prompts"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.allowPromptRewrite ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Lets the provider optimize prompts in Codex CLI-compatible Image API requests and in all Responses API requests.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="block text-sm text-gray-600 dark:text-gray-300">ZIP download methods</span>
            <button
              type="button"
              onClick={onOpenZipDownloadRouteManager}
              className="shrink-0 rounded-xl border border-transparent bg-black/[0.04] px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              Manage
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            {zipDownloadRouteSummary}
          </div>
        </div>
        {isTauri && (
          <>
            <div className="block">
              <div className="mb-1 flex items-center justify-between gap-3">
                <span className="block text-sm text-gray-600 dark:text-gray-300">File save location</span>
                <div className="w-28 shrink-0">
                  <Select
                    value={draft.saveLocationMode}
                    onChange={(val) => {
                      markSaveLocationAsked()
                      commitSettings({ ...draft, saveLocationMode: val as AppSettings['saveLocationMode'] })
                    }}
                    options={[
                      { label: 'Ask each time', value: 'ask' },
                      { label: 'Default folder', value: 'default' },
                    ]}
                    className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
                  />
                </div>
              </div>
              <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
                Choose a location for images, ZIP archives, and backups, or save directly to the default folder. Files with duplicate names get a numbered suffix.
              </div>
            </div>
            <div className="block">
              <div className="mb-1 flex items-center justify-between gap-3">
                <span className="block text-sm text-gray-600 dark:text-gray-300">Default save folder</span>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={handleChangeDefaultSaveDir}
                    className="shrink-0 rounded-xl border border-transparent bg-black/[0.04] px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenDefaultSaveDir}
                    className="shrink-0 rounded-xl border border-transparent bg-black/[0.04] px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
                  >
                    Open
                  </button>
                </div>
              </div>
              <div data-selectable-text className="break-all text-xs text-gray-500 dark:text-gray-500">
                {defaultSaveDir || 'Reading…'}
              </div>
            </div>
          </>
        )}
      </section>
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Notifications</h4>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Notify when tasks finish</span>
            <button
              type="button"
              onClick={() => { void toggleTaskCompletionNotification() }}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.taskCompletionNotification ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.taskCompletionNotification}
              aria-label="Notify when tasks finish"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.taskCompletionNotification ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            {isTauri
              ? 'Sends a system notification when a Gallery generation or Agent reply finishes, including failures. If notifications are missing, check the app’s notification settings in Windows.'
              : 'Sends a browser notification when a Gallery generation or Agent reply finishes, including failures. You may need to allow notifications in your browser.'}
          </div>
        </div>
      </section>
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Privacy</h4>
        <div className="block">
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Privacy mode shortcut</span>
            <ShortcutRecorder
              value={draft.privacyModeShortcut}
              defaultValue={DEFAULT_PRIVACY_MODE_SHORTCUT}
              onChange={(value) => commitSettings({ ...draft, privacyModeShortcut: value })}
            />
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Closes dialogs and hides history, collections, input, and notifications from existing tasks. Press again to restore the view. Click the shortcut to record a new key combination.
          </div>
        </div>
      </section>
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Agent conversations</h4>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Scroll to bottom after sending</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, agentScrollToBottomAfterSubmit: !draft.agentScrollToBottomAfterSubmit })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.agentScrollToBottomAfterSubmit ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.agentScrollToBottomAfterSubmit}
              aria-label="Scroll to bottom after sending"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.agentScrollToBottomAfterSubmit ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Scrolls to the bottom of an Agent conversation after a message is sent.
          </div>
        </div>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Math formatting instructions</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, agentMathFormattingPrompt: !draft.agentMathFormattingPrompt })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.agentMathFormattingPrompt ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.agentMathFormattingPrompt}
              aria-label="Math formatting instructions"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.agentMathFormattingPrompt ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Asks Agent to use  <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[0.9em] text-gray-700 dark:bg-white/10 dark:text-gray-200">$...$</code>  and  <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[0.9em] text-gray-700 dark:bg-white/10 dark:text-gray-200">$$...$$</code>  for math so that formulas render correctly.
          </div>
        </div>
      </section>
      {isTauri && <ProxySettingsSection />}
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Update</h4>
        <div className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Check for updates automatically</span>
            <button
              type="button"
              onClick={() => commitSettings({ ...draft, autoCheckUpdate: !draft.autoCheckUpdate })}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.autoCheckUpdate ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
              role="switch"
              aria-checked={draft.autoCheckUpdate}
              aria-label="Check for updates automatically"
            >
              <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.autoCheckUpdate ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
            </button>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Checks GitHub at startup and shows a NEW badge when an update is available. You can also check manually in About.
          </div>
        </div>
      </section>
      {isTauri && (
        <section className="space-y-4">
          <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Diagnostics</h4>
          <div className="block">
            <div className="mb-1 flex items-center justify-between">
              <span className="block text-sm text-gray-600 dark:text-gray-300">Write log files</span>
              <button
                type="button"
                onClick={() => commitSettings({ ...draft, writeLogFile: !draft.writeLogFile })}
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${draft.writeLogFile ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
                role="switch"
                aria-checked={draft.writeLogFile}
                aria-label="Write log files"
              >
                <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${draft.writeLogFile ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
              </button>
            </div>
            <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
              Saves warnings and errors for troubleshooting.
            </div>
          </div>
          <div className="block">
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="block text-sm text-gray-600 dark:text-gray-300">Log folder</span>
              <button
                type="button"
                onClick={handleOpenLogDir}
                className="shrink-0 rounded-xl border border-transparent bg-black/[0.04] px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
              >
                Open
              </button>
            </div>
            <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
              Logs are stored in the logs subfolder of the data folder. You can attach them to a bug report.
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
