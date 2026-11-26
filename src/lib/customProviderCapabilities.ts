import type { CustomProviderDefinition, CustomProviderSubmitMapping } from '../types'
import { resolveCustomProviderModel } from './imageProviderMappings'

function hasNativeTransparentBackgroundMapping(value: unknown): boolean {
  if (value === '$params.background') return true
  if (Array.isArray(value)) return value.some(hasNativeTransparentBackgroundMapping)
  if (!value || typeof value !== 'object') return false
  return Object.values(value as Record<string, unknown>).some(hasNativeTransparentBackgroundMapping)
}

function customProviderSubmitSupportsNativeTransparentBackground(mapping: CustomProviderSubmitMapping): boolean {
  return hasNativeTransparentBackgroundMapping(mapping.body) || hasNativeTransparentBackgroundMapping(mapping.query)
}

export function customProviderSupportsNativeTransparentBackground(provider: CustomProviderDefinition, model?: string): boolean {
  // Keep preferences supported by any model when saving. Apply the resolved model's restrictions when sending.
  const mappings = model === undefined ? [provider, ...provider.modelOverrides ?? []] : [resolveCustomProviderModel(provider, model)]
  return mappings.some((mapping) => customProviderSubmitSupportsNativeTransparentBackground(mapping.submit)
    && (!mapping.editSubmit || customProviderSubmitSupportsNativeTransparentBackground(mapping.editSubmit)))
}
