import { compareVersions } from './releaseUpdates'

export interface Announcement {
  id: string
  title: string
  /** Markdown body. */
  content: string
  /** Secondary plain-text note below the body. Preserve line breaks. */
  note?: string
  /** Display condition, evaluated by matchesWhen. Omit it to show every time. */
  when?: unknown
  action?: { label: string; url: string }
  /** Bundled animation or illustration. src is an absolute URL after parsing. */
  media?: AnnouncementMedia
}

export interface AnnouncementMedia {
  /** html embeds a standalone page in a sandboxed iframe. image covers formats including GIF, WebP, and SVG. */
  type: 'html' | 'image'
  src: string
  /** CSS aspect-ratio, such as 16 / 9. */
  aspectRatio: string
}

export type AnnouncementOs = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'other'

/** Available condition variables. Register new ones in VARIABLE_KINDS too. */
export interface AnnouncementContext {
  platform: 'web' | 'client'
  os: AnnouncementOs
  /** Browser language, such as zh-CN. */
  language: string
  version: string
  /** Successful Gallery image count, excluding Agent conversations. */
  imageCount: number
  /** Gallery task count, including failures. */
  taskCount: number
  /** Whether the web app is installed as a PWA. False on desktop. */
  standalone: boolean
  /** Current time as an ISO string. */
  now: string
}

type VariableKind = 'string' | 'number' | 'boolean' | 'version' | 'date'

const VARIABLE_KINDS: Record<keyof AnnouncementContext, VariableKind> = {
  platform: 'string',
  os: 'string',
  language: 'string',
  version: 'version',
  imageCount: 'number',
  taskCount: 'number',
  standalone: 'boolean',
  now: 'date',
}

const DEFAULT_MEDIA_ASPECT_RATIO = '16 / 9'

const readString = (value: unknown) => typeof value === 'string' ? value.trim() : ''

const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Detect the operating system from userAgentData.platform or the user agent. Touch points distinguish desktop-mode iPadOS. */
export function detectOs(ua: string, uaPlatform = '', maxTouchPoints = 0): AnnouncementOs {
  const text = `${uaPlatform} ${ua}`
  if (/android/i.test(text)) return 'android'
  if (/iphone|ipad|ipod|\bios\b/i.test(text) || (/macintosh/i.test(ua) && maxTouchPoints > 1)) return 'ios'
  if (/windows|win32|win64/i.test(text)) return 'windows'
  if (/mac/i.test(text)) return 'macos'
  if (/linux|x11|cros/i.test(text)) return 'linux'
  return 'other'
}

class InvalidCondition extends Error {}

const invalid = (msg: string): never => {
  throw new InvalidCondition(msg)
}

function equals(kind: VariableKind, actual: unknown, expected: unknown) {
  if (kind === 'version' || kind === 'date') return order(kind, actual, expected) === 0
  if (typeof expected !== typeof actual) invalid(`Type mismatch: ${JSON.stringify(expected)}`)
  return actual === expected
}

function order(kind: VariableKind, actual: unknown, expected: unknown) {
  if (kind === 'version' && typeof expected === 'string' && /^v?\d+(\.\d+)*$/.test(expected)) return compareVersions(String(actual), expected)
  if (kind === 'number' && typeof expected === 'number' && Number.isFinite(expected)) return (actual as number) - expected
  // Require an ISO timestamp with a time. Date-only strings parse as UTC and can shift the local date.
  if (kind === 'date' && typeof expected === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(expected)) {
    const time = Date.parse(expected)
    if (!Number.isNaN(time)) return Date.parse(String(actual)) - time
  }
  return invalid(`Cannot compare: ${JSON.stringify(expected)}`)
}

function matchValue(kind: VariableKind, actual: unknown, spec: unknown): boolean {
  if (Array.isArray(spec)) return spec.map((item) => equals(kind, actual, item)).some(Boolean)
  if (!isPlainObject(spec)) return equals(kind, actual, spec)
  const ops = Object.entries(spec)
  if (!ops.length) invalid('Empty comparison object')
  return ops.map(([op, expected]) => {
    switch (op) {
      case 'eq': return equals(kind, actual, expected)
      case 'ne': return !equals(kind, actual, expected)
      case 'in': return Array.isArray(expected) ? expected.map((item) => equals(kind, actual, item)).some(Boolean) : invalid('The in operator requires an array')
      case 'gt': return order(kind, actual, expected) > 0
      case 'gte': return order(kind, actual, expected) >= 0
      case 'lt': return order(kind, actual, expected) < 0
      case 'lte': return order(kind, actual, expected) <= 0
      default: return invalid(`Unknown operator: ${op}`)
    }
  }).every(Boolean)
}

