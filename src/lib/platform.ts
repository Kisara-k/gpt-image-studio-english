import { invoke, isTauri as detectTauri } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'

export const isTauri = detectTauri()

/** The app reserves room for the desktop title bar with --safe-area-top. The web value is 0. */
export const TITLEBAR_HEIGHT = isTauri ? 32 : 0

interface HttpHead {
  status: number
  statusText: string
  headers: [string, string][]
  url: string
}

/** Desktop connection failures are TypeErrors carrying the native reason without the browser's "Failed to fetch" prefix. Detect them separately. */
export class FetchConnectError extends TypeError {}

const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException('Request stopped', 'AbortError')

const cancelRequest = (id: string) => void invoke('http_cancel', { id }).catch((err) => console.warn('Could not cancel the request:', err))

// Close the native connection if an unread, uncanceled body is collected. The web app skips registration so it can load in browsers without this API.
const abandonedBodies = isTauri ? new FinalizationRegistry<string>(cancelRequest) : null

/**
 * Fetch user-configured APIs and remote images. Desktop HTTP and HTTPS requests go through src-tauri/src/http.rs and bypass WebView CORS.
 * Match browser fetch semantics. Abort with signal.reason and use TypeError for other failures.
 * Use FetchConnectError before headers arrive. Body interruptions are ordinary TypeErrors and don't count as immediate request failures.
 */
export async function apiFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  // Use native fetch for data:, blob:, and relative URLs. Look up globalThis.fetch at call time so tests can replace it.
  if (!isTauri || !/^https?:\/\//i.test(String(input))) return globalThis.fetch(input, init)

  const signal = init.signal
  // Let Request encode strings, FormData, and blobs as bytes and fill in the multipart boundary.
  const req = new Request(input, { ...init, signal: null })
  const body = new Uint8Array(await req.arrayBuffer())
  if (signal?.aborted) throw abortReason(signal)
  const id = crypto.randomUUID()
  const cancel = () => cancelRequest(id)
  const token = {}
  const settle = () => {
    signal?.removeEventListener('abort', cancel)
    abandonedBodies?.unregister(token)
  }
  signal?.addEventListener('abort', cancel, { once: true })

  const meta = { id, method: req.method, url: req.url, headers: [...req.headers] }
  // Send the request body to Rust as binary to avoid the JSON array overhead on large image edits.
  const head = await invoke<HttpHead>('http_send', body, { headers: { 'x-meta': encodeURIComponent(JSON.stringify(meta)) } }).catch((err) => {
    settle()
    throw signal?.aborted ? abortReason(signal) : new FetchConnectError(String(err))
  })

  // The Response constructor rejects bodies for these status codes.
  const nullBody = [204, 205, 304].includes(head.status)
  if (nullBody) {
    settle()
    cancel()
  }
  const pull = async (ctrl: ReadableStreamDefaultController<Uint8Array>) => {
    try {
      const chunk = new Uint8Array(await invoke<ArrayBuffer>('http_read', { id }))
      if (chunk.byteLength) return ctrl.enqueue(chunk)
      settle()
      ctrl.close()
    } catch (err) {
      settle()
      ctrl.error(signal?.aborted ? abortReason(signal) : new TypeError(String(err)))
    }
  }
  const stream = nullBody ? null : new ReadableStream<Uint8Array>({
    pull,
    cancel: () => {
      settle()
      cancel()
    },
    // Wait for a consumer before invoking http_read. A pending read would keep an abandoned stream alive.
  }, { highWaterMark: 0 })
  // Register the pull function. The stream wrapper can become reachable only through V8 internals once apiFetch returns because Response and readers keep the internal object.
  // V8 can collect an untouched wrapper during minor GC and cancel a request that someone is still reading.
  // The stream holds onto the plain JavaScript pull function until the stream is discarded. Verify this in WebView2 because Node tests can't reproduce it.
  if (stream) abandonedBodies?.register(pull, id, token)
  const res = new Response(stream, { status: head.status, statusText: head.statusText, headers: head.headers })
  // WebView2's Response.text() and Response.json() convert stream failures to TypeError('Failed to fetch').
  // Read the stream directly to preserve cancellation and interruption reasons.
  const readBody = async () => {
    if (!res.body) return new Blob()
    const chunks: BlobPart[] = []
    const reader = res.body.getReader()
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return new Blob(chunks, { type: res.headers.get('Content-Type') ?? '' })
      chunks.push(chunk.value)
    }
  }
  Object.defineProperties(res, {
    url: { value: head.url },
    blob: { value: readBody },
    arrayBuffer: { value: async () => (await readBody()).arrayBuffer() },
    text: { value: async () => (await readBody()).text() },
    json: { value: async () => JSON.parse(await (await readBody()).text()) },
  })
  return res
}

