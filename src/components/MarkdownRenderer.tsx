import { memo, useEffect, useState, type ComponentProps } from 'react'
import type { Components, ExtraProps, MathPlugin, StreamdownTranslations } from 'streamdown'
import type { Components as ReactMarkdownComponents } from 'react-markdown'

type MarkdownRendererProps = {
  content: string
  streaming?: boolean
  className?: string
}

type StreamdownComponent = typeof import('streamdown')['Streamdown']
type ReactMarkdownComponent = typeof import('react-markdown')['default']
type RemarkGfmPlugin = typeof import('remark-gfm')['default']
type LegacyMarkdownModule = {
  ReactMarkdown: ReactMarkdownComponent
  remarkGfm: RemarkGfmPlugin
}
type MathMarkdownModule = {
  math: MathPlugin
}
type MarkdownRendererState =
  | { type: 'loading' }
  | { type: 'modern'; Component: StreamdownComponent; math: MathMarkdownModule }
  | { type: 'legacy'; module: LegacyMarkdownModule }
  | { type: 'plain' }

const allowedUrlProtocols = new Set(['http:', 'https:', 'mailto:', 'tel:'])

// streamdown 2.5 always adds a download control. Render a plain image using the transformed and sanitized src.
function MarkdownImage({ node: _node, src, onError, ...props }: ComponentProps<'img'> & ExtraProps) {
  const [failedSrc, setFailedSrc] = useState<typeof src>()
  if (!src) return null
  if (failedSrc === src) return <span className="text-muted-foreground text-xs italic">Image unavailable</span>
  return (
    <img
      {...props}
      src={src}
      onError={(event) => {
        setFailedSrc(src)
        onError?.(event)
      }}
    />
  )
}

function safeUrl(url: string) {
  try {
    const parsed = new URL(url, window.location.origin)
    return allowedUrlProtocols.has(parsed.protocol) ? url : '#blocked'
  } catch {
    return '#blocked'
  }
}

const markdownComponents: Components = {
  a({ children, href, node: _node, ...props }) {
    const shouldOpenBlank = Boolean(href && href !== '#blocked')
    return (
      <a
        {...props}
        href={href}
        rel={shouldOpenBlank ? 'noreferrer' : undefined}
        target={shouldOpenBlank ? '_blank' : undefined}
      >
        {children}
      </a>
    )
  },
  img: MarkdownImage,
}

const legacyMarkdownComponents: ReactMarkdownComponents = {
  a({ children, href, ...props }) {
    const safeHref = safeUrl(href ?? '')
    const shouldOpenBlank = safeHref !== '#blocked'
    return (
      <a
        {...props}
        href={safeHref}
        rel={shouldOpenBlank ? 'noreferrer' : undefined}
        target={shouldOpenBlank ? '_blank' : undefined}
      >
        {children}
      </a>
    )
  },
}

const translations: Partial<StreamdownTranslations> = {
  copied: 'Copied',
  copyCode: 'Copy code',
  copyLink: 'Copy link',
  copyTable: 'Copy table',
  copyTableAsCsv: 'Copy as CSV',
  copyTableAsMarkdown: 'Copy as Markdown',
  copyTableAsTsv: 'Copy as TSV',
  downloadFile: 'Download file',
  downloadImage: 'Download image',
  downloadTable: 'Download table',
  downloadTableAsCsv: 'Download as CSV',
  downloadTableAsMarkdown: 'Download as Markdown',
  externalLinkWarning: 'Open an external link?',
  imageNotAvailable: 'Image unavailable',
  openExternalLink: 'Open external link',
  openLink: 'Open link',
  tableFormatCsv: 'CSV',
  tableFormatMarkdown: 'Markdown',
  tableFormatTsv: 'TSV',
  viewFullscreen: 'View full screen',
}

const canLoadStreamdown = (() => {
  try {
    new RegExp('(?<=a)b')
    return typeof (Array.prototype as { at?: unknown }).at === 'function'
  } catch {
    return false
  }
})()

let streamdownPromise: Promise<MarkdownRendererState> | null = null
let legacyMarkdownPromise: Promise<MarkdownRendererState> | null = null
// Once loaded, newly mounted renderers can skip the raw-text fallback.
let loadedRenderer: MarkdownRendererState | null = null

