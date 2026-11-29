import { useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { SketchComment, SketchPoint } from '../lib/sketch'
import { COMMENT_PIN_SIZE, CommentPin } from './CommentMarks'
import { TooltipButton } from './TooltipButton'
import { CheckIcon } from './editor/EditorControls'
import { TrashIcon } from './icons'

const EDITOR_WIDTH = 280
const EDITOR_HEIGHT = 44
const EDITOR_GAP = 8

export interface CommentEditorBounds {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * Prefer the right side of the bubble, then left, then below or above when neither fits.
 * Clamp the editor to the visible viewport in canvas layout coordinates.
 */
function getEditorPosition(x: number, y: number, bounds: CommentEditorBounds) {
  const width = Math.min(EDITOR_WIDTH, bounds.right - bounds.left)
  const clampTop = (top: number) => Math.min(Math.max(top, bounds.top), bounds.bottom - EDITOR_HEIGHT)
  const centerTop = clampTop(y - COMMENT_PIN_SIZE / 2 - EDITOR_HEIGHT / 2)
  const rightLeft = x + COMMENT_PIN_SIZE + EDITOR_GAP
  if (rightLeft + width <= bounds.right) return { left: rightLeft, top: centerTop, width }
  const leftLeft = x - EDITOR_GAP - width
  if (leftLeft >= bounds.left) return { left: leftLeft, top: centerTop, width }
  const left = Math.min(Math.max(x + COMMENT_PIN_SIZE / 2 - width / 2, bounds.left), bounds.right - width)
  const below = y + EDITOR_GAP
  return { left, top: clampTop(below + EDITOR_HEIGHT <= bounds.bottom ? below : y - COMMENT_PIN_SIZE - EDITOR_GAP - EDITOR_HEIGHT), width }
}

/**
 * Keep comment bubbles at a fixed onscreen size regardless of zoom.
 * Select and Comment can drag bubbles. Comment also opens the editor on tap. Other tools pass pointer events through.
 */
export default function SketchCommentLayer({
  comments,
  activeId,
  docSize,
  viewScale,
  offset,
  bounds,
  interactive,
  canOpen,
  toDocPoint,
  onMove,
  onMoveEnd,
  onOpen,
  onChangeText,
  onFinish,
  onDelete,
}: {
  comments: SketchComment[]
  activeId: string | null
  docSize: { width: number; height: number }
  viewScale: number
  /** Canvas translation. Bubble position is document coordinates × viewScale plus offset. */
  offset: SketchPoint
  /** Visible placement region relative to the canvas, supplied only during editing. */
  bounds: CommentEditorBounds | null
  interactive: boolean
  canOpen: boolean
  toDocPoint: (event: { clientX: number; clientY: number }) => SketchPoint
  onMove: (id: string, x: number, y: number) => void
  onMoveEnd: () => void
  onOpen: (id: string) => void
  onChangeText: (id: string, text: string) => void
  onFinish: () => void
  onDelete: (id: string) => void
}) {
  // Keep the pointer's initial offset from the bubble tip so dragging does not snap the tip to the pointer.
  const dragRef = useRef<{ id: string; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | null>(null)

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
    if (event.pointerType !== 'touch' && event.button !== 0) return
    // Stop propagation so dragging a bubble cannot paint on the canvas.
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const rect = event.currentTarget.getBoundingClientRect()
    dragRef.current = { id, startX: event.clientX, startY: event.clientY, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.bottom, moved: false }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    event.stopPropagation()
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return
    drag.moved = true
    const point = toDocPoint({ clientX: event.clientX - drag.offsetX, clientY: event.clientY - drag.offsetY })
    onMove(drag.id, Math.min(1, Math.max(0, point.x / docSize.width)), Math.min(1, Math.max(0, point.y / docSize.height)))
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    event.stopPropagation()
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (drag.moved) onMoveEnd()
    else if (canOpen) onOpen(drag.id)
  }

  const activeIndex = comments.findIndex((comment) => comment.id === activeId)
  const active = comments[activeIndex]
  const getPosition = (comment: SketchComment) => ({
    x: comment.x * docSize.width * viewScale + offset.x,
    y: comment.y * docSize.height * viewScale + offset.y,
  })
  const activePosition = active && getPosition(active)
  const editorPosition = activePosition && bounds ? getEditorPosition(activePosition.x, activePosition.y, bounds) : null

  return (
    <>
      {comments.map((comment, idx) => {
        const { x, y } = getPosition(comment)
        return (
          <CommentPin
            key={comment.id}
            index={idx}
            active={comment.id === activeId}
            className={`absolute z-10 touch-none ${interactive ? '' : 'pointer-events-none'}`}
            style={{ left: x, top: y - COMMENT_PIN_SIZE, cursor: canOpen ? 'pointer' : 'grab' }}
            onPointerDown={(event) => handlePointerDown(event, comment.id)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        )
      })}
      {/* Reuse one editor element when switching comments so an unmount blur cannot close the newly opened comment. */}
      {active && editorPosition && (
        <div
          className="absolute z-20 flex items-center gap-1 rounded-2xl border border-gray-200/80 bg-white/95 p-1.5 shadow-xl backdrop-blur-md animate-fade-in dark:border-white/[0.08] dark:bg-gray-800/95"
          style={{ ...editorPosition, height: EDITOR_HEIGHT }}
          onPointerDown={(event) => event.stopPropagation()}
          // Keep focus in the input so the adjacent buttons can handle deletion or dismissal themselves.
          onMouseDown={(event) => {
            if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
          }}
        >
          <TooltipButton
            tooltip="Delete comment"
            wrapperClassName="relative inline-flex flex-none"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-gray-400 transition hover:bg-red-500/[0.1] hover:text-red-600 dark:hover:bg-red-500/[0.16]"
            onClick={() => onDelete(active.id)}
          >
            <TrashIcon className="h-4 w-4" />
          </TooltipButton>
          <input
            autoFocus
            value={active.text}
            placeholder="Add a comment…"
            aria-label={`Comment ${activeIndex + 1}`}
            onChange={(event) => onChangeText(active.id, event.target.value)}
            onBlur={onFinish}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
            }}
            className="min-w-0 flex-1 bg-transparent px-1.5 text-sm text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500"
          />
          <TooltipButton
            tooltip="Done"
            wrapperClassName="relative inline-flex flex-none"
            className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500 text-white shadow-sm transition hover:bg-blue-600"
            onClick={onFinish}
          >
            <CheckIcon />
          </TooltipButton>
        </div>
      )}
    </>
  )
}
