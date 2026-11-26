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
  // 运行中的链接导入要等启动时的预置配置写入完，否则会被启动流程覆盖
  useImportLinks(startupImportDone)

  useEffect(() => {
    if (isTauri && startupImportDone) return installCliBridge()
  }, [startupImportDone])

  useEffect(() => {
    if (!isTauri) return
    // 安装的 Skill 是复制过去的，不会随客户端升级；启动时把内容已过时的更新为当前版本，未安装的不处理
    void invoke<SkillInfo>('skill_info')
      .then(async (info) => {
        const outdated = info.skills.filter((s) => s.state === 'outdated')
        if (!outdated.length) return
        // 各处分别更新，一处失败不影响另一处；失败时原有的 Skill 保持不变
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
    // 启动时的提示合并到一个弹窗中，避免后到的覆盖先到的：存储无法使用的原因，以及更改数据目录的结果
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
          // unavailable 涵盖目录不可写、数据库版本过高、版本信息损坏、无法打开数据库等，按 Rust 侧的说明区分建议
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
    // 网页版始终由浏览器下载，忽略备份中带来的该设置
    setSaveToDefaultDir(isTauri && saveLocationMode === 'default')
  }, [saveLocationMode])

  useEffect(() => {
    if (defaultConfigImportStarted) return
    defaultConfigImportStarted = true

    // 链接中的设置参数先取出留待确认，再立即从地址栏清除，避免刷新后再次提示或密钥留在地址栏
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
        // 不等待用户确认，客户端的剪贴板和 deep link 监听依赖它
        setStartupImportDone(true)
        // 预置配置写入后再提示，确认框按导入前的实际设置描述变化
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

  // 进入隐私模式时重新挂载带有内部弹窗或菜单的组件，直接丢弃其中未保存的内容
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
      {/* 等启动时的任务加载和预置配置导入完成，再按图片数量等条件筛选公告 */}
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
