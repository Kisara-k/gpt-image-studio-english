import type { AppSettings } from '../../types'
import Select from '../Select'
import FontSettingField from './FontSettingField'

interface AppearanceSettingsTabProps {
  draft: AppSettings
  commitSettings: (nextDraft: AppSettings) => void
}

export default function AppearanceSettingsTab({ draft, commitSettings }: AppearanceSettingsTabProps) {
  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Color</h4>
        <div className="block">
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="block text-sm text-gray-600 dark:text-gray-300">Color mode</span>
            <div className="w-28 shrink-0">
              <Select
                value={draft.colorMode}
                onChange={(val) => commitSettings({ ...draft, colorMode: val as AppSettings['colorMode'] })}
                options={[
                  { label: 'Follow system', value: 'system' },
                  { label: 'Light', value: 'light' },
                  { label: 'Dark', value: 'dark' },
                ]}
                className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
              />
            </div>
          </div>
          <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
            Follow system automatically switches between light and dark.
          </div>
        </div>
      </section>
      <section className="space-y-4">
        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Fonts</h4>
        <FontSettingField
          slot="ui"
          label="Interface font"
          description="The built-in font is HarmonyOS Sans SC. Choose System font to use the operating system default."
          mode={draft.uiFont}
          name={draft.uiFontName}
          onChange={(mode, name) => commitSettings({ ...draft, uiFont: mode, uiFontName: name })}
        />
        <FontSettingField
          slot="mono"
          label="Code font"
          description="Code blocks use Maple Mono NF CN by default."
          mode={draft.monoFont}
          name={draft.monoFontName}
          onChange={(mode, name) => commitSettings({ ...draft, monoFont: mode, monoFontName: name })}
        />
      </section>
    </div>
  )
}