function loadLegacyMarkdown() {
  legacyMarkdownPromise ??= Promise.all([import('react-markdown'), import('remark-gfm')])
    .then(([reactMarkdown, remarkGfm]) => ({
      type: 'legacy' as const,
      module: {
        ReactMarkdown: reactMarkdown.default,
        remarkGfm: remarkGfm.default,
      },
    }))
    .catch((error) => {
      console.error('Legacy markdown renderer failed to load:', error)
      return { type: 'plain' as const }
    })

  return legacyMarkdownPromise
}

function loadMarkdownRenderer() {
  return (canLoadStreamdown ? loadStreamdown() : loadLegacyMarkdown()).then((next) => (loadedRenderer = next))
}

/** Keep the large renderer out of the initial bundle. Preload it on idle for announcements, releases, and Agent. */
export function preloadMarkdownRenderer() {
  void loadMarkdownRenderer()
}

function loadStreamdown() {
  streamdownPromise ??= Promise.all([
    import('streamdown'),
    import('@streamdown/math'),
  ])
    .then(([streamdown, math]) => ({
      type: 'modern' as const,
      Component: streamdown.Streamdown,
      math: {
        math: math.createMathPlugin({
          errorColor: 'var(--muted-foreground)',
          singleDollarTextMath: true,
        }),
      },
    }))
    .catch((error) => {
      console.error('Streamdown failed to load:', error)
      return loadLegacyMarkdown()
    })

  return streamdownPromise!
}

function PlainTextMarkdown({ content, className = '', hidden = false }: MarkdownRendererProps & { hidden?: boolean }) {
  return (
    <div
      className={`markdown-renderer ${className}`.trim()}
      dir="auto"
      style={{ whiteSpace: 'pre-wrap', visibility: hidden ? 'hidden' : undefined }}
    >
      {content}
    </div>
  )
}

const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  streaming = false,
  className = '',
}: MarkdownRendererProps) {
  const [renderer, setRenderer] = useState<MarkdownRendererState>(() => loadedRenderer ?? { type: 'loading' })
  const [showRawText, setShowRawText] = useState(false)

  useEffect(() => {
    if (renderer.type !== 'loading') return
    let disposed = false
    // Start with a placeholder while the renderer loads. Show raw text only when loading takes longer.
    const timer = setTimeout(() => setShowRawText(true), 300)

    loadMarkdownRenderer().then((nextRenderer) => {
      if (!disposed) setRenderer(nextRenderer)
    })

    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [renderer.type])

  if (renderer.type === 'legacy') {
    const { ReactMarkdown, remarkGfm } = renderer.module
    return (
      <div className={`markdown-renderer ${className}`.trim()} dir="auto">
        <ReactMarkdown
          components={legacyMarkdownComponents}
          remarkPlugins={[remarkGfm]}
          urlTransform={safeUrl}
        >
          {content}
        </ReactMarkdown>
      </div>
    )
  }

  if (renderer.type !== 'modern') {
    return <PlainTextMarkdown content={content} className={className} hidden={renderer.type === 'loading' && !showRawText} />
  }

  const StreamdownComponent = renderer.Component

  // streamdown sanitizes raw HTML through its default rehype chain: raw, sanitize, then harden. skipHtml cannot remove HTML already parsed by that chain.
  // Retain the default rehypePlugins and allowedTags so sanitization stays active and its allowlist stays narrow.
  return (
    <StreamdownComponent
      className={`markdown-renderer ${className}`.trim()}
      components={markdownComponents}
      controls={{
        code: { copy: true, download: false },
        mermaid: false,
        table: { copy: true, download: false, fullscreen: true },
      }}
      dir="auto"
      isAnimating={streaming}
      lineNumbers={false}
      mode={streaming ? 'streaming' : 'static'}
      parseIncompleteMarkdown={streaming}
      plugins={{ math: renderer.math.math }}
      translations={translations}
      urlTransform={safeUrl}
    >
      {content}
    </StreamdownComponent>
  )
})

export default MarkdownRenderer
