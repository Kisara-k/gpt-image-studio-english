import { useEffect } from 'react'
import { useStore } from '../store'
import { hasInterruptibleOperations } from '../lib/dataOperations'
import { isTauri } from '../lib/platform'
import { setTauriCloseGuard } from '../lib/tauriStorage'

// Infer the confirm dialog type from the store because AppState is private.
type ConfirmDialogState = NonNullable<ReturnType<typeof useStore.getState>['confirmDialog']>

/**
 * Before closing the desktop app, confirm if any operation would be interrupted and could not resume.
 * If another confirmation replaces this one, treat it as canceled. The user can close again.
 */
export function useCloseConfirm() {
  useEffect(() => {
    if (!isTauri) return
    let waiting = false

    setTauriCloseGuard(async () => {
      const state = useStore.getState()
      if (!hasInterruptibleOperations(state.tasks, state.agentConversations, state.batchProgress)) return true
      // A second close request bypasses a pending prompt so a rendering failure cannot trap the window.
      if (waiting) return true

      let confirmed = false
      const dialog: ConfirmDialogState = {
        title: 'Close desktop app',
        message: 'Closing the app will interrupt any tasks or data operations in progress. Close anyway?',
        confirmText: 'Close',
        tone: 'warning',
        action: () => { confirmed = true },
      }
      waiting = true
      state.setConfirmDialog(dialog)
      // Cancel, Escape, overlay clicks, and replacement by other dialogs all leave the app open.
      await new Promise<void>((resolve) => {
        const unsubscribe = useStore.subscribe((s) => {
          if (s.confirmDialog === dialog) return
          unsubscribe()
          resolve()
        })
      })
      waiting = false
      return confirmed
    })
  }, [])
}
