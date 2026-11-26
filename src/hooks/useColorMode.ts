import { useLayoutEffect, useSyncExternalStore } from 'react'
import { COLOR_MODE_KEY, resolveDarkMode } from '../lib/colorMode'
import { useStore } from '../store'

export function useColorMode() {
  const colorMode = useStore((s) => s.settings.colorMode)

  useLayoutEffect(() => {
    try {
      if (localStorage.getItem(COLOR_MODE_KEY) !== colorMode) localStorage.setItem(COLOR_MODE_KEY, colorMode)
    } catch (err) {
      console.warn('Could not cache the color mode:', err)
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.classList.toggle('dark', resolveDarkMode(colorMode, media.matches))
    }
    apply()
    if (colorMode !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [colorMode])
}

function subscribeDarkClass(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/** Track the current dark mode across settings changes and system theme changes. */
export function useIsDarkMode() {
  return useSyncExternalStore(subscribeDarkClass, () => document.documentElement.classList.contains('dark'))
}
