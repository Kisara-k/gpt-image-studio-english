import 'core-js/actual/array/at'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'streamdown/styles.css'
import 'katex/dist/katex.min.css'
import './index.css'
import { getProxySetting } from './lib/networkProxy'
import { installBrowserBehaviorGuards, installExternalLinkHandler, isTauri, TITLEBAR_HEIGHT } from './lib/platform'
import { installTauriLog } from './lib/tauriLog'
import { installTauriStorageFlush, loadTauriStorage } from './lib/tauriStorage'
import { installMobileViewportGuards } from './lib/viewport'

installMobileViewportGuards()

// Classic scrollbars take a full column beside the toolbar and title bar. Use a thin scrollbar on [data-page-scroll] to keep the bars full width.
// With overlay scrollbars, keep window scrolling so phones retain address bar collapse and pull to refresh. Measure the native scrollbar before styling it.
// Keep window scrolling in Firefox because it cannot position a ::-webkit-scrollbar below the toolbar and a container scrollbar would be obscured.
if (CSS.supports('selector(::-webkit-scrollbar)')) {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll'
  document.body.appendChild(probe)
  if (probe.offsetWidth > probe.clientWidth) document.documentElement.dataset.classicScrollbar = ''
  probe.remove()
}

if (isTauri) {
  installTauriLog()
  installExternalLinkHandler()
  installBrowserBehaviorGuards()
  document.documentElement.style.setProperty('--safe-area-top', `${TITLEBAR_HEIGHT}px`)
  // Prefetch proxy settings. Settings retries and shows the reason if the initial read fails.
  void getProxySetting().catch((err) => console.warn('Could not prefetch proxy settings:', err))
}

// Skip the service worker on desktop so the cache cannot conflict with client updates.
if (!isTauri && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error) => {
        console.error('Service worker registration failed:', error)
      })
    })
  } else {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => registration.unregister())
    })
  }
}

// The store hydrates synchronously on import, so dynamically load App and its store once desktop settings are in memory.
async function start() {
  if (isTauri) {
    await loadTauriStorage()
    void installTauriStorageFlush().catch((err) => console.error('Could not register the save-on-close handler:', err))
  }
  const { default: App } = await import('./App')
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void start()
