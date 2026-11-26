import { useEffect, useState } from 'react'
import { getCachedProxySetting, getProxySetting, setProxySetting, type ProxyMode, type ProxySetting } from '../../lib/networkProxy'
import Select from '../Select'

/** Desktop proxy for API requests and in-app updates. */
export default function ProxySettingsSection() {
  // Startup prefetch usually supplies the value before this renders.
  const [saved, setSaved] = useState(getCachedProxySetting)
  // Show the address field on selecting Custom. Save and apply it only after validation.
  const [mode, setMode] = useState<ProxyMode>(() => saved?.mode ?? 'system')
  const [url, setUrl] = useState(() => saved?.url ?? '')
  const [error, setError] = useState('')
  const [showUrl, setShowUrl] = useState(false)
  // If saving a custom address fails, show the active mode and keep the address field for corrections.
  const [editing, setEditing] = useState(false)
  const showInput = mode === 'custom' || editing
  // Hide addresses containing credentials by default.
  const hasAuth = url.includes('@')

  useEffect(() => {
    if (saved) return
    getProxySetting()
      .then((setting) => {
        setSaved(setting)
        setMode(setting.mode)
        setUrl(setting.url)
      })
      .catch((err) => {
        console.error('Could not read proxy settings:', err)
        setError(typeof err === 'string' ? err : 'Could not read proxy settings')
      })
  }, [])

  const apply = async (next: ProxySetting) => {
    if (saved && next.mode === saved.mode && next.url.trim() === saved.url) return
    try {
      const setting = await setProxySetting(next)
      setSaved(setting)
      setUrl(setting.url)
      setError('')
      setEditing(false)
    } catch (err) {
      console.warn('Could not save proxy settings:', err)
      setError(typeof err === 'string' ? err : 'Could not save proxy settings')
      if (!saved || next.mode !== 'custom') return
      setMode(saved.mode)
      setEditing(true)
    }
  }

  const handleModeChange = (val: ProxyMode) => {
    setMode(val)
    setError('')
    setEditing(false)
    if (val === 'custom' && !url.trim()) return
    void apply({ mode: val, url })
  }

  return (
    <section className="space-y-4">
      <h4 className="text-sm font-bold text-gray-800 dark:text-gray-100">Network</h4>
      <div className="block">
        <div className="mb-1 flex items-center justify-between gap-3">
          <span className="block text-sm text-gray-600 dark:text-gray-300">Network proxy</span>
          <div className="w-28 shrink-0">
            <Select
              value={mode}
              onChange={handleModeChange}
              disabled={!saved}
              options={[
                { label: 'Follow system', value: 'system' },
                { label: 'No proxy', value: 'none' },
                { label: 'Custom', value: 'custom' },
              ]}
              className="w-full px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-xs transition-all duration-200 text-gray-700 dark:text-gray-200 outline-none"
            />
          </div>
        </div>
        {showInput && (
          <div className="relative mt-2 mb-1">
            <input
              value={url}
              onChange={(e) => {
                setUrl(e.target.value)
                setError('')
              }}
              onBlur={() => void apply({ mode: 'custom', url })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void apply({ mode: 'custom', url })
              }}
              type={hasAuth && !showUrl ? 'password' : 'text'}
              spellCheck={false}
              placeholder="http://127.0.0.1:7890"
              aria-label="Proxy address"
              className={`w-full rounded-xl border border-transparent bg-black/[0.04] px-3 py-2 text-sm text-gray-700 outline-none transition focus:border-blue-300 dark:bg-white/[0.06] dark:text-gray-200 dark:focus:border-blue-500/50 ${hasAuth ? 'pr-10' : ''}`}
            />
            {hasAuth && (
              <button
                type="button"
                onClick={() => setShowUrl((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 transition-colors"
                tabIndex={-1}
                aria-label={showUrl ? 'Hide proxy address' : 'Show proxy address'}
              >
                {showUrl ? (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                )}
              </button>
            )}
          </div>
        )}
        {error && <div data-selectable-text className="mb-1 text-xs text-red-500 dark:text-red-400">{error}</div>}
        <div data-selectable-text className="text-xs text-gray-500 dark:text-gray-500">
          {showInput
            ? 'Supports HTTP proxies with optional authentication. Local addresses connect directly.'
            : mode === 'none'
              ? 'API requests and in-app updates connect directly.'
              : 'This proxy applies to API requests and in-app updates immediately. If your system uses a PAC script, choose Custom and enter the proxy address.'}
        </div>
      </div>
    </section>
  )
}
