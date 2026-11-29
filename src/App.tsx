import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { SkillInfo } from './types'
import { initStore, useStore } from './store'
import { clearUrlSettingParams, hasUrlSettingParams } from './lib/urlSettings'
import { createDefaultOpenAIProfile, hasDefaultPresetConfig, isAgentTextApiProfile, normalizeSettings } from './lib/apiProfiles'
import { getCustomProviderConfigUrl, hasEmbeddedDefaultConfig, loadCustomProviderSettingsFromUrl, loadEmbeddedDefaultConfig } from './lib/customProviderConfigUrl'
import { getDefaultPresetProfileId, getPresetProfileIds, isPresetConfigOnlyEnabled, setPresetConfig } from './lib/presetConfig'
import { mergeSponsorPresets } from './lib/sponsorPresets'
import { useDockerApiUrlMigrationNotice } from './hooks/useDockerApiUrlMigrationNotice'
import { useAppFonts } from './hooks/useAppFonts'
import { useColorMode } from './hooks/useColorMode'
import { useCloseConfirm } from './hooks/useCloseConfirm'
import { promptImportLink, useImportLinks } from './hooks/useImportLinks'
import { useAutoUpdateCheck } from './hooks/useReleaseUpdates'
import { useSaveLocationPrompt } from './hooks/useSaveLocationPrompt'
import { usePrivacyModeShortcut } from './hooks/usePrivacyMode'
import Header from './components/Header'
import SearchBar from './components/SearchBar'
import TaskGrid from './components/TaskGrid'
import AgentWorkspace from './components/AgentWorkspace'
import InputBar from './components/InputBar'
import DetailModal from './components/DetailModal'
import Lightbox from './components/Lightbox'
import SettingsModal from './components/SettingsModal'
import UpdateModal from './components/UpdateModal'
import ConfirmDialog from './components/ConfirmDialog'
import DataProgressDialog from './components/DataProgressDialog'
import Toast from './components/Toast'
import DbBlockedNotice from './components/DbBlockedNotice'
import MaskEditorModal from './components/MaskEditorModal'
import SketchBoardModal from './components/SketchBoardModal'
import TitleBar from './components/TitleBar'
import ImageContextMenu from './components/ImageContextMenu'
import PromptLibraryModal from './components/PromptLibraryModal'
import AnnouncementModal from './components/AnnouncementModal'
import { preloadMarkdownRenderer } from './components/MarkdownRenderer'
import { SKILL_LABEL } from './components/settings/SkillSettingsSection'
import { FavoriteCollectionPickerModal, FavoriteCollectionsView, ManageCollectionsModal } from './components/FavoriteCollections'
import { showStartupNotices, type NoticeSection } from './components/startupNotice'
import { useGlobalClickSuppression } from './lib/clickSuppression'
import { takeDataDirNotice } from './lib/dbTauri'
import { installCliBridge } from './lib/cliBridge'
import { isTauri, TITLEBAR_HEIGHT } from './lib/platform'
import { setSaveToDefaultDir } from './lib/saveFile'
import { setTauriLogEnabled } from './lib/tauriLog'
import { getTauriStorageLoadError } from './lib/tauriStorage'

let defaultConfigImportStarted = false

