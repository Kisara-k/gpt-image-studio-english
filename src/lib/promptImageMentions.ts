import type { ImageComment, InputImage } from '../types'

const MENTION_START = '\u2063'
const MENTION_END = '\u2064'
// A comment chip appends encoded data after its visible text. This marker starts the hidden segment, which is skipped for display and caret offsets.
const MENTION_DATA_START = '\u2065'
const SELECTED_IMAGE_MENTION_RE = /\u2063@(?:Image|图)(\d+)\u2064/g
const IMAGE_COMMENT_MENTION_RE = /\u2063@(?:Image|图)(\d+) (?:Comments|评论)\u2065([^\u2064]*)\u2064/g
const SELECTED_MENTION_RE = /\u2063(@(?:Image|图)(\d+)(?: Comments| 评论)?|@(?:Round\d+Image\d+|第?\d+轮图\d+))(?:\u2065[^\u2064]*)?\u2064/g

export interface AtImageQuery {
  start: number
  query: string
}

export function getImageMentionLabel(index: number) {
  return `@Image${index + 1}`
}

export function getSelectedImageMentionLabel(index: number) {
  return getSelectedTextMentionLabel(getImageMentionLabel(index))
}

export function getSelectedTextMentionLabel(text: string) {
  return `${MENTION_START}${text}${MENTION_END}`
}

export function stripImageMentionMarkers(prompt: string): string {
  return prompt.replace(/\u2065[^\u2064]*/g, '').replace(/[\u2063\u2064]/g, '')
}

export function getPromptIndexFromVisibleIndex(prompt: string, visibleIndex: number): number {
  let visible = 0
  for (let i = 0; i < prompt.length; i++) {
    if (prompt[i] === MENTION_DATA_START) {
      while (i + 1 < prompt.length && prompt[i + 1] !== MENTION_END) i++
      continue
    }
    if (prompt[i] === MENTION_END) continue
    // At the start of a mention, return the position before its opening marker so insertion leaves it intact.
    if (visible >= visibleIndex) return i
    if (prompt[i] === MENTION_START) continue
    visible++
  }
  return prompt.length
}

export function isCursorInSelectedImageMention(prompt: string, visibleCursor: number): boolean {
  for (const match of prompt.matchAll(SELECTED_MENTION_RE)) {
    if (match.index == null) continue
    const visibleStart = stripImageMentionMarkers(prompt.slice(0, match.index)).length
    const visibleEnd = visibleStart + match[1].length
    if (visibleCursor > visibleStart && visibleCursor <= visibleEnd) return true
  }
  return false
}

export function getAtImageQuery(prompt: string, cursor: number, imageSource: Pick<InputImage[], 'length'>): AtImageQuery | null {
  if (imageSource.length === 0) return null

  const beforeCursor = prompt.slice(0, cursor)
  const atIndex = beforeCursor.lastIndexOf('@')
  if (atIndex < 0) return null

  const query = beforeCursor.slice(atIndex + 1)
  if (/\s/.test(query)) return null
  return { start: atIndex, query }
}

export function imageMentionMatches(query: string, index: number) {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true

  const oneBasedIndex = String(index + 1)
  const label = `image${oneBasedIndex}`
  return oneBasedIndex.includes(normalized) || label.includes(normalized) || `图${oneBasedIndex}`.includes(normalized)
}

export function insertImageMention(prompt: string, start: number, cursor: number, imageIndex: number) {
  const mention = getSelectedImageMentionLabel(imageIndex)
  const visibleMention = getImageMentionLabel(imageIndex)
  const nextPrompt = `${prompt.slice(0, start)}${mention}${prompt.slice(cursor)}`
  return {
    prompt: nextPrompt,
    cursor: start + visibleMention.length,
  }
}

export function insertImageMentionAtVisibleRange(prompt: string, start: number, cursor: number, imageIndex: number) {
  return insertTextMentionAtVisibleRange(prompt, start, cursor, getImageMentionLabel(imageIndex))
}

