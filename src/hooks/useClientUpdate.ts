import { create } from 'zustand'
import type { UpdateProgress } from '../lib/clientUpdate'
import { downloadUpdate, getReadyUpdate, installUpdate } from '../lib/clientUpdate'
import { hasInterruptibleOperations } from '../lib/dataOperations'
import { compareVersions } from '../lib/releaseUpdates'
import { flushTauriStorageBeforeExit } from '../lib/tauriStorage'
import { useStore } from '../store'

interface ClientUpdateState {
  status: 'idle' | 'downloading' | 'ready' | 'installing'
  progress: UpdateProgress | null
  // Verified local installer version, which may be older than the latest available release.
  readyVersion: string
}

/** Keep update state in a module store so downloading continues when the dialog closes. */
export const useClientUpdate = create<ClientUpdateState>(() => ({
  status: 'idle',
  progress: null,
  readyVersion: '',
}))

const errorMessage = (err: unknown) => err instanceof Error ? err.message : String(err)

const isBusy = () => {
  const status = useClientUpdate.getState().status
  return status === 'downloading' || status === 'installing'
}

async function readReady() {
  try {
    return await getReadyUpdate()
  } catch (err) {
    console.warn('Could not check the local update package:', err)
    return null
  }
}

/** On open, offer Install if a verified local package exists. */
export async function refreshClientUpdate() {
  if (isBusy()) return
  const version = await readReady()
  // Discard stale validation results if download or installation has already started.
  if (isBusy()) return
  useClientUpdate.setState({ status: version ? 'ready' : 'idle', readyVersion: version ?? '' })
}

export async function startClientUpdateDownload(version: string) {
  useClientUpdate.setState({ status: 'downloading', progress: null })
  try {
    await downloadUpdate(version, (progress) => useClientUpdate.setState({ progress }))
    useClientUpdate.setState({ status: 'ready', readyVersion: version })
  } catch (err) {
    console.warn('Could not download the update:', err)
    // After a save failure, check the actual local package before choosing between Install and Download.
    const ready = await readReady()
    useClientUpdate.setState({ status: ready ? 'ready' : 'idle', readyVersion: ready ?? '' })
    useStore.getState().showToast(errorMessage(err), 'error')
  }
}

export async function startClientUpdateInstall() {
  useClientUpdate.setState({ status: 'installing' })
  try {
    // Flush settings before installation because starting the installer bypasses the window's close handler.
    await flushTauriStorageBeforeExit()
    // A successful install exits and relaunches the app without returning.
    await installUpdate()
  } catch (err) {
    console.warn('Could not install the update:', err)
    // Recheck the disk after an install failure because Rust may have deleted an invalid package.
    const version = await readReady()
    useClientUpdate.setState({ status: version ? 'ready' : 'idle', readyVersion: version ?? '' })
    useStore.getState().showToast(errorMessage(err), 'error')
  }
}

/**
 * Confirm before installation when shutdown would interrupt work that cannot resume.
 * If a newer package is available, offer to replace the downloaded version. Canceling keeps the existing installer.
 */
export function requestClientUpdateInstall(latestVersion: string) {
  const state = useStore.getState()
  const readyVersion = useClientUpdate.getState().readyVersion
  const busy = hasInterruptibleOperations(state.tasks, state.agentConversations, state.batchProgress)
  const outdated = compareVersions(readyVersion, latestVersion) < 0
  if (!busy && !outdated) return void startClientUpdateInstall()
  const warning = 'Tasks or data operations are in progress.\n\nInstalling the update will close the app and interrupt these operations.'
  if (!outdated) {
    state.setConfirmDialog({
      title: 'Install update',
      message: warning,
      confirmText: 'Install',
      tone: 'warning',
      action: () => void startClientUpdateInstall(),
    })
    return
  }
  state.setConfirmDialog({
    title: 'A newer version is available',
    message: `The latest version is v${latestVersion}. The downloaded update is v${readyVersion}.${busy ? `\n\n${warning}` : ''}`,
    buttons: [
      { label: 'Cancel', tone: 'secondary', action: () => {} },
      { label: 'Download newer version', tone: 'secondary', action: () => void startClientUpdateDownload(latestVersion) },
      { label: 'Install downloaded version', tone: busy ? 'warning' : 'primary', action: () => void startClientUpdateInstall() },
    ],
  })
}