export default function App() {
  const appMode = useStore((s) => s.appMode)
  const filterFavorite = useStore((s) => s.filterFavorite)
  const activeFavoriteCollectionId = useStore((s) => s.activeFavoriteCollectionId)
  const writeLogFile = useStore((s) => s.settings.writeLogFile)
  const saveLocationMode = useStore((s) => s.settings.saveLocationMode)
  const autoCheckUpdate = useStore((s) => s.settings.autoCheckUpdate)
  const privacyModeEpoch = useStore((s) => s.privacyModeEpoch)
  const settingsModalEpoch = useStore((s) => s.settingsModalEpoch)
  const [startupImportDone, setStartupImportDone] = useState(false)
  useDockerApiUrlMigrationNotice()
  useAppFonts()
  useColorMode()
  useGlobalClickSuppression()
  useCloseConfirm()
  useSaveLocationPrompt()
  useAutoUpdateCheck(autoCheckUpdate)
  usePrivacyModeShortcut()
  // Wait for startup presets before importing a link so initialization cannot overwrite the result.
  useImportLinks(startupImportDone)

  useEffect(() => {
    if (isTauri && startupImportDone) return installCliBridge()
  }, [startupImportDone])

  useEffect(() => {
    if (!isTauri) return
    // Update outdated installed Skills at startup. Each installed copy lives outside the app bundle.
    void invoke<SkillInfo>('skill_info')
      .then(async (info) => {
        const outdated = info.skills.filter((s) => s.state === 'outdated')
        if (!outdated.length) return
        // Update each location independently and keep the old copy if updating fails.
        const failed: string[] = []
        for (const s of outdated) {
          try {
            await invoke('skill_install', { target: s.id })
          } catch (err) {
            console.warn(`Could not update the ${SKILL_LABEL[s.id]} Skill automatically:`, err)
            failed.push(SKILL_LABEL[s.id])
          }
        }
        useStore.getState().showToast(
          failed.length ? `Automatic Skill update failed (${failed.join(', ')}). Update it from “Settings → Skill”` : 'Skill updated to the current version',
          failed.length ? 'error' : 'success',
        )
      })
      .catch((err) => console.warn('Could not check Skill installation status:', err))
  }, [])

  useEffect(() => {
    if (!('requestIdleCallback' in window)) {
      const timer = setTimeout(preloadMarkdownRenderer, 1_000)
      return () => clearTimeout(timer)
    }
    const id = window.requestIdleCallback(preloadMarkdownRenderer, { timeout: 3_000 })
    return () => window.cancelIdleCallback(id)
  }, [])

  useEffect(() => {
    if (!isTauri) return
    // Combine storage errors and data migration notices into one startup dialog so one cannot overwrite the other.
    void takeDataDirNotice()
      .catch((err) => {
        console.error('Could not read the data folder notice:', err)
        return { notices: [], custom: false }
      })
      .then(({ notices, custom }) => {
        const state = useStore.getState()
        const success = notices.find((notice) => notice.kind === 'success')
        if (success) state.showToast(success.message, 'success')
        const sections: NoticeSection[] = []
        const err = getTauriStorageLoadError()
        if (err) {
          // Use the native cause to tailor advice for write access, unsupported database versions, corruption, or an unavailable database.
          const unavailable = err.code === 'unavailable'
          const advice = !unavailable
            ? 'The database could not be read and may be damaged. Try exporting a backup from “Settings → Data Management” before reporting the issue.'
            : /is not writable|不可写/i.test(err.message)
              ? custom
                ? 'Choose a writable folder in “Settings → Data Management”.'
                : 'The app may be installed in a folder that requires administrator access, such as C:\\Program Files. Reinstall it elsewhere or change the data folder in “Settings → Data Management”.'
              : /newer than this app|高于当前客户端/i.test(err.message)
                ? 'A newer version of the app created this data folder. Update the app before opening it.'
                : 'The database may be in use or damaged. Close any programs using it and restart the app.'
          sections.push({
            title: 'Data could not be saved',
            message: unavailable
              ? 'The data folder is unavailable. Changes made in this session will be lost.'
              : 'Settings could not be loaded. The app is using defaults, and changes made in this session will be lost.',
            details: [`Reason: ${err.message}`, advice],
          })
        }
        sections.push(...notices.filter((notice) => notice.kind === 'warning'))
        showStartupNotices(sections)
      })
  }, [])

  useEffect(() => {
    if (isTauri) setTauriLogEnabled(writeLogFile)
  }, [writeLogFile])

  useEffect(() => {
    // Web downloads always use the browser, even if an imported backup selected another save method.
    setSaveToDefaultDir(isTauri && saveLocationMode === 'default')
  }, [saveLocationMode])

  useEffect(() => {
    if (defaultConfigImportStarted) return
    defaultConfigImportStarted = true

    // Capture import settings for confirmation and remove them from the URL immediately to avoid reimport prompts or exposed keys on refresh.
    const searchParams = new URLSearchParams(window.location.search)
    const importParams = hasUrlSettingParams(searchParams) ? new URLSearchParams(searchParams) : null
    if (importParams) {
      clearUrlSettingParams(searchParams)
      const nextSearch = searchParams.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`)
    }

    const customProviderConfigUrl = getCustomProviderConfigUrl()
    const embeddedDefaultConfig = hasEmbeddedDefaultConfig()
    const loadDefaultConfig = () => embeddedDefaultConfig
      ? Promise.resolve().then(() => loadEmbeddedDefaultConfig())
      : loadCustomProviderSettingsFromUrl(customProviderConfigUrl)

    void initStore()
      .then(async () => {
        const loadedSettings = embeddedDefaultConfig || customProviderConfigUrl
          ? await loadDefaultConfig().catch((error) => {
              console.warn('Failed to load deployment config, keeping previous presets:', error)
              return useStore.getState().previousPresetConfig
            })
          : hasDefaultPresetConfig()
            ? {
                customProviders: [],
                profiles: [{ ...createDefaultOpenAIProfile(), isDefault: true }],
              }
            : null
        const importedSettings = mergeSponsorPresets(loadedSettings, useStore.getState().settings)
        setPresetConfig(importedSettings)

        const state = useStore.getState()
        await state.setPresetImportedSettings(importedSettings)

        const current = useStore.getState()
        const presetIds = getPresetProfileIds()
        const defaultPresetId = getDefaultPresetProfileId()
        const settings = isPresetConfigOnlyEnabled()
          ? normalizeSettings({
              ...current.settings,
              activeProfileId: presetIds.has(current.settings.activeProfileId)
                ? current.settings.activeProfileId
                : defaultPresetId ?? [...presetIds][0],
              agentTextProfileId: current.settings.agentTextProfileId && presetIds.has(current.settings.agentTextProfileId)
                ? current.settings.agentTextProfileId
                : current.settings.profiles.find((profile) => presetIds.has(profile.id) && isAgentTextApiProfile(profile))?.id ?? null,
              agentImageProfileId: current.settings.agentImageProfileId && presetIds.has(current.settings.agentImageProfileId)
                ? current.settings.agentImageProfileId
                : defaultPresetId ?? [...presetIds][0],
            })
          : current.settings
        current.setSettings(settings)
      })
      .catch((error) => {
        console.warn('Failed to import preset config:', error)
        setPresetConfig(null)
      })
      .finally(() => {
        // Clipboard and deep link listeners need initialization to continue while confirmation is pending.
        setStartupImportDone(true)
        // Show link confirmation after presets are loaded so it describes the actual changes.
        if (importParams) promptImportLink(importParams, true)
      })
  }, [])

  useEffect(() => {
    const preventPageImageDrag = (e: DragEvent) => {
      if ((e.target as HTMLElement | null)?.closest('img')) {
        e.preventDefault()
      }
    }

    document.addEventListener('dragstart', preventPageImageDrag)
    return () => document.removeEventListener('dragstart', preventPageImageDrag)
  }, [])

  // Remount components with transient dialogs or menus when Privacy mode starts to clear their unsaved content.
  return (
    <>
      <div data-page-scroll>
        <Header />
        {appMode === 'agent' ? (
          <AgentWorkspace />
        ) : (
          <main data-home-main data-drag-select-surface className="pb-48">
            <div className="safe-area-x max-w-7xl mx-auto">
              <SearchBar />
              {filterFavorite && !activeFavoriteCollectionId ? <FavoriteCollectionsView /> : <TaskGrid />}
            </div>
          </main>
        )}
      </div>
      <InputBar key={`input-${privacyModeEpoch}`} />
      <DetailModal key={`detail-${privacyModeEpoch}`} />
      <Lightbox key={`lightbox-${privacyModeEpoch}`} />
      <SettingsModal key={`settings-${settingsModalEpoch}`} />
      <UpdateModal />
      <DataProgressDialog />
      <ConfirmDialog />
      {/* Wait for tasks and presets before filtering announcements by counts or other startup state. */}
      <AnnouncementModal ready={startupImportDone} />
      <FavoriteCollectionPickerModal />
      <ManageCollectionsModal />
      <Toast />
      <DbBlockedNotice />
      <MaskEditorModal key={`mask-${privacyModeEpoch}`} />
      <SketchBoardModal key={`sketch-${privacyModeEpoch}`} />
      <ImageContextMenu key={`menu-${privacyModeEpoch}`} />
      <PromptLibraryModal key={`templates-${privacyModeEpoch}`} />
      {TITLEBAR_HEIGHT > 0 && <TitleBar />}
    </>
  )
}