// Evaluate every term so any or not cannot hide an invalid expression.
const evaluateList = (value: unknown, ctx: AnnouncementContext) => (Array.isArray(value) ? value : [value]).map((item) => evaluate(item, ctx))

function evaluate(cond: unknown, ctx: AnnouncementContext): boolean {
  if (!isPlainObject(cond)) return invalid(`Expected a condition object: ${JSON.stringify(cond)}`)
  return Object.entries(cond).map(([key, value]) => {
    if (key === 'all') return evaluateList(value, ctx).every(Boolean)
    if (key === 'any') return evaluateList(value, ctx).some(Boolean)
    if (key === 'not') return !evaluateList(value, ctx).every(Boolean)
    if (!Object.prototype.hasOwnProperty.call(VARIABLE_KINDS, key)) return invalid(`Unknown variable: ${key}`)
    const name = key as keyof AnnouncementContext
    return matchValue(VARIABLE_KINDS[name], ctx[name], value)
  }).every(Boolean)
}

const warned = new Set<string>()

/**
 * Evaluate declarative conditions without executing code.
 * - Object keys are variables and all must match. A value can be a literal, a list, or an operator object using eq, ne, gt, gte, lt, lte, or in.
 * - all, any, and not accept conditions or condition lists. not means the conditions are not all met.
 * - Compare version semantically and now as a date. An invalid condition never matches and logs once.
 */
export function matchesWhen(when: unknown, ctx: AnnouncementContext, id = '') {
  if (when === undefined) return true
  try {
    return evaluate(when, ctx)
  } catch (err) {
    if (!(err instanceof InvalidCondition)) throw err
    const msg = `Invalid display condition for announcement ${id}: ${err.message}`
    if (!warned.has(msg)) {
      warned.add(msg)
      console.warn(msg)
    }
    return false
  }
}

function normalizeMedia(raw: unknown, baseUrl: string): AnnouncementMedia | undefined {
  if (!isPlainObject(raw)) return undefined
  const type = raw.type
  const src = readString(raw.src)
  if ((type !== 'html' && type !== 'image') || !src || src.startsWith('/')) return undefined
  // Resolve bundled media on the app origin. Reject links that resolve elsewhere after normalization.
  let url: URL
  try {
    url = new URL(src, baseUrl)
  } catch {
    return undefined
  }
  if (url.origin !== new URL(baseUrl).origin) return undefined
  const ratio = readString(raw.aspectRatio).match(/^(\d+(?:\.\d+)?)\s*[/:]\s*(\d+(?:\.\d+)?)$/)
  const aspectRatio = ratio && Number(ratio[1]) > 0 && Number(ratio[2]) > 0 ? `${ratio[1]} / ${ratio[2]}` : DEFAULT_MEDIA_ASPECT_RATIO
  return { type, src: url.href, aspectRatio }
}

function normalizeAnnouncement(raw: unknown, baseUrl: string): Announcement | null {
  if (!isPlainObject(raw)) return null
  const id = readString(raw.id)
  const title = readString(raw.title)
  if (!id || !title || typeof raw.content !== 'string') return null

  const item: Announcement = { id, title, content: raw.content }
  const note = readString(raw.note)
  if (note) item.note = note
  // Preserve the raw condition and let evaluation reject invalid forms.
  if (raw.when !== undefined) item.when = raw.when
  const action = isPlainObject(raw.action) ? raw.action : null
  const label = readString(action?.label)
  const url = readString(action?.url)
  if (label && /^https?:\/\//i.test(url)) item.action = { label, url }
  const media = normalizeMedia(raw.media, baseUrl)
  if (media) item.media = media
  return item
}

/** Drop invalid feed entries and keep the first occurrence of each ID. Resolve media relative to baseUrl. */
export function parseAnnouncements(data: unknown, baseUrl: string) {
  if (!Array.isArray(data)) return []
  const seen = new Set<string>()
  const list: Announcement[] = []
  for (const raw of data) {
    const item = normalizeAnnouncement(raw, baseUrl)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    list.push(item)
  }
  return list
}

/** Return matching unread announcements in feed order. */
export function filterAnnouncements(list: Announcement[], ctx: AnnouncementContext, dismissed: string[]) {
  return list.filter((item) => !dismissed.includes(item.id) && matchesWhen(item.when, ctx, item.id))
}

/** IDs of dismissed announcements stored locally. Treat corrupt storage as empty. */
export function parseDismissedAnnouncements(raw: string | null) {
  if (!raw) return []
  try {
    const data: unknown = JSON.parse(raw)
    return Array.isArray(data) ? data.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
