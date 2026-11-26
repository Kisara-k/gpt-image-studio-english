import { useRef, useState } from 'react'
import { useStore } from '../store'
import { createSketchId, type SketchComment } from '../lib/sketch'
import { getImageComments, upsertImageCommentMention } from '../lib/promptImageMentions'

/**
 * Reopen sketch comments from the reference image's prompt mention and update that mention on save.
 * Use coordinates relative to canvas width and height so they match the original image.
 * After a change finishes, pass the previous comments to onCommit so the sketch board can undo it.
 */
export function useSketchComments(replaceImageId: string | undefined, onCommit: (before: SketchComment[]) => void) {
  const [initialComments] = useState(() => {
    const state = useStore.getState()
    const idx = replaceImageId ? state.inputImages.findIndex((img) => img.id === replaceImageId) : -1
    return idx >= 0 ? getImageComments(state.prompt, idx) : []
  })
  const [comments, setComments] = useState<SketchComment[]>(() => initialComments.map((comment) => ({ ...comment, id: createSketchId() })))
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null)
  // Compare the final comments with the snapshot taken when editing or dragging began.
  const editBeforeRef = useRef<SketchComment[] | null>(null)
  const dragBeforeRef = useRef<SketchComment[] | null>(null)

  const commentData = comments.filter((comment) => comment.text.trim()).map((comment) => ({ x: comment.x, y: comment.y, text: comment.text.trim() }))
  const commentsChanged = JSON.stringify(commentData) !== JSON.stringify(initialComments)

  const updateComment = (id: string, patch: Partial<SketchComment>) => {
    setComments((items) => items.map((comment) => comment.id === id ? { ...comment, ...patch } : comment))
  }

  /** Apply the current edit and compare it with the snapshot taken on opening. */
  const settleEdit = (next: SketchComment[]) => {
    const before = editBeforeRef.current
    editBeforeRef.current = null
    setComments(next)
    if (before && JSON.stringify(before) !== JSON.stringify(next)) onCommit(before)
  }

  /** Trim on close and remove blank comments, except for the comment identified by keepId. */
  const closeActive = (keepId?: string) => comments.flatMap((comment) => {
    if (comment.id !== activeCommentId || comment.id === keepId) return [comment]
    return comment.text.trim() ? [{ ...comment, text: comment.text.trim() }] : []
  })

  const createComment = (x: number, y: number) => {
    const id = createSketchId()
    editBeforeRef.current = comments
    setComments([...comments, { id, x, y, text: '' }])
    setActiveCommentId(id)
  }

  const finishComment = () => {
    settleEdit(closeActive())
    setActiveCommentId(null)
  }

  const openComment = (id: string) => {
    const next = closeActive(id)
    settleEdit(next)
    editBeforeRef.current = next
    setActiveCommentId(id)
  }

  const removeComment = (id: string) => {
    if (!editBeforeRef.current) editBeforeRef.current = comments
    settleEdit(comments.filter((comment) => comment.id !== id))
    setActiveCommentId(null)
  }

  /** During drag, update only the position. finishMove records the undo entry on release. */
  const moveComment = (id: string, x: number, y: number) => {
    if (!dragBeforeRef.current) dragBeforeRef.current = comments
    updateComment(id, { x, y })
  }

  const finishMove = () => {
    const before = dragBeforeRef.current
    dragBeforeRef.current = null
    // Merge a drag during text editing into that edit's undo entry. Undo mid-drag can restore the original position.
    if (before && !editBeforeRef.current && JSON.stringify(before) !== JSON.stringify(comments)) onCommit(before)
  }

  /** Restore the complete comment set on undo or redo, then close the edit box. */
  const restoreComments = (next: SketchComment[]) => {
    editBeforeRef.current = null
    dragBeforeRef.current = null
    setComments(next)
    setActiveCommentId(null)
  }

  /**
   * Update the reference image's comment mention in place, or insert it at the saved cursor and replace any selection.
   * When merging a duplicate reference image, keep the target image's existing comments.
   */
  const saveComments = (idx: number, merge = false) => {
    const latest = useStore.getState()
    const next = merge ? [...getImageComments(latest.prompt, idx), ...commentData] : commentData
    const selection = latest.promptSelection?.prompt === latest.prompt ? latest.promptSelection : { start: Infinity, end: Infinity }
    const result = upsertImageCommentMention(latest.prompt, idx, next, selection.start, selection.end)
    latest.setPrompt(result.prompt)
    // Move the saved caret after the inserted mention. An unfocused editor cannot report its new selection.
    if (result.cursor != null) latest.setPromptSelection({ start: result.cursor, end: result.cursor })
  }

  return {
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
  }
}