/** External links are mailto: or HTTP(S) URLs on another origin. Ignore blob:, data:, and in-app links. */
function toExternalUrl(raw: string | URL | undefined | null) {
  if (!raw) return null
  try {
    const url = new URL(String(raw), window.location.href)
    if (url.protocol === 'mailto:') return url.href
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.origin === window.location.origin) return null
    return url.href
  } catch {
    return null
  }
}

export async function openExternal(url: string) {
  if (!isTauri) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  try {
    await openUrl(url)
  } catch (err) {
    console.error('Could not open the external link:', err)
  }
}

/** Route target="_blank" and window.open through openExternal to open the system browser from the desktop app. */
export function installExternalLinkHandler() {
  const handleClick = (e: MouseEvent) => {
    if (e.button > 1) return
    const a = (e.target as Element | null)?.closest?.('a')
    if (!a || a.target !== '_blank' || a.hasAttribute('download')) return
    const url = toExternalUrl(a.getAttribute('href'))
    if (!url) return
    e.preventDefault()
    void openExternal(url)
  }
  // Listen during capture so modal handlers that call stopPropagation cannot intercept the event first.
  window.addEventListener('click', handleClick, true)
  window.addEventListener('auxclick', handleClick, true)

  const rawOpen = window.open.bind(window)
  window.open = (url, target, features) => {
    const external = toExternalUrl(url)
    if (!external) return rawOpen(url, target, features)
    void openExternal(external)
    return null
  }
}

// Block browser shortcuts for reload, history, printing, viewing source, and saving pages. They can interrupt desktop tasks or open irrelevant UI.
// Keep zoom, developer tools, and Find shortcuts. Find can search the prompt body.
const BLOCKED_KEYS = new Set(['f5', 'f7', 'browserrefresh', 'browserback', 'browserforward', 'browsersearch'])
const BLOCKED_CTRL_KEYS = new Set(['r', 'p', 'u', 's'])
// Block standalone Alt and F10 on keydown and keyup. The host's system menu mode stalls IPC.
// Keep combinations such as Alt+F4, Alt+Tab, Alt+Space, and Alt+mouse wheel.
const MENU_KEYS = new Set(['alt', 'f10'])
const EDITABLE_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number'])

/**
 * Suppress browser keyboard shortcuts and the browser context menu in the desktop app.
 * WebView2's AreBrowserAcceleratorKeysEnabled also disables F12 and zoom shortcuts.
 * Prevent the default action and leave propagation enabled for the app's shortcuts and context menus.
 */
export function installBrowserBehaviorGuards() {
  window.addEventListener('keydown', (e) => {
    // Synthetic keydown events from autofill can lack a key.
    const key = e.key?.toLowerCase()
    // Keep Shift+F10 for opening the context menu with the keyboard.
    if (BLOCKED_KEYS.has(key) || (MENU_KEYS.has(key) && !e.shiftKey) || ((e.ctrlKey || e.metaKey) && !e.altKey && BLOCKED_CTRL_KEYS.has(key))) e.preventDefault()
  }, true)
  window.addEventListener('keyup', (e) => {
    if (MENU_KEYS.has(e.key?.toLowerCase())) e.preventDefault()
  }, true)

  window.addEventListener('contextmenu', (e) => {
    const el = e.target
    // Keep cut, copy, and paste in text inputs. Checkboxes and other non-text inputs get the full browser menu, so suppress it.
    const editable = el instanceof HTMLElement && (
      el.isContentEditable
      || el instanceof HTMLTextAreaElement
      || (el instanceof HTMLInputElement && EDITABLE_INPUT_TYPES.has(el.type))
    )
    if (editable) return
    // Keep the context menu on selected text for copying. Outside the selection, suppress the page menu.
    const sel = window.getSelection()
    const onSelection = sel && !sel.isCollapsed && sel.rangeCount > 0 && Array.from(sel.getRangeAt(0).getClientRects()).some((r) =>
      e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)
    if (!onSelection) e.preventDefault()
  }, true)
}
