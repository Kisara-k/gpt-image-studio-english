import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { apiFetch, isTauri } from './platform'

export async function copyTextToClipboard(text: string) {
  // Use the native clipboard plugin on desktop because WebView2 prompts for permission when browser activation has expired.
  if (isTauri) return await writeText(text)

  let asyncClipboardError: unknown = null

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch (err) {
      asyncClipboardError = err
    }
  }

  if (copyTextWithExecCommand(text)) return

  throw asyncClipboardError ?? new Error('Clipboard API is not available')
}

export async function copyImageSourceToClipboard(src: string | Promise<string | undefined>) {
  if (!canCopyImageToClipboard()) {
    throw new Error('Clipboard image API is not available')
  }
  if (!isClipboardTypeSupported('image/png')) {
    throw new Error('This browser does not support copying images to the clipboard')
  }

  // Call write() before awaiting any work because Chromium checks user activation immediately.
  // Fetch and convert the image within the ClipboardItem promise, which Safari also requires.
  // Skip custom web image formats because they require the MIME type up front and trigger a WebView2 permission prompt.
  const png = (async () => {
    const resolvedSrc = await src
    if (!resolvedSrc) throw new Error('Image source is not available')
    // Agent Markdown can contain remote images. Route them through apiFetch by scheme.
    const res = await apiFetch(resolvedSrc)
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) throw new Error('Clipboard item is not an image')
    return blob.type === 'image/png' ? blob : await imageBlobToPngBlob(blob)
  })()
  // If write() fails before reading the PNG promise, handle the unused rejection. The caller still receives write()'s error.
  png.catch(() => {})
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': png }),
  ])
}

export function canCopyImageToClipboard() {
  return window.isSecureContext && Boolean(navigator.clipboard?.write) && typeof ClipboardItem !== 'undefined'
}

export function getClipboardFailureMessage(fallback: string, err: unknown) {
  if (isEmbeddedPage() && isClipboardPermissionError(err)) {
    return 'Copy failed: Clipboard access is blocked in this embedded page'
  }

  if (err instanceof Error && err.message.startsWith('This browser does not support')) {
    return `Copy failed: ${err.message}`
  }

  return fallback
}

function copyTextWithExecCommand(text: string) {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.top = '0'

  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, textarea.value.length)

  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

function isClipboardTypeSupported(type: string) {
  const supports = (ClipboardItem as typeof ClipboardItem & { supports?: (type: string) => boolean }).supports
  return supports ? supports(type) : type === 'image/png'
}

async function imageBlobToPngBlob(blob: Blob): Promise<Blob> {
  const image = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available')
    ctx.drawImage(image, 0, 0)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((pngBlob) => {
        if (pngBlob) resolve(pngBlob)
        else reject(new Error('Image conversion failed'))
      }, 'image/png')
    })
  } finally {
    image.close()
  }
}

function isEmbeddedPage() {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
}

function isClipboardPermissionError(err: unknown) {
  if (!(err instanceof Error)) return false

  return (
    err.name === 'NotAllowedError' ||
    /permission|permissions policy|not allowed|denied/i.test(err.message)
  )
}