export function insertTextMentionAtVisibleRange(prompt: string, start: number, cursor: number, text: string) {
  const promptStart = getPromptIndexFromVisibleIndex(prompt, start)
  const promptCursor = getPromptIndexFromVisibleIndex(prompt, cursor)
  const mention = getSelectedTextMentionLabel(text)
  return {
    prompt: `${prompt.slice(0, promptStart)}${mention}${prompt.slice(promptCursor)}`,
    cursor: start + text.length,
  }
}

export function remapImageMentionsForOrder(
  prompt: string,
  previousImages: InputImage[],
  nextImages: InputImage[],
  equivalentImageIds: Record<string, string> = {},
): string {
  const getNextIndex = (n: string) => {
    const previousImage = previousImages[Number(n) - 1]
    if (!previousImage) return null
    const nextImageId = equivalentImageIds[previousImage.id] ?? previousImage.id
    return nextImages.findIndex((img) => img.id === nextImageId)
  }
  return prompt
    .replace(IMAGE_COMMENT_MENTION_RE, (text, n, data) => {
      const nextIndex = getNextIndex(n)
      if (nextIndex == null) return text
      // Removing an image invalidates its comments.
      return nextIndex >= 0 ? `${MENTION_START}${text.includes('@图') ? `@图${nextIndex + 1} 评论` : `@Image${nextIndex + 1} Comments`}${MENTION_DATA_START}${data}${MENTION_END}` : ''
    })
    .replace(SELECTED_IMAGE_MENTION_RE, (text, n) => {
      const nextIndex = getNextIndex(n)
      if (nextIndex == null) return text
      if (!text.includes('@图')) return nextIndex >= 0 ? getSelectedImageMentionLabel(nextIndex) : '@RemovedImage'
      return nextIndex >= 0 ? getSelectedTextMentionLabel(`@图${nextIndex + 1}`) : '@已移除图片'
    })
}

export type PromptMentionPart =
  | { type: 'text'; text: string }
  | { type: 'mention'; text: string; imageIndex: number; mentionText?: string }
  | { type: 'mention'; text: string; mentionText: string; imageIndex?: never }

export function getPromptMentionParts(prompt: string, inputImages: InputImage[]): PromptMentionPart[] {
  const parts: PromptMentionPart[] = []
  let lastIndex = 0

  for (const match of prompt.matchAll(SELECTED_MENTION_RE)) {
    const text = match[1]
    const index = match[2] ? Number(match[2]) - 1 : null
    if (match.index == null) continue
    if (index != null && !inputImages[index]) continue

    if (match.index > lastIndex) {
      parts.push({ type: 'text', text: stripImageMentionMarkers(prompt.slice(lastIndex, match.index)) })
    }
    parts.push(index == null
      ? { type: 'mention', text, mentionText: getSelectedTextMentionLabel(text) }
      : { type: 'mention', text, imageIndex: index, ...(match[0].includes(MENTION_DATA_START) ? { mentionText: match[0] } : {}) })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < prompt.length) {
    parts.push({ type: 'text', text: stripImageMentionMarkers(prompt.slice(lastIndex)) })
  }

  return parts.length > 0 ? parts : [{ type: 'text', text: stripImageMentionMarkers(prompt) }]
}

export function replaceImageMentionsForApi(prompt: string, imageCount?: number, formatImage?: (index: number) => string): string {
  return expandImageCommentMentions(prompt).replace(SELECTED_IMAGE_MENTION_RE, (text, n) => {
    const index = Number(n) - 1
    if (imageCount != null && (index < 0 || index >= imageCount)) return stripImageMentionMarkers(text)
    return formatImage ? formatImage(index) : `[image ${n}]`
  })
}

function parseImageComments(data: string): ImageComment[] {
  try {
    const value: unknown = JSON.parse(decodeURIComponent(data))
    if (!Array.isArray(value)) return []
    // Validate each field because this data comes from a persisted prompt.
    return value.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const comment = item as Record<string, unknown>
      if (typeof comment.x !== 'number' || typeof comment.y !== 'number' || typeof comment.text !== 'string') return []
      return [{ x: Math.min(1, Math.max(0, comment.x)), y: Math.min(1, Math.max(0, comment.y)), text: comment.text }]
    })
  } catch {
    return []
  }
}

