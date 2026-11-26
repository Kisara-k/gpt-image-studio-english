import type { FontMode } from '../types'
import { readRuntimeEnv } from './runtimeEnv'

export type FontSlot = 'ui' | 'mono'
export type ResolvedFont =
  | { source: 'builtin' | 'system' }
  | { source: 'custom'; name: string }
export type BuiltinFontSource = 'local' | 'cdn'

const FONT_MODES: FontMode[] = ['default', 'builtin', 'system', 'custom']

// The deployment chooses built-in font sources. local uses bundled fonts, and other values use the public CDN.
const BUILTIN_FONT_SOURCE: BuiltinFontSource = readRuntimeEnv(import.meta.env.VITE_BUILTIN_FONT_SOURCE).toLowerCase() === 'local' ? 'local' : 'cdn'

// Both sources use the CDN stylesheet's family names so they share the same CSS variables.
const FONT_SLOTS = {
  ui: {
    family: 'HarmonyOS Sans SC',
    fallback: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    cssVar: '--font-ui-sans',
    cdnCss: 'https://cdn.jsdmirror.com/npm/@lobehub/webfont-harmony-sans-sc@1.0.0/css/index.css',
    deployValue: readRuntimeEnv(import.meta.env.VITE_DEFAULT_UI_FONT),
    loadLocal: () => import('../../fonts/harmonyos-sans-sc.css'),
  },
  mono: {
    family: 'Maple Mono NF CN',
    fallback: "'Cascadia Code', 'SF Mono', Menlo, Consolas, monospace",
    cssVar: '--font-mono',
    cdnCss: 'https://fontsapi.zeoseven.com/442/main/result.css',
    deployValue: readRuntimeEnv(import.meta.env.VITE_DEFAULT_MONO_FONT),
    loadLocal: () => import('../../fonts/maple-mono-nf-cn.css'),
  },
}

export function normalizeFontMode(value: unknown): FontMode {
  return FONT_MODES.includes(value as FontMode) ? value as FontMode : 'default'
}

/** Deployment defaults accept builtin, system, or a font family name. An unset value uses the built-in font. */
export function parseDeployFont(value: string): ResolvedFont {
  const raw = value.trim()
  const lower = raw.toLowerCase()
  if (!raw || lower === 'builtin') return { source: 'builtin' }
  if (lower === 'system') return { source: 'system' }
  return { source: 'custom', name: raw }
}

/** Honor the saved preference first. default uses the deployment's choice, and an unnamed custom font falls back to the system font. */
export function resolveFont(mode: FontMode, name: string, deployValue: string): ResolvedFont {
  if (mode === 'default') return parseDeployFont(deployValue)
  if (mode !== 'custom') return { source: mode }
  return name.trim() ? { source: 'custom', name: name.trim() } : { source: 'system' }
}

export function resolveSlotFont(slot: FontSlot, mode: FontMode, name: string) {
  return resolveFont(mode, name, FONT_SLOTS[slot].deployValue)
}

function quoteFontFamily(name: string) {
  return `"${name.replace(/["\\]/g, '\\$&')}"`
}

export function buildFontStack(slot: FontSlot, font: ResolvedFont) {
  const cfg = FONT_SLOTS[slot]
  if (font.source === 'system') return cfg.fallback
  return `${quoteFontFamily(font.source === 'custom' ? font.name : cfg.family)}, ${cfg.fallback}`
}

/** Load font files on demand. For built-in fonts, add the CDN stylesheet or load local @font-face rules. */
export function applyFont(slot: FontSlot, font: ResolvedFont, source = BUILTIN_FONT_SOURCE) {
  const cfg = FONT_SLOTS[slot]
  const linkId = `cdn-font-${slot}`
  const link = document.getElementById(linkId)
  const useCdn = font.source === 'builtin' && source === 'cdn'
  if (!useCdn) link?.remove()
  if (useCdn && !link) {
    const el = document.createElement('link')
    el.id = linkId
    el.rel = 'stylesheet'
    el.href = cfg.cdnCss
    document.head.appendChild(el)
  }
  // Local font styles remain loaded. Other choices stop referencing those families through the CSS variables.
  if (font.source === 'builtin' && source === 'local') cfg.loadLocal().catch((err) => console.error('Could not load the local font:', err))
  document.documentElement.style.setProperty(cfg.cssVar, buildFontStack(slot, font))
}

export function getFontLabel(font: ResolvedFont) {
  if (font.source === 'custom') return font.name
  return font.source === 'builtin' ? 'Built-in font' : 'System font'
}
