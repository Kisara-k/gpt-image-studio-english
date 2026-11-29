// Apply the saved dark class before the first paint. src/hooks/useColorMode.ts takes over after startup.
// Keep the storage key and logic aligned with src/lib/colorMode.ts. colorMode.test.ts verifies both copies.
// Keep this script external because the desktop app's CSP blocks inline scripts.
(() => {
  let mode = 'system'
  try {
    mode = localStorage.getItem('color-mode') || 'system'
  } catch {}
  const dark = mode === 'dark' || (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
})()
