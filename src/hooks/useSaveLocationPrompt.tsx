import { useEffect } from 'react'
import type { SaveLocationMode } from '../types'
import { readLocal, writeLocal } from '../lib/localRecord'
import { isTauri } from '../lib/platform'
import { getDefaultSaveDir, setBeforeSave, setSaveToDefaultDir } from '../lib/saveFile'
import { useStore } from '../store'

// Keep this preference on the current machine, like the default save folder. Do not include it in backups.
const ASKED_KEY = 'save-location-asked'

type ConfirmDialogState = NonNullable<ReturnType<typeof useStore.getState>['confirmDialog']>

/** A saved choice from the first prompt or Settings suppresses future prompts. */
export function markSaveLocationAsked() {
  writeLocal(ASKED_KEY, '1')
}

// Concurrent save requests share one location prompt.
let pending: Promise<boolean> | null = null

async function askSaveLocation() {
  // Read the folder before showing a new dialog because a synchronous save may start from a confirmation that is about to close.
  const dir = await getDefaultSaveDir().catch((err) => {
    console.warn('Could not read the default save folder:', err)
    return typeof err === 'string' ? err : 'Could not read'
  })
  return await new Promise<boolean>((resolve) => {
    const choose = (mode: SaveLocationMode) => {
      markSaveLocationAsked()
      // Use the choice for this save immediately, before App synchronizes on the next render.
      setSaveToDefaultDir(mode === 'default')
      useStore.getState().setSettings({ saveLocationMode: mode })
      resolve(true)
    }
    const dialog: ConfirmDialogState = {
      title: 'Choose a save location',
      message: 'Choose “Ask each time” to pick a location when saving images or backups, or select “Default folder” to save directly to the folder below. Duplicate filenames get a numbered suffix.\nChange this later under “Settings → General”.',
      content: (
        <div data-selectable-text className="break-all rounded-xl bg-black/[0.03] px-3 py-2 text-xs leading-relaxed text-gray-600 dark:bg-white/[0.04] dark:text-gray-300">
          {dir}
        </div>
      ),
      buttons: [
        { label: 'Ask each time', tone: 'secondary', action: () => choose('ask') },
        { label: 'Default folder', tone: 'primary', action: () => choose('default') },
      ],
    }
    useStore.getState().setConfirmDialog(dialog)
    // Cancel the save on Escape, overlay click, or dialog replacement. Ask again on the next save.
    const unsubscribe = useStore.subscribe((s) => {
      if (s.confirmDialog === dialog) return
      unsubscribe()
      resolve(false)
    })
  })
}

/** Ask on the first desktop save unless Settings already specifies the default folder. */
export function useSaveLocationPrompt() {
  useEffect(() => {
    if (!isTauri) return
    setBeforeSave(async () => {
      if (readLocal(ASKED_KEY) || useStore.getState().settings.saveLocationMode === 'default') return true
      pending ??= askSaveLocation().finally(() => {
        pending = null
      })
      return await pending
    })
    return () => setBeforeSave(null)
  }, [])
}
