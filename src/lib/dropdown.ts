const DROPDOWN_GAP_PX = 8
const OVERFLOW_BOUNDARY_RE = /(auto|scroll|hidden|clip)/

export const DEFAULT_DROPDOWN_MAX_HEIGHT = 240

// Clip with the rounded shell and scroll through DROPDOWN_SCROLL_CLASS so the scrollbar stays within the corners.
// maxHeight includes the shell border.
export const DROPDOWN_PANEL_CLASS = 'flex flex-col overflow-hidden rounded-xl border border-transparent bg-white/95 shadow-[0_8px_30px_rgb(0,0,0,0.12)] ring-1 ring-black/5 backdrop-blur-xl dark:bg-gray-800/95 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:ring-white/[0.06]'
// Drag reordering finds the scroll container by custom-scrollbar. On iOS the outer radius cannot clip a scrolling child.
// Clip the inner container to the outer 12 px radius minus its 1 px border.
export const DROPDOWN_SCROLL_CLASS = 'custom-scrollbar ios-rounded-scroll-fix min-h-0 overflow-y-auto rounded-[11px]'

// Available menu height on either side of the trigger, bounded by the viewport and clipping ancestors.
export function getDropdownSpace(trigger: HTMLElement) {
  const rect = trigger.getBoundingClientRect()
  let below = window.innerHeight - rect.bottom - DROPDOWN_GAP_PX
  let above = rect.top - DROPDOWN_GAP_PX
  let parent = trigger.parentElement

  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent)
    if (OVERFLOW_BOUNDARY_RE.test(`${style.overflow} ${style.overflowY}`)) {
      const parentRect = parent.getBoundingClientRect()
      below = Math.min(below, parentRect.bottom - rect.bottom - DROPDOWN_GAP_PX)
      above = Math.min(above, rect.top - parentRect.top - DROPDOWN_GAP_PX)
    }
    parent = parent.parentElement
  }

  return { above, below }
}

export function getDropdownMaxHeight(trigger: HTMLElement, maxHeight = DEFAULT_DROPDOWN_MAX_HEIGHT) {
  return Math.max(0, Math.min(maxHeight, Math.floor(getDropdownSpace(trigger).below)))
}
