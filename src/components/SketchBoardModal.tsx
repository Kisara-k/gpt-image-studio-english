import { useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { flushSync } from 'react-dom'
import type { SketchBoardRequest } from '../types'
import { useStore } from '../store'
import { canvasToBlob, loadImage } from '../lib/canvasImage'
import { blobToDataUrl } from '../lib/dataUrl'
import { storeImage } from '../lib/db'
import { cacheImage, ensureImageCached } from '../lib/imageCache'
import { getInputImageProfile } from '../lib/inputImageLimits'
import { supportsImageMarkup } from '../lib/imageModels'
import {
  SKETCH_FONT_FAMILY,
  SKETCH_HANDLES,
  SKETCH_LINE_HEIGHT,
  SKETCH_LONG_EDGE,
  SKETCH_MAX_STROKE,
  SKETCH_MIN_STROKE,
  SKETCH_SHAPES,
  createSketchId,
  drawEraseStroke,
  drawSketchElementWithErase,
  findTopElementAt,
  getElementBounds,
  getHandlePoint,
  getSketchCanvasSize,
  getSketchFontSize,
  getSketchStrokeWidthFromFontSize,
  getTransformBounds,
  hitTestElement,
  isLineShape,
  isSketchElementVisible,
  measureTextElement,
  moveElement,
  resizeBounds,
  snapToAngle,
  transformElement,
  type SketchBounds,
  type SketchComment,
  type SketchElement,
  type SketchEraseStroke,
  type SketchHandle,
  type SketchPathElement,
  type SketchPoint,
  type SketchShapeElement,
  type SketchShapeKind,
  type SketchTextElement,
  type SketchTool,
} from '../lib/sketch'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { useEditorViewport } from '../hooks/useEditorViewport'
import { useSketchComments } from '../hooks/useSketchComments'
import { usePreventBackgroundScroll } from '../hooks/usePreventBackgroundScroll'
import { useTooltip } from '../hooks/useTooltip'
import { TooltipButton } from './TooltipButton'
import ViewportTooltip from './ViewportTooltip'
import SketchCommentLayer from './SketchCommentLayer'
import {
  BrushCursor,
  CheckIcon,
  ClearIcon,
  EDITOR_ICON_BUTTON_CLASS,
  EditorResetViewButton,
  EditorShell,
  EditorSizeSlider,
  EditorTopBar,
  EraserIcon,
  PenIcon,
  RedoIcon,
  UndoIcon,
  getEditorToolButtonClass,
} from './editor/EditorControls'
import { CloseIcon } from './icons'

type EndpointHandle = 'start' | 'end'

interface HistoryEntry {
  elements: SketchElement[]
  comments: SketchComment[]
  markupCleared: boolean
}

type Gesture =
  | { kind: 'draw'; pointerId: number; el: SketchPathElement }
  | { kind: 'shape'; pointerId: number; el: SketchShapeElement }
  | { kind: 'erase'; pointerId: number; stroke: SketchEraseStroke }
  | { kind: 'comment'; pointerId: number; point: SketchPoint }
  | { kind: 'move'; pointerId: number; before: SketchElement[]; changed?: boolean; start: SketchPoint; targetId: string }
  | { kind: 'endpoint'; pointerId: number; before: SketchElement[]; changed?: boolean; target: SketchShapeElement; handle: EndpointHandle }
  | {
      kind: 'resize'
      pointerId: number
      before: SketchElement[]
      changed?: boolean
      target: SketchElement
      handle: SketchHandle
      from: SketchBounds
      offset: SketchPoint
    }

const PALETTE = [
  { value: '#6b7280', label: 'Gray' },
  { value: '#92400e', label: 'Brown' },
  { value: '#dc2626', label: 'Red' },
  { value: '#f97316', label: 'Orange' },
  { value: '#f59e0b', label: 'Amber' },
  { value: '#16a34a', label: 'Green' },
  { value: '#0d9488', label: 'Teal' },
  { value: '#06b6d4', label: 'Cyan' },
  { value: '#2563eb', label: 'Blue' },
  { value: '#4f46e5', label: 'Indigo' },
  { value: '#9333ea', label: 'Purple' },
  { value: '#db2777', label: 'Pink' },
]
const MAX_HISTORY = 100
const HANDLE_CURSORS: Record<SketchHandle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
}
const SHAPE_LABELS: Record<SketchShapeKind, string> = {
  line: 'Line',
  arrow: 'Arrow',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  diamond: 'Diamond',
  star: 'Star',
  heart: 'Heart',
}

