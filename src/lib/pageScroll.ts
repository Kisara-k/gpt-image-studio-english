let container: HTMLElement | null = null

/**
 * With a classic scrollbar (data-classic-scrollbar in main.tsx), the app scrolls [data-page-scroll] instead of the window.
 * This lets the toolbar and desktop title bar cover the scrollbar column. With overlay scrollbars, the window still scrolls.
 */
export function getPageScroller(): HTMLElement | Window {
  if (!('classicScrollbar' in document.documentElement.dataset)) return window
  if (!container?.isConnected) container = document.querySelector<HTMLElement>('[data-page-scroll]')
  return container ?? window
}

export function getPageScrollTop() {
  const scroller = getPageScroller()
  return scroller instanceof Window ? scroller.scrollY : scroller.scrollTop
}
