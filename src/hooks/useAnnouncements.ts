import { useEffect, useState } from 'react'
import type { Announcement, AnnouncementContext } from '../lib/announcements'
import { detectOs, filterAnnouncements, parseAnnouncements, parseDismissedAnnouncements } from '../lib/announcements'
import { readLocal, writeLocal } from '../lib/localRecord'
import { isTauri } from '../lib/platform'
import { countSuccessfulOutputImages, isAgentTask, useStore } from '../store'

const DISMISSED_KEY = 'dismissed-announcements'

// Fetch the bundled feed and media beside the page in public/.
const APP_BASE = new URL(import.meta.env.BASE_URL, window.location.href).href

function getContext(): AnnouncementContext {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string }; standalone?: boolean }
  const tasks = useStore.getState().tasks
  return {
    platform: isTauri ? 'client' : 'web',
    os: detectOs(nav.userAgent, nav.userAgentData?.platform, nav.maxTouchPoints),
    language: nav.language,
    version: __APP_VERSION__,
    // Use tasks already loaded in memory and exclude duplicate Agent records.
    imageCount: countSuccessfulOutputImages(tasks),
    taskCount: tasks.filter((task) => !isAgentTask(task)).length,
    standalone: !isTauri && (window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true),
    now: new Date().toISOString(),
  }
}

let loaded = false

/** Load the feed once tasks are ready. Return unread entries and a dismissal handler. Ignore fetch failures. */
export function useAnnouncements(ready: boolean) {
  const [list, setList] = useState<Announcement[]>([])
  const [dismissed, setDismissed] = useState(() => parseDismissedAnnouncements(readLocal(DISMISSED_KEY)))

  useEffect(() => {
    // StrictMode invokes effects twice in development. A module flag prevents duplicate requests.
    if (!ready || loaded) return
    loaded = true
    void (async () => {
      try {
        // Bypass the HTTP cache so a deployment can replace the feed immediately.
        const res = await fetch(`${APP_BASE}announcements.json`, { cache: 'no-store' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        // Evaluate conditions once at startup so later changes do not add or remove announcements mid-session.
        setList(filterAnnouncements(parseAnnouncements(await res.json(), APP_BASE), getContext(), dismissed))
      } catch (err) {
        console.warn('Could not load announcements:', err)
      }
    })()
  }, [ready])

  const pending = list.filter((item) => !dismissed.includes(item.id))
  const dismiss = (ids: string[]) => {
    const next = [...dismissed, ...ids]
    writeLocal(DISMISSED_KEY, JSON.stringify(next))
    setDismissed(next)
  }
  return { pending, dismiss }
}
