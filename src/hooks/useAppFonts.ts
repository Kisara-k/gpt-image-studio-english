import { useLayoutEffect } from 'react'
import { useStore } from '../store'
import { applyFont, resolveSlotFont } from '../lib/fonts'

export function useAppFonts() {
  const uiFont = useStore((s) => s.settings.uiFont)
  const uiFontName = useStore((s) => s.settings.uiFontName)
  const monoFont = useStore((s) => s.settings.monoFont)
  const monoFontName = useStore((s) => s.settings.monoFontName)

  // Zustand finishes hydration before App loads. Apply the saved fonts in a layout effect to avoid a first-paint font swap.
  useLayoutEffect(() => {
    applyFont('ui', resolveSlotFont('ui', uiFont, uiFontName))
  }, [uiFont, uiFontName])

  useLayoutEffect(() => {
    applyFont('mono', resolveSlotFont('mono', monoFont, monoFontName))
  }, [monoFont, monoFontName])
}