/** Show a comment chip as "@Image N comment". URI-encode the data in its hidden segment so quotes and similar characters need no further escaping. */
export function getImageCommentMention(index: number, comments: ImageComment[]) {
  const data = comments.map((comment) => ({
    x: Math.round(comment.x * 10000) / 10000,
    y: Math.round(comment.y * 10000) / 10000,
    text: comment.text.replace(/[\u2063-\u2065]/g, ''),
  }))
  return `${MENTION_START}${getImageMentionLabel(index)} Comments${MENTION_DATA_START}${encodeURIComponent(JSON.stringify(data))}${MENTION_END}`
}

export function getImageComments(prompt: string, index: number): ImageComment[] {
  for (const match of prompt.matchAll(IMAGE_COMMENT_MENTION_RE)) {
    if (Number(match[1]) - 1 === index) return parseImageComments(match[2])
  }
  return []
}

/**
 * Replace an existing image comment chip in place or remove it if the comment is empty.
 * For a new chip, replace [visibleStart, visibleEnd) at the caret, including any selected text. Append if the range is out of bounds.
 */
export function upsertImageCommentMention(prompt: string, index: number, comments: ImageComment[], visibleStart: number, visibleEnd = visibleStart) {
  let found = false
  const next = prompt.replace(IMAGE_COMMENT_MENTION_RE, (text, n) => {
    if (Number(n) - 1 !== index || found) return text
    found = true
    return comments.length ? getImageCommentMention(index, comments) : ''
  })
  if (found || !comments.length) return { prompt: next, cursor: null }
  const start = getPromptIndexFromVisibleIndex(prompt, visibleStart)
  const end = getPromptIndexFromVisibleIndex(prompt, visibleEnd)
  const mention = getImageCommentMention(index, comments)
  return {
    prompt: `${prompt.slice(0, start)}${mention}${prompt.slice(end)}`,
    // Return the visible offset after a new chip so the caller can move the caret there.
    cursor: stripImageMentionMarkers(prompt.slice(0, start) + mention).length,
  }
}

/** Expand chips to ordinary image mentions and a list of comments for requests and display. Store the original chips in tasks for reuse. */
export function expandImageCommentMentions(prompt: string) {
  // Leave a blank line between comment blocks and adjacent text or other image comments.
  const ensureBlankLine = (text: string, trailing: boolean) => {
    const newlines = (trailing ? /\n*$/ : /^\n*/).exec(text)![0].length
    return '\n'.repeat(Math.max(0, 2 - newlines))
  }
  let result = ''
  let lastIndex = 0
  let afterBlock = false
  const appendText = (text: string) => {
    // Trim inline whitespace next to each comment block before inserting blank lines.
    const trimmed = afterBlock ? text.replace(/^[ \t]+/, '') : text
    if (!trimmed) return
    if (afterBlock) result += ensureBlankLine(trimmed, false)
    afterBlock = false
    result += trimmed
  }
  for (const match of prompt.matchAll(IMAGE_COMMENT_MENTION_RE)) {
    appendText(prompt.slice(lastIndex, match.index))
    lastIndex = match.index! + match[0].length
    const comments = parseImageComments(match[2])
    if (!comments.length) continue
    const percent = (value: number) => `${Math.round(value * 100)}%`
    const lines = comments.map((comment, idx) => `${idx + 1}. (X=${percent(comment.x)}, Y=${percent(comment.y)}) ${comment.text}`)
    result = result.replace(/[ \t]+$/, '')
    if (result) result += ensureBlankLine(result, true)
    result += `${getSelectedImageMentionLabel(Number(match[1]) - 1)} notes:\n${lines.join('\n')}`
    afterBlock = true
  }
  appendText(prompt.slice(lastIndex))
  return result
}

/** Task cards and details display the prompt sent to the API, with mentions rendered as [image N] and comment chips expanded. */
export function getTaskPromptText(prompt: string, imageCount: number) {
  return stripImageMentionMarkers(replaceImageMentionsForApi(prompt, imageCount))
}
