import type { AppSettings } from '../types'
import { importCustomProviderSettingsFromJson, type ImportedProviderSettings } from './apiProfiles'
import sponsorPresetsJson from '../../sponsor-presets.json?raw'

export function mergeSponsorPresets(deployed: ImportedProviderSettings | null, current: AppSettings): ImportedProviderSettings {
  const builtIn = importCustomProviderSettingsFromJson(sponsorPresetsJson, [], { deploymentConfig: true })
  const deployedProfiles = deployed?.profiles ?? []
  const deployedIds = new Set(deployedProfiles.map((profile) => profile.id))
  const providers = deployed?.customProviders ?? []
  const extras = builtIn.profiles
    .filter((profile) => !deployedIds.has(profile.id) && (!profile.isDefault || !deployedProfiles.length))
    .flatMap((profile) => {
      const existing = current.profiles.find((item) => item.id === profile.id)
      // Keep a user's profile if they switched providers, and leave it outside the preset registry.
      if (existing && existing.provider !== profile.provider) return []
      const updateModels = existing && profile.id === 'sheapi' && existing.apiMode === 'images' && [
        'gpt-image-2, gpt-image-2.5-sunburst, gpt-image-2.5-flare',
        'gpt-image-2, gpt-image-2.5-sunburst, gpt-image-2.5-flare, gpt-image-2.6, gpt-image-2.6-flare',
      ].includes(existing.model)
      const model = updateModels ? profile.model : existing?.model ?? profile.model
      const imageGenerationModel = updateModels && existing?.imageGenerationModel === 'gpt-image-2.5-sunburst'
        ? profile.imageGenerationModel : existing?.imageGenerationModel ?? profile.imageGenerationModel
      // Preserve user API parameters. Keep the key in the user's profile and out of the deployment snapshot.
      return [existing ? { ...existing, model, imageGenerationModel, apiKey: '', description: profile.description, isDefault: profile.isDefault } : profile]
    })
  const profiles = [...deployedProfiles, ...extras]
  const defaultId = deployedProfiles.find((profile) => profile.isDefault)?.id
    ?? deployedProfiles[0]?.id
    ?? profiles.find((profile) => profile.isDefault)?.id
    ?? profiles[0]?.id

  return {
    ...builtIn,
    ...deployed,
    customProviders: [...providers, ...builtIn.customProviders.filter((provider) => !providers.some((item) => item.id === provider.id))],
    profiles: profiles.map((profile) => ({ ...profile, isDefault: profile.id === defaultId ? true : undefined })),
    presetProfileFields: { ...builtIn.presetProfileFields, ...deployed?.presetProfileFields },
  }
}