function ShapeIcon({ shape }: { shape: SketchShapeKind }) {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      {shape === 'line' && <path d="M5 19 19 5" />}
      {shape === 'arrow' && <path d="M5 19 19 5M10 5h9v9" />}
      {shape === 'rect' && <rect x="4" y="4" width="16" height="16" rx="1.5" />}
      {shape === 'ellipse' && <circle cx="12" cy="12" r="8" />}
      {shape === 'triangle' && <path d="M12 4.5 20 19H4z" />}
      {shape === 'diamond' && <path d="m12 3 9 9-9 9-9-9z" />}
      {shape === 'star' && <path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6l-5.4 2.9 1.2-6-4.5-4.2 6.1-.7z" />}
      {shape === 'heart' && <path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" />}
    </svg>
  )
}

export default function SketchBoardModal() {
  const board = useStore((s) => s.sketchBoard)
  if (!board) return null
  return <SketchBoardEditor baseImageSrc={board.baseImageSrc} replaceImageId={board.replaceImageId} />
}

function SketchBoardEditor({ baseImageSrc, replaceImageId }: SketchBoardRequest) {
  const setSketchBoard = useStore((s) => s.setSketchBoard)
  const setConfirmDialog = useStore((s) => s.setConfirmDialog)
  const showToast = useStore((s) => s.showToast)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const swatchesRef = useRef<HTMLDivElement>(null)
  const shapeMenuRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  // Keep both strokes and comments in the undo history for this editor session.
  const undoRef = useRef<HistoryEntry[]>([])
  const redoRef = useRef<HistoryEntry[]>([])
  const editingRef = useRef<SketchTextElement | null>(null)
  const widthBeforeRef = useRef<SketchElement[] | null>(null)
  const colorBeforeRef = useRef<SketchElement[] | null>(null)
  const colorInputRef = useRef<HTMLInputElement>(null)
  // Offscreen layers hold strokes, a per-element erase buffer, and a probe for remaining pixels. Never erase the base image.
  const [inkCanvas] = useState(() => document.createElement('canvas'))
  const [scratchCanvas] = useState(() => document.createElement('canvas'))
  const [probeCanvas] = useState(() => document.createElement('canvas'))
  // Measuring text does not depend on a canvas size. Reuse the temporary context.
  const measureCtx = scratchCanvas.getContext('2d')!

  // Capture the current color mode on open so a saved sketch matches the preview.
  const [isDark] = useState(() => document.documentElement.classList.contains('dark'))
  const inkColor = isDark ? '#ffffff' : '#18181b'
  const paperColor = isDark ? '#232326' : '#ffffff'

  const [docSize, setDocSize] = useState(() => baseImageSrc ? null : getSketchCanvasSize(useStore.getState().params.size))
  const [baseImage, setBaseImage] = useState<HTMLImageElement | null>(null)
  // Display existing annotations over the base image and merge new strokes into the saved annotation layer.
  const [existingMarkupId] = useState(() => replaceImageId ? useStore.getState().inputImages.find((img) => img.id === replaceImageId)?.markupImageId : undefined)
  const [markupImage, setMarkupImage] = useState<HTMLImageElement | null>(null)
  const [markupCleared, setMarkupCleared] = useState(false)
  const hasVisibleMarkup = Boolean(markupImage) && !markupCleared
  const [elements, setElements] = useState<SketchElement[]>([])
  const [draft, setDraft] = useState<SketchElement | null>(null)
  const [liveErase, setLiveErase] = useState<SketchEraseStroke | null>(null)
  const [, setHistoryVersion] = useState(0)
  const [tool, setTool] = useState<SketchTool>('pen')
  const [shape, setShape] = useState<SketchShapeKind>('rect')
  const [color, setColor] = useState(inkColor)
  // Keep the last custom color available after selecting a preset color.
  const [customColor, setCustomColor] = useState<string | null>(null)
  const [strokeWidth, setStrokeWidth] = useState(12)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState<SketchTextElement | null>(null)
  const [showShapeMenu, setShowShapeMenu] = useState(false)
  const [hoverPoint, setHoverPoint] = useState<SketchPoint | null>(null)
  const [hoverCursor, setHoverCursor] = useState('default')
  const [isAdjustingWidth, setIsAdjustingWidth] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const {
    comments,
    activeCommentId,
    commentData,
    commentsChanged,
    updateComment,
    createComment,
    finishComment,
    openComment,
    removeComment,
    moveComment,
    finishMove,
    restoreComments,
    saveComments,
  } = useSketchComments(replaceImageId, (before) => pushHistory(elements, before))

  const viewport = useEditorViewport(frameRef, viewRef, Boolean(docSize))
  const customColorTooltip = useTooltip()
  editingRef.current = editingText
  // Ratio of layout pixels to document pixels before zoom.
  const cssScale = docSize ? viewport.frameWidth / docSize.width : 0
  // Ratio of screen pixels to document pixels after zoom.
  const viewScale = cssScale * viewport.transform.scale
  const isReady = Boolean(docSize)
  const selected = elements.find((el) => el.id === selectedId) ?? null
  const canUndo = undoRef.current.length > 0 && !isSaving
  const canRedo = redoRef.current.length > 0 && !isSaving
  const canConfirm = elements.length > 0 || commentsChanged || markupCleared || (Boolean(baseImage) && !replaceImageId)

  const closeNow = () => setSketchBoard(null)

  const close = () => {
    if (isSaving) return
    if (editingRef.current) {
      textareaRef.current?.blur()
      return
    }
    if (activeCommentId) {
      finishComment()
      return
    }
    if (showShapeMenu) {
      setShowShapeMenu(false)
      return
    }
    if (elements.length === 0 && !commentsChanged && !markupCleared) {
      closeNow()
      return
    }
    setConfirmDialog({
      title: 'Close sketch board',
      message: 'Discard the unsaved sketch?',
      confirmText: 'Discard',
      tone: 'danger',
      action: closeNow,
    })
  }
  useCloseOnEscape(true, close)
  usePreventBackgroundScroll(true, swatchesRef)

  useEffect(() => {
    if (!baseImageSrc) return
    let cancelled = false
    loadImage(baseImageSrc)
      .then((image) => {
        if (cancelled) return
        const scale = SKETCH_LONG_EDGE / Math.max(image.naturalWidth, image.naturalHeight)
        setBaseImage(image)
        setDocSize({ width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale) })
      })
      .catch((err) => {
        if (cancelled) return
        showToast(`Could not load the base image: ${err instanceof Error ? err.message : String(err)}`, 'error')
        setSketchBoard(null)
      })
    return () => {
      cancelled = true
    }
  }, [baseImageSrc, setSketchBoard, showToast])

  useEffect(() => {
    if (!existingMarkupId) return
    let cancelled = false
    ensureImageCached(existingMarkupId)
      .then((dataUrl) => dataUrl ? loadImage(dataUrl) : null)
      .then((image) => {
        if (!cancelled) setMarkupImage(image)
      })
      .catch((err) => console.warn('Could not load the annotation layer', err))
    return () => {
      cancelled = true
    }
  }, [existingMarkupId])

  useEffect(() => {
    if (!showShapeMenu) return
    const closeMenu = (event: PointerEvent) => {
      if (shapeMenuRef.current?.contains(event.target as Node)) return
      setShowShapeMenu(false)
    }
    document.addEventListener('pointerdown', closeMenu, true)
    return () => document.removeEventListener('pointerdown', closeMenu, true)
  }, [showShapeMenu])

  /** Draw strokes into the transparent stroke layer. */
  function renderInk(items: SketchElement[], erase?: SketchEraseStroke | null) {
    const size = docSize!
    if (inkCanvas.width !== size.width || inkCanvas.height !== size.height) {
      inkCanvas.width = size.width
      inkCanvas.height = size.height
    }
    const inkCtx = inkCanvas.getContext('2d')!
    inkCtx.clearRect(0, 0, size.width, size.height)
    for (const el of items) drawSketchElementWithErase(inkCtx, el, scratchCanvas)
    if (erase) drawEraseStroke(inkCtx, erase)
  }

  function drawScene(ctx: CanvasRenderingContext2D, items: SketchElement[], erase?: SketchEraseStroke | null, markup = markupImage) {
    const size = docSize!
    renderInk(items, erase)
    ctx.clearRect(0, 0, size.width, size.height)
    ctx.fillStyle = paperColor
    ctx.fillRect(0, 0, size.width, size.height)
    if (baseImage) ctx.drawImage(baseImage, 0, 0, size.width, size.height)
    if (markup && !markupCleared) ctx.drawImage(markup, 0, 0, size.width, size.height)
    ctx.drawImage(inkCanvas, 0, 0)
  }

  function getSelectionBox(el: SketchElement) {
    const b = getElementBounds(el, measureCtx)
    const pad = 6 / viewScale
    return { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 }
  }

  /** Lines and arrows have two endpoints. Other shapes use eight bounding-box handles. */
  function getHandleAt(el: SketchElement, point: SketchPoint): SketchHandle | EndpointHandle | null {
    const reach = 10 / viewScale
    const near = (p: SketchPoint) => Math.abs(p.x - point.x) <= reach && Math.abs(p.y - point.y) <= reach
    if (isLineShape(el)) return near(el.end) ? 'end' : near(el.start) ? 'start' : null
    const box = getSelectionBox(el)
    return SKETCH_HANDLES.find((handle) => near(getHandlePoint(box, handle))) ?? null
  }

  useEffect(() => {
    if (!docSize) return
    const ctx = canvasRef.current!.getContext('2d')!
    const visible = elements.filter((el) => el.id !== editingText?.id)
    drawScene(ctx, draft ? [...visible, draft] : visible, liveErase)
  }, [elements, draft, liveErase, editingText, baseImage, markupImage, markupCleared, docSize])

  // Draw selection outlines in a separate layer so zoom needs to redraw only that layer.
  useEffect(() => {
    if (!docSize) return
    const ctx = overlayRef.current!.getContext('2d')!
    ctx.clearRect(0, 0, docSize.width, docSize.height)
    if (!selected || editingText) return

    const unit = 1 / viewScale
    const size = 9 * unit
    ctx.save()
    ctx.strokeStyle = '#3b82f6'
    ctx.fillStyle = '#ffffff'
    ctx.lineWidth = 1.5 * unit
    if (isLineShape(selected)) {
      for (const p of [selected.start, selected.end]) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, size / 1.6, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      ctx.restore()
      return
    }
    const box = getSelectionBox(selected)
    ctx.setLineDash([6 * unit, 4 * unit])
    ctx.strokeRect(box.x, box.y, box.width, box.height)
    ctx.setLineDash([])
    for (const handle of SKETCH_HANDLES) {
      const p = getHandlePoint(box, handle)
      ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size)
      ctx.strokeRect(p.x - size / 2, p.y - size / 2, size, size)
    }
    ctx.restore()
  }, [selected, editingText, viewScale, docSize])

  function syncHistory() {
    setHistoryVersion((v) => v + 1)
  }

  function pushHistory(before: SketchElement[], beforeComments = comments) {
    undoRef.current.push({ elements: before, comments: beforeComments, markupCleared })
    if (undoRef.current.length > MAX_HISTORY) undoRef.current.shift()
    redoRef.current = []
    syncHistory()
  }

  function commit(next: SketchElement[]) {
    pushHistory(elements)
    setElements(next)
  }

  function undo() {
    commitCustomColor()
    const previous = undoRef.current.pop()
    if (!previous) return
    redoRef.current.push({ elements, comments, markupCleared })
    setElements(previous.elements)
    restoreComments(previous.comments)
    setMarkupCleared(previous.markupCleared)
    setSelectedId(null)
    syncHistory()
  }

  function redo() {
    commitCustomColor()
    const next = redoRef.current.pop()
    if (!next) return
    undoRef.current.push({ elements, comments, markupCleared })
    setElements(next.elements)
    restoreComments(next.comments)
    setMarkupCleared(next.markupCleared)
    setSelectedId(null)
    syncHistory()
  }

  function clearAll() {
    if (elements.length === 0 && !hasVisibleMarkup) return
    commit([])
    if (markupImage) setMarkupCleared(true)
    setSelectedId(null)
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // While editing text, leave shortcuts to the input. A closed color picker may retain focus and should still allow undo.
      if (event.target instanceof Element && event.target.closest('input:not([type="color"]), textarea, [contenteditable="true"]')) return
      // Ignore shortcuts during width adjustment so its pre-adjustment snapshot enters history in order when the gesture ends.
      if (isSaving || widthBeforeRef.current || useStore.getState().confirmDialog) return
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (mod && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && key === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault()
        commit(elements.filter((el) => el.id !== selectedId))
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [elements, comments, selectedId, isSaving])

  function toDocPoint(event: { clientX: number; clientY: number }): SketchPoint {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * docSize!.width,
      y: ((event.clientY - rect.top) / rect.height) * docSize!.height,
    }
  }

  function selectElement(el: SketchElement | null) {
    setSelectedId(el?.id ?? null)
    if (!el) return
    setColor(el.color)
    if (el.color !== inkColor && !PALETTE.some((item) => item.value === el.color)) setCustomColor(el.color)
    setStrokeWidth(el.type === 'text' ? getSketchStrokeWidthFromFontSize(el.fontSize) : el.width)
  }

  function startEditing(el: SketchTextElement) {
    setSelectedId(null)
    flushSync(() => setEditingText(el))
    const textarea = textareaRef.current
    if (!textarea) return
    // Focus synchronously within the user gesture to open the mobile keyboard.
    textarea.focus()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  }

  function commitText() {
    const editing = editingRef.current
    if (!editing) return
    editingRef.current = null
    setEditingText(null)

    const text = editing.text.replace(/\s+$/, '')
    const existing = elements.find((el) => el.id === editing.id)
    if (!text.trim()) {
      if (existing) commit(elements.filter((el) => el.id !== editing.id))
      return
    }
    const next = { ...editing, text }
    if (!existing) {
      commit([...elements, next])
      return
    }
    // Compare font size and color too, since editing can leave the text itself unchanged.
    if (existing.type === 'text' && existing.text === text && existing.fontSize === next.fontSize && existing.color === next.color) return
    commit(elements.map((el) => el.id === next.id ? next : el))
  }

  /** Cancel the active one-finger gesture when a pinch starts. */
  function cancelGesture() {
    const gesture = gestureRef.current
    gestureRef.current = null
    setDraft(null)
    setLiveErase(null)
    if (gesture && 'before' in gesture) setElements(gesture.before)
  }

  /** Apply erasing strokes to all affected elements and discard elements with no pixels left. */
  function applyErase(stroke: SketchEraseStroke) {
    let changed = false
    const next: SketchElement[] = []
    for (const el of elements) {
      const touched = stroke.points.some((p) => hitTestElement(el, p, stroke.width / 2, measureCtx, 'erase'))
      if (!touched) {
        next.push(el)
        continue
      }
      changed = true
      const erased = { ...el, erase: [...(el.erase ?? []), stroke] }
      if (isSketchElementVisible(erased, probeCanvas)) next.push(erased)
    }
    if (changed) commit(next)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!docSize || isSaving || (event.pointerType !== 'touch' && event.button !== 0)) return
    if (event.target === textareaRef.current) return
    if (editingRef.current) {
      textareaRef.current?.blur()
      return
    }

    event.currentTarget.setPointerCapture(event.pointerId)
    const viewportGesture = viewport.pointerDown(event)
    if (viewportGesture === 'pan') return
    if (viewportGesture === 'pinch') {
      cancelGesture()
      return
    }
    if (viewport.isPinching() || gestureRef.current) return
    // With a comment editor open, a canvas tap only closes it. Handle this explicitly because focus does not leave the editor.
    if (activeCommentId) {
      finishComment()
      return
    }

    setShowShapeMenu(false)
    const point = toDocPoint(event)
    const pointerId = event.pointerId
    const tolerance = 6 / viewScale

    if (tool === 'text') {
      if (point.x < 0 || point.y < 0 || point.x > docSize.width || point.y > docSize.height) return
      const hit = findTopElementAt(elements.filter((el) => el.type === 'text'), point, tolerance, measureCtx)
      // Set the controls to the existing text's size and color so later adjustments apply to that element.
      if (hit?.type === 'text') {
        selectElement(hit)
        startEditing(hit)
        return
      }
      const fontSize = getSketchFontSize(strokeWidth)
      startEditing({
        id: createSketchId(),
        type: 'text',
        color,
        width: strokeWidth,
        x: point.x,
        y: point.y - (fontSize * SKETCH_LINE_HEIGHT) / 2,
        text: '',
        fontSize,
      })
      return
    }
    if (tool === 'comment') {
      if (point.x < 0 || point.y < 0 || point.x > docSize.width || point.y > docSize.height) return
      // Create comments on release so a gesture canceled by a pinch cannot add one.
      gestureRef.current = { kind: 'comment', pointerId, point }
      return
    }
    if (tool === 'pen') {
      const el: SketchPathElement = { id: createSketchId(), type: 'path', color, width: strokeWidth, points: [point] }
      gestureRef.current = { kind: 'draw', pointerId, el }
      setDraft(el)
      return
    }
    if (tool === 'shape') {
      const el: SketchShapeElement = { id: createSketchId(), type: 'shape', shape, color, width: strokeWidth, start: point, end: point }
      gestureRef.current = { kind: 'shape', pointerId, el }
      setDraft(el)
      return
    }
    if (tool === 'eraser') {
      const stroke = { width: strokeWidth, points: [point] }
      gestureRef.current = { kind: 'erase', pointerId, stroke }
      setLiveErase(stroke)
      return
    }

    const handle = selected ? getHandleAt(selected, point) : null
    if (selected && handle) {
      if (handle === 'start' || handle === 'end') {
        if (isLineShape(selected)) gestureRef.current = { kind: 'endpoint', pointerId, before: elements, target: selected, handle }
        return
      }
      const box = getSelectionBox(selected)
      const from = getTransformBounds(selected, measureCtx)
      const boxHandle = getHandlePoint(box, handle)
      const fromHandle = getHandlePoint(from, handle)
      gestureRef.current = {
        kind: 'resize',
        pointerId,
        before: elements,
        target: selected,
        handle,
        from,
        offset: { x: boxHandle.x - fromHandle.x, y: boxHandle.y - fromHandle.y },
      }
      return
    }

    const hit = findTopElementAt(elements, point, tolerance, measureCtx)
    selectElement(hit)
    if (hit) gestureRef.current = { kind: 'move', pointerId, before: elements, start: point, targetId: hit.id }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!docSize || viewport.pointerMove(event)) return
    const point = toDocPoint(event)
    if (event.pointerType !== 'touch') setHoverPoint(point)

    const gesture = gestureRef.current
    if (!gesture) {
      if (tool !== 'select') return
      const handle = selected ? getHandleAt(selected, point) : null
      const handleCursor = handle === 'start' || handle === 'end' ? 'crosshair' : handle ? HANDLE_CURSORS[handle] : null
      setHoverCursor(handleCursor ?? (findTopElementAt(elements, point, 6 / viewScale, measureCtx) ? 'move' : 'default'))
      return
    }
    if (gesture.pointerId !== event.pointerId) return

    // Keep an active stroke in the gesture object so fast release cannot read outdated render state.
    if (gesture.kind === 'draw') {
      const last = gesture.el.points[gesture.el.points.length - 1]
      if (Math.hypot(point.x - last.x, point.y - last.y) < 1) return
      gesture.el = { ...gesture.el, points: [...gesture.el.points, point] }
      setDraft(gesture.el)
      return
    }
    if (gesture.kind === 'erase') {
      // Interpolate by brush width so fast movement erases the strokes it crosses.
      const points = gesture.stroke.points
      const last = points[points.length - 1]
      const steps = Math.ceil(Math.hypot(point.x - last.x, point.y - last.y) / Math.max(1, gesture.stroke.width / 3))
      const added = Array.from({ length: steps }, (_, i) => ({
        x: last.x + ((point.x - last.x) * (i + 1)) / steps,
        y: last.y + ((point.y - last.y) * (i + 1)) / steps,
      }))
      gesture.stroke = { ...gesture.stroke, points: [...points, ...added] }
      setLiveErase(gesture.stroke)
      return
    }
    if (gesture.kind === 'shape') {
      const d = gesture.el
      const dx = point.x - d.start.x
      const dy = point.y - d.start.y
      const side = Math.max(Math.abs(dx), Math.abs(dy))
      const end = !event.shiftKey
        ? point
        : d.shape === 'line' || d.shape === 'arrow'
        ? snapToAngle(d.start, point)
        : { x: d.start.x + Math.sign(dx || 1) * side, y: d.start.y + Math.sign(dy || 1) * side }
      gesture.el = { ...d, end }
      setDraft(gesture.el)
      return
    }
    if (gesture.kind === 'comment') return
    gesture.changed = true
    if (gesture.kind === 'move') {
      const dx = point.x - gesture.start.x
      const dy = point.y - gesture.start.y
      setElements(gesture.before.map((el) => el.id === gesture.targetId ? moveElement(el, dx, dy) : el))
      return
    }
    if (gesture.kind === 'endpoint') {
      const target = gesture.target
      const anchor = gesture.handle === 'start' ? target.end : target.start
      const next = event.shiftKey ? snapToAngle(anchor, point) : point
      const updated = gesture.handle === 'start' ? { ...target, start: next } : { ...target, end: next }
      setElements(gesture.before.map((el) => el.id === target.id ? updated : el))
      return
    }

    // With Shift held, use equal width and height for closed shapes. Preserve the ratio of freehand strokes.
    const target = gesture.target
    const aspect = !event.shiftKey || target.type === 'text'
      ? undefined
      : target.type === 'shape' ? 1 : gesture.from.width / gesture.from.height
    const to = resizeBounds(gesture.from, gesture.handle, { x: point.x - gesture.offset.x, y: point.y - gesture.offset.y }, 8, aspect)
    setElements(gesture.before.map((el) => el.id === target.id ? transformElement(target, gesture.from, to, gesture.handle) : el))
  }

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    viewport.pointerUp(event)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    gestureRef.current = null

    if (gesture.kind === 'comment') {
      if (event.type !== 'pointerup') return
      // Render the input synchronously so it can receive focus within the gesture that opens the mobile keyboard.
      flushSync(() => createComment(gesture.point.x / docSize!.width, gesture.point.y / docSize!.height))
      return
    }
    if (gesture.kind === 'draw') {
      commit([...elements, gesture.el])
      setDraft(null)
      return
    }
    if (gesture.kind === 'erase') {
      applyErase(gesture.stroke)
      setLiveErase(null)
      return
    }
    if (gesture.kind === 'shape') {
      setDraft(null)
      const el = gesture.el
      // Ignore tiny shapes as accidental taps.
      if (Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) < 4 / viewScale) return
      commit([...elements, el])
      setTool('select')
      setSelectedId(el.id)
      return
    }
    if (gesture.changed) pushHistory(gesture.before)
  }

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!docSize || tool !== 'select') return
    const hit = findTopElementAt(elements, toDocPoint(event), 6 / viewScale, measureCtx)
    if (hit?.type === 'text') startEditing(hit)
  }

  // Preview picker changes while dragging. Commit one undo entry on the native change event.
  const previewCustomColor = (next: string) => {
    setCustomColor(next)
    setColor(next)
    const editing = editingRef.current
    if (editing) {
      setEditingText({ ...editing, color: next })
      return
    }
    if (!selected) return
    if (!colorBeforeRef.current) colorBeforeRef.current = elements
    setElements((items) => items.map((el) => el.id === selected.id ? { ...el, color: next } : el))
  }

  const commitCustomColor = () => {
    const before = colorBeforeRef.current
    colorBeforeRef.current = null
    if (before) pushHistory(before)
  }

  // Register the listener once and call the latest commitCustomColor through a ref so the undo snapshot has current comments.
  const commitCustomColorRef = useRef(commitCustomColor)
  commitCustomColorRef.current = commitCustomColor
  useEffect(() => {
    const input = colorInputRef.current!
    const handleChange = () => commitCustomColorRef.current()
    input.addEventListener('change', handleChange)
    return () => input.removeEventListener('change', handleChange)
  }, [])

  const applyColor = (next: string) => {
    setColor(next)
    // Apply color to text being entered and save it in history when the text is committed.
    const editing = editingRef.current
    if (editing) {
      setEditingText({ ...editing, color: next })
      return
    }
    if (selected && selected.color !== next) {
      commit(elements.map((el) => el.id === selected.id ? { ...el, color: next } : el))
    }
  }

  // During adjustment, preview changes only. onAdjustEnd records one history entry after pointer or key release.
  const applyStrokeWidth = (next: number) => {
    if (next === strokeWidth) return
    setStrokeWidth(next)
    // Apply font size to the text being entered and save it in history when the text is committed.
    const editing = editingRef.current
    if (editing) {
      setEditingText({ ...editing, width: next, fontSize: getSketchFontSize(next) })
      return
    }
    if (!selected) return
    setElements((items) => items.map((el) => {
      if (el.id !== selected.id) return el
      return el.type === 'text' ? { ...el, width: next, fontSize: getSketchFontSize(next) } : { ...el, width: next }
    }))
  }

  const selectTool = (next: SketchTool) => {
    if (editingRef.current) textareaRef.current?.blur()
    setTool(next)
    setShowShapeMenu(false)
    if (next !== 'select') setSelectedId(null)
  }

  const handleConfirm = async () => {
    if (!docSize || !canConfirm || isSaving) return
    const state = useStore.getState()
    const replaceIdx = replaceImageId ? state.inputImages.findIndex((img) => img.id === replaceImageId) : -1

    if (replaceIdx >= 0 && elements.length === 0 && !markupCleared) {
      saveComments(replaceIdx)
      showToast('Comment updated', 'success')
      closeNow()
      return
    }

    // Save a transparent layer when the API supports separate annotations. Otherwise save the composite.
    const keepMarkup = state.appMode === 'gallery' && supportsImageMarkup(getInputImageProfile(state)) && !state.maskDraft
    if (replaceIdx >= 0 && baseImage && replaceImageId && keepMarkup) {
      try {
        setIsSaving(true)
        // Read the old annotation from image storage during save in case it is still loading in the editor.
        const existingMarkup = existingMarkupId && !markupCleared
          ? markupImage ?? await ensureImageCached(existingMarkupId).then((dataUrl) => dataUrl ? loadImage(dataUrl) : null)
          : null
        let markupImageId: string | undefined
        if (elements.length > 0 || existingMarkup) {
          const canvas = document.createElement('canvas')
          canvas.width = baseImage.naturalWidth
          canvas.height = baseImage.naturalHeight
          const ctx = canvas.getContext('2d')!
          if (existingMarkup) ctx.drawImage(existingMarkup, 0, 0, canvas.width, canvas.height)
          renderInk(elements)
          ctx.drawImage(inkCanvas, 0, 0, canvas.width, canvas.height)
          const dataUrl = await blobToDataUrl(await canvasToBlob(canvas, 'image/png'))
          markupImageId = await storeImage(dataUrl, 'mask')
          cacheImage(markupImageId, dataUrl)
        }
        useStore.getState().setInputImageMarkup(replaceImageId, markupImageId)
        if (commentsChanged) saveComments(replaceIdx)
        showToast(markupImageId ? 'Annotations saved. The original image was kept' : 'Annotations cleared', 'success')
        closeNow()
      } catch (err) {
        console.error(err)
        showToast(`Could not save annotations: ${err instanceof Error ? err.message : String(err)}`, 'error')
        setIsSaving(false)
      }
      return
    }

    try {
      setIsSaving(true)
      const canvas = document.createElement('canvas')
      canvas.width = baseImage?.naturalWidth ?? docSize.width
      canvas.height = baseImage?.naturalHeight ?? docSize.height
      const existingMarkup = existingMarkupId && !markupCleared
        ? markupImage ?? await ensureImageCached(existingMarkupId).then((dataUrl) => dataUrl ? loadImage(dataUrl) : null)
        : null
      const ctx = canvas.getContext('2d')!
      if (baseImage) {
        ctx.drawImage(baseImage, 0, 0)
        if (existingMarkup) ctx.drawImage(existingMarkup, 0, 0, canvas.width, canvas.height)
        renderInk(elements)
        ctx.drawImage(inkCanvas, 0, 0, canvas.width, canvas.height)
      } else {
        drawScene(ctx, elements, undefined, existingMarkup)
      }
      const dataUrl = await blobToDataUrl(await canvasToBlob(canvas, 'image/png'))
      const id = await storeImage(dataUrl, 'upload')
      cacheImage(id, dataUrl)
      // Deduplicate by content hash. If the export matches another reference, merge comments into that reference.
      const existingIdx = useStore.getState().inputImages.findIndex((img) => img.id === id)
      if (existingIdx >= 0 && existingIdx !== replaceIdx) {
        if (commentData.length) saveComments(existingIdx, true)
        showToast(commentData.length ? `Duplicate reference image. Comments were merged into image ${existingIdx + 1}` : 'This image is already in your references', 'info')
        closeNow()
        return
      }
      if (replaceIdx >= 0) {
        if (id === replaceImageId) {
          useStore.getState().setInputImageMarkup(id, undefined)
        } else {
          useStore.getState().replaceInputImage(replaceIdx, { id, dataUrl })
        }
        showToast('Reference image updated', 'success')
      } else {
        useStore.getState().addInputImage({ id, dataUrl })
        showToast('Sketch added to reference images', 'success')
      }
      if (commentsChanged) saveComments(useStore.getState().inputImages.findIndex((img) => img.id === id))
      closeNow()
    } catch (err) {
      console.error(err)
      showToast(`Could not save the sketch: ${err instanceof Error ? err.message : String(err)}`, 'error')
      setIsSaving(false)
    }
  }

  // Preview the brush or eraser at the visible center when changing width with the pointer off the canvas.
  const showsBrush = tool === 'pen' || tool === 'eraser' || tool === 'shape'
  const brushRingPoint = !showsBrush || !docSize || viewport.isAltPressed
    ? null
    : isAdjustingWidth
    ? hoverPoint ?? viewport.getVisibleCenter(cssScale)
    : tool === 'shape' ? null : hoverPoint
  const canvasCursor = viewport.isPanning
    ? 'grabbing'
    : viewport.isAltPressed
    ? 'grab'
    : tool === 'select'
    ? hoverCursor
    : tool === 'text'
    ? 'text'
    : brushRingPoint ? 'none' : 'crosshair'

  const editingSize = editingText ? measureTextElement(measureCtx, editingText) : null
  // Convert the padded visible viewport to canvas coordinates and exclude the width slider on the left.
  const getCommentEditorBounds = () => {
    const view = viewRef.current!
    const viewRect = view.getBoundingClientRect()
    const frameRect = frameRef.current!.getBoundingClientRect()
    const style = getComputedStyle(view)
    return {
      left: viewRect.left + parseFloat(style.paddingLeft) - frameRect.left,
      right: viewRect.right - parseFloat(style.paddingRight) - frameRect.left,
      top: viewRect.top - frameRect.top,
      bottom: viewRect.bottom - frameRect.top,
    }
  }
  const swatchClass = (active: boolean) => `h-7 w-7 flex-none rounded-full transition-transform hover:scale-110 ${
    active ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-white dark:ring-offset-gray-900' : 'ring-1 ring-inset ring-black/10 dark:ring-white/15'
  }`

  return (
    <EditorShell onBackdropClick={close}>
      <EditorTopBar
        left={
          <TooltipButton tooltip="Close" className={EDITOR_ICON_BUTTON_CLASS} disabled={isSaving} onClick={close}>
            <CloseIcon className="h-5 w-5" />
          </TooltipButton>
        }
        center={
          <>
            <TooltipButton tooltip="With" className={getEditorToolButtonClass(tool === 'select')} disabled={!isReady} onClick={() => selectTool('select')}>
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 4.5 19 11l-6.2 1.8L10 19z" />
              </svg>
            </TooltipButton>
            <TooltipButton tooltip="Brush" className={getEditorToolButtonClass(tool === 'pen')} disabled={!isReady} onClick={() => selectTool('pen')}>
              <PenIcon />
            </TooltipButton>
            <TooltipButton tooltip="Text" className={getEditorToolButtonClass(tool === 'text')} disabled={!isReady} onClick={() => selectTool('text')}>
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6" />
              </svg>
            </TooltipButton>
            <div ref={shapeMenuRef} className="relative inline-flex">
              <TooltipButton
                tooltip={`Shape: ${SHAPE_LABELS[shape]}`}
                className={getEditorToolButtonClass(tool === 'shape')}
                disabled={!isReady}
                onClick={() => {
                  if (editingRef.current) textareaRef.current?.blur()
                  setShowShapeMenu((v) => !v)
                }}
              >
                {tool === 'shape' ? <ShapeIcon shape={shape} /> : (
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8.3 10a.7.7 0 0 1-.63-1.08L11.4 3a.7.7 0 0 1 1.2-.04L16.3 8.9a.7.7 0 0 1-.57 1.1z" />
                    <rect x="3" y="14" width="7" height="7" rx="1" />
                    <circle cx="17.5" cy="17.5" r="3.5" />
                  </svg>
                )}
              </TooltipButton>
              {showShapeMenu && (
                <div className="absolute left-1/2 top-full z-30 mt-2 grid w-max -translate-x-1/2 grid-cols-4 gap-1 rounded-2xl border border-gray-200/80 bg-white/95 p-1.5 shadow-xl backdrop-blur-md animate-fade-in dark:border-white/[0.08] dark:bg-gray-800/95">
                  {SKETCH_SHAPES.map((item) => (
                    <TooltipButton
                      key={item}
                      tooltip={SHAPE_LABELS[item]}
                      className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                        tool === 'shape' && shape === item
                          ? 'bg-blue-50 text-blue-500 dark:bg-blue-500/15 dark:text-blue-400'
                          : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/[0.08]'
                      }`}
                      onClick={() => {
                        setShape(item)
                        selectTool('shape')
                      }}
                    >
                      <ShapeIcon shape={item} />
                    </TooltipButton>
                  ))}
                </div>
              )}
            </div>
            <TooltipButton tooltip="Eraser" className={getEditorToolButtonClass(tool === 'eraser')} disabled={!isReady} onClick={() => selectTool('eraser')}>
              <EraserIcon />
            </TooltipButton>
            <TooltipButton tooltip="Comment" className={getEditorToolButtonClass(tool === 'comment')} disabled={!isReady} onClick={() => selectTool('comment')}>
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M5.5 5h13A1.5 1.5 0 0 1 20 6.5v8.5a1.5 1.5 0 0 1-1.5 1.5H12l-4.5 3.5v-3.5h-2A1.5 1.5 0 0 1 4 15V6.5A1.5 1.5 0 0 1 5.5 5zM8.5 9.5h7M8.5 12.5h4" />
              </svg>
            </TooltipButton>
          </>
        }
        right={
          <>
            <TooltipButton tooltip="Undo" className={EDITOR_ICON_BUTTON_CLASS} disabled={!canUndo} onClick={undo}>
              <UndoIcon />
            </TooltipButton>
            <TooltipButton tooltip="Redo" className={EDITOR_ICON_BUTTON_CLASS} disabled={!canRedo} onClick={redo}>
              <RedoIcon />
            </TooltipButton>
            <TooltipButton tooltip="Clear canvas" wrapperClassName="relative hidden sm:inline-flex" className={EDITOR_ICON_BUTTON_CLASS} disabled={(elements.length === 0 && !hasVisibleMarkup) || isSaving} onClick={clearAll}>
              <ClearIcon />
            </TooltipButton>
          </>
        }
      />

      {/* Let the canvas fill the zoom viewport when enlarged. */}
      <div className="relative min-h-0 flex-1 bg-gray-100/70 dark:bg-black/25">
        <div
          ref={viewRef}
          className="absolute inset-0 flex touch-none select-none items-center justify-center overflow-hidden py-4 pl-16 pr-4 sm:px-20 sm:py-6"
          style={{ containerType: 'size', cursor: canvasCursor }}
          onMouseDown={(e) => {
            // Keep text or comment focus when clicking the canvas.
            if (!(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) e.preventDefault()
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishGesture}
          onPointerCancel={finishGesture}
          onLostPointerCapture={finishGesture}
          onPointerLeave={() => setHoverPoint(null)}
          onDoubleClick={handleDoubleClick}
        >
          {docSize && (
            <div
              ref={frameRef}
              className="relative max-h-full max-w-full"
              style={{
                aspectRatio: `${docSize.width} / ${docSize.height}`,
                width: `min(100%, 100cqh * ${docSize.width / docSize.height})`,
              }}
            >
              <div
                className="absolute inset-0 will-change-transform"
                style={{
                  transform: `matrix(${viewport.transform.scale}, 0, 0, ${viewport.transform.scale}, ${viewport.transform.x}, ${viewport.transform.y})`,
                  transformOrigin: '0 0',
                }}
              >
                <div className="absolute inset-0 overflow-hidden rounded-lg shadow-sm ring-1 ring-black/5 dark:ring-white/10" style={{ background: paperColor }}>
                  <canvas
                    ref={canvasRef}
                    width={docSize.width}
                    height={docSize.height}
                    className="absolute inset-0 h-full w-full"
                  />
                  <canvas
                    ref={overlayRef}
                    width={docSize.width}
                    height={docSize.height}
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  />
                </div>
                {editingText && (
                  <textarea
                    ref={textareaRef}
                    value={editingText.text}
                    onChange={(e) => setEditingText({ ...editingText, text: e.target.value })}
                    onBlur={commitText}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.blur()
                    }}
                    spellCheck={false}
                    wrap="off"
                    className="absolute resize-none overflow-hidden whitespace-pre border-0 bg-transparent p-0 outline-dashed outline-[1.5px] outline-offset-[6px] outline-blue-500"
                    style={{
                      left: editingText.x * cssScale,
                      top: editingText.y * cssScale,
                      width: ((editingSize?.width ?? 0) + editingText.fontSize) * cssScale,
                      height: (editingSize?.height ?? editingText.fontSize * SKETCH_LINE_HEIGHT) * cssScale,
                      fontSize: editingText.fontSize * cssScale,
                      lineHeight: SKETCH_LINE_HEIGHT,
                      fontFamily: SKETCH_FONT_FAMILY,
                      color: editingText.color,
                      caretColor: editingText.color,
                    }}
                  />
                )}
              </div>
              {brushRingPoint && (
                <BrushCursor
                  x={brushRingPoint.x * viewScale + viewport.transform.x}
                  y={brushRingPoint.y * viewScale + viewport.transform.y}
                  size={strokeWidth * viewScale}
                />
              )}
              <SketchCommentLayer
                comments={comments}
                activeId={activeCommentId}
                docSize={docSize}
                viewScale={viewScale}
                offset={viewport.transform}
                bounds={activeCommentId ? getCommentEditorBounds() : null}
                interactive={tool === 'comment' || tool === 'select'}
                canOpen={tool === 'comment'}
                toDocPoint={toDocPoint}
                onMove={moveComment}
                onMoveEnd={finishMove}
                onOpen={openComment}
                onChangeText={(id, text) => updateComment(id, { text })}
                onFinish={finishComment}
                onDelete={removeComment}
              />
            </div>
          )}
        </div>
        {!isReady && (
          <div className="absolute inset-0 z-20 flex items-center justify-center text-sm text-gray-500 dark:text-gray-400">
            Loading base image…
          </div>
        )}

        <EditorSizeSlider
          value={strokeWidth}
          min={SKETCH_MIN_STROKE}
          max={SKETCH_MAX_STROKE}
          label={tool === 'text' ? 'Font size' : 'Stroke width'}
          displayValue={tool === 'text' ? getSketchFontSize(strokeWidth) : strokeWidth}
          disabled={!isReady}
          onChange={applyStrokeWidth}
          onAdjustStart={() => {
            widthBeforeRef.current = elements
            setIsAdjustingWidth(true)
          }}
          onAdjustEnd={() => {
            setIsAdjustingWidth(false)
            const before = widthBeforeRef.current
            widthBeforeRef.current = null
            if (before && before !== elements) pushHistory(before)
          }}
        />

        {viewport.isZoomed && <EditorResetViewButton onClick={() => viewport.commit()} />}
      </div>

      {/* Color controls and confirmation. */}
      <div className="flex flex-none items-center gap-3 px-3 py-3 sm:px-4">
        {/* Keep the input focused while selecting a swatch so its color can change during typing. */}
        <div ref={swatchesRef} onMouseDown={(e) => e.preventDefault()} className="flex min-w-0 flex-1 items-center gap-2.5 overflow-x-auto px-2 py-1.5 sm:justify-center [scrollbar-width:none]">
          <span
            className="relative inline-flex flex-none"
            {...customColorTooltip.handlers}
            onClick={() => {
              customColorTooltip.dismiss()
              // Restore the last custom color and open the picker for further adjustment.
              if (customColor) applyColor(customColor)
            }}
          >
            <label
              className={`${swatchClass(customColor !== null && color === customColor)} relative cursor-pointer overflow-hidden`}
              style={{ background: 'conic-gradient(from 90deg, #ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)' }}
            >
              {customColor && <span className="absolute inset-[5px] rounded-full ring-2 ring-white" style={{ background: customColor }} />}
              <input
                ref={colorInputRef}
                type="color"
                value={customColor ?? (/^#[0-9a-f]{6}$/i.test(color) ? color : '#000000')}
                onChange={(e) => previewCustomColor(e.target.value)}
                onBlur={commitCustomColor}
                className="absolute inset-0 cursor-pointer opacity-0"
                aria-label="Custom color"
              />
            </label>
            <ViewportTooltip visible={customColorTooltip.visible} className="whitespace-nowrap">Custom color</ViewportTooltip>
          </span>
          {[{ value: inkColor, label: isDark ? 'White' : 'Black' }, ...PALETTE].map((item) => (
            <TooltipButton
              key={item.value}
              tooltip={item.label}
              wrapperClassName="relative inline-flex flex-none"
              className={swatchClass(color === item.value)}
              onClick={() => applyColor(item.value)}
            >
              <span className="block h-full w-full rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/15" style={{ background: item.value }} />
            </TooltipButton>
          ))}
        </div>
        <button
          onClick={handleConfirm}
          disabled={!canConfirm || isSaving}
          className="flex h-10 flex-none items-center gap-1.5 rounded-xl bg-blue-500 px-4 text-sm font-medium text-white shadow-sm transition hover:bg-blue-600 active:bg-blue-700 disabled:opacity-50"
        >
          <CheckIcon />
          {isSaving ? 'Saving…' : 'Done'}
        </button>
      </div>
    </EditorShell>
  )
}
