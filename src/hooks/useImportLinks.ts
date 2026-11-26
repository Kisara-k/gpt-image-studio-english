import { createElement, useEffect } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'
import type { AppSettings } from '../types'
import { restoreExplicitPresetConfig, useStore } from '../store'
import { normalizeSettings } from '../lib/apiProfiles'
import { describeImportLink, handledImportLinks, parseImportLink } from '../lib/importLink'
import { isTauri } from '../lib/platform'
import { readRuntimeEnv } from '../lib/runtimeEnv'
import { buildSettingsFromUrlParams, getExplicitUrlSettingsIds } from '../lib/urlSettings'
import ImportLinkDiff from '../components/ImportLinkDiff'

/** Compute imported settings after deployment presets are available. */
export async function applyUrlSettings(baseSettings: Partial<AppSettings>, searchParams: URLSearchParams) {
  const ids = getExplicitUrlSettingsIds(searchParams)
  const restored = await restoreExplicitPresetConfig(ids)
  const restoredSettings = useStore.getState().settings
  const sourceSettings = restored
    ? { ...restoredSettings, ...baseSettings, customProviders: restoredSettings.customProviders, profiles: restoredSettings.profiles }
    : baseSettings
  const nextSettings = buildSettingsFromUrlParams(sourceSettings, searchParams)
  return Object.keys(nextSettings).length ? nextSettings : sourceSettings
}

let promptQueue = Promise.resolve()
// Read a launch deep link once even if StrictMode reruns the effect.
let launchLinkChecked = false

/** Wait for Settings and other dialogs to close. A settings draft could otherwise overwrite the import. */
function waitIdle() {
  const idle = () => {
    const state = useStore.getState()
    return !state.confirmDialog && !state.showSettings
  }
  return new Promise<void>((resolve) => {
    if (idle()) return resolve()
    const unsubscribe = useStore.subscribe(() => {
      if (!idle()) return
      unsubscribe()
      resolve()
    })
  })
}

/**
 * Confirm importing a link or URL parameters already extracted at browser startup.
 * opened marks a deliberately opened link. Process identical clipboard links once per session.
 */
export function promptImportLink(input: string | URLSearchParams, opened = false) {
  const link = typeof input === 'string' ? input.trim() : ''
  if (!opened && handledImportLinks.has(link)) return
  const params = typeof input === 'string' ? parseImportLink(link) : input
  if (!params) return
  if (link) handledImportLinks.add(link)

  // Queue links so a confirmation never overwrites another dialog.
  promptQueue = promptQueue.then(async () => {
    // Tell the user if an opened link is deferred. Keep clipboard-triggered imports quiet.
    if (opened && useStore.getState().showSettings) useStore.getState().showToast('The import link will be processed after Settings closes', 'info')
    await waitIdle()
    const desc = describeImportLink(params, useStore.getState().settings)
    const dialog: NonNullable<ReturnType<typeof useStore.getState>['confirmDialog']> = {
      title: 'Import profile',
      message: desc.summary,
      content: desc.notes.length || desc.groups.length ? createElement(ImportLinkDiff, { desc }) : undefined,
      confirmText: 'Import',
      icon: 'info',
      awaitAction: true,
      action: async () => {
        try {
          const state = useStore.getState()
          const before = normalizeSettings(state.settings)
          state.setSettings(await applyUrlSettings(state.settings, params))
          // Use the actual saved result because deployment rules may revert some changes.
          const after = normalizeSettings(useStore.getState().settings)
          if (JSON.stringify(after) === JSON.stringify(before)) return
          // Restore derived fields when reverting the active profile so profile data matches if only selection changed.
          const switched = after.activeProfileId !== before.activeProfileId
            && JSON.stringify(normalizeSettings({ ...after, activeProfileId: before.activeProfileId })) === JSON.stringify(before)
          state.showToast(switched ? `Switched to “${after.profiles.find((profile) => profile.id === after.activeProfileId)?.name}”` : 'Profile imported', 'success')
        } catch (err) {
          console.error('Could not import the linked profile:', err)
          useStore.getState().showToast('Could not import the profile', 'error')
        }
      },
    }
    if (!desc.hasConfigChanges || readRuntimeEnv(import.meta.env.VITE_SHOW_CONFIG_CHANGE_DIALOG) === 'false') {
      await dialog.action?.()
      return
    }
    useStore.getState().setConfirmDialog(dialog)
    await new Promise<void>((resolve) => {
      const unsubscribe = useStore.subscribe((state) => {
        if (state.confirmDialog === dialog) return
        // If another dialog or Privacy mode closes the prompt before a choice, allow it to be shown again.
        if (state.confirmDialog || state.privacyMode) handledImportLinks.delete(link)
        unsubscribe()
        resolve()
      })
    })
  })
}

/** On desktop, watch clipboard and deep links once startup presets have been applied. */
export function useImportLinks(ready: boolean) {
  useEffect(() => {
    if (!isTauri || !ready) return

    // An empty or non-text clipboard can throw. Ignore it.
    const checkClipboard = () => void readText().then((text) => promptImportLink(text), () => {})
    const unlisteners = [
      getCurrentWindow().onFocusChanged(({ payload: focused }) => {
        if (focused) checkClipboard()
      }),
      onOpenUrl((urls) => urls.forEach((url) => promptImportLink(url, true))),
    ]
    // A startup deep link arrives before the frontend listener, so explicitly read it once.
    if (!launchLinkChecked) {
      launchLinkChecked = true
      getCurrent()
        .then((urls) => urls?.forEach((url) => promptImportLink(url, true)))
        .catch((err) => console.warn('Could not read the startup link:', err))
    }
    checkClipboard()

    return () => {
      for (const unlisten of unlisteners) void unlisten.then((fn) => fn())
    }
  }, [ready])
}
