import type { ColorMode } from '../types'

// Keep the saved key and theme detection aligned with public/color-mode.js. colorMode.test.ts verifies both.
export const COLOR_MODE_KEY = 'color-mode'

export function resolveDarkMode(mode: ColorMode, systemDark: boolean) {
  return mode === 'dark' || (mode === 'system' && systemDark)
}
